import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, KeyRound, Pencil, UserCheck, UserPlus, UserX, Users } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api, unwrap } from "@/api/client";
import { useUser } from "@/auth/AuthProvider";
import {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Spinner,
  Tabs,
  useToast,
  type Column,
} from "@/components/ui";
import { formatDateTime } from "@/lib/format";

import {
  ActionMenu,
  aqk,
  Pagination,
  ROLE_NAME,
  ROLE_TONE,
  SearchBox,
  useDebounced,
  useProgrammes,
  type Role,
  type UserOut,
  refresh,
} from "./shared";
import { AddUserModal, EditNameModal, ResetPasswordModal } from "./UserForms";

type Tab = "all" | Role;
const TABS: { value: Tab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "student", label: "Students" },
  { value: "faculty", label: "Faculty" },
  { value: "admin", label: "Admins" },
];
const LIMIT = 20;

function isTab(v: string | null): v is Tab {
  return v === "all" || v === "student" || v === "faculty" || v === "admin";
}

export default function UsersPage() {
  const me = useUser();
  const toast = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab: Tab = isTab(tabParam) ? tabParam : "all";
  const [search, setSearch] = useState(params.get("q") ?? "");
  const q = useDebounced(search.trim(), 300);
  const [offset, setOffset] = useState(0);
  const [addOpen, setAddOpen] = useState(params.get("add") === "1");
  const [editing, setEditing] = useState<UserOut | null>(null);
  const [resetting, setResetting] = useState<UserOut | null>(null);
  const [toggling, setToggling] = useState<UserOut | null>(null);
  const { data: programmes } = useProgrammes();
  const programmeCode = (id?: string | null) => programmes?.find((p) => p.id === id)?.code;

  // Reset to the first page when filters change (render-time adjustment, no effect needed).
  const [filterKey, setFilterKey] = useState(`${tab}|${q}`);
  if (filterKey !== `${tab}|${q}`) {
    setFilterKey(`${tab}|${q}`);
    setOffset(0);
  }

  const list = useQuery({
    queryKey: [...aqk.users, { role: tab, search: q, offset, limit: LIMIT }],
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/users", {
          params: { query: { role: tab === "all" ? undefined : tab, search: q || undefined, limit: LIMIT, offset } },
        }),
      ),
    placeholderData: keepPreviousData,
  });

  const counts = useQueries({
    queries: TABS.map((t) => ({
      queryKey: [...aqk.users, "count", { role: t.value, search: q }],
      queryFn: () =>
        unwrap(
          api.GET("/api/v1/users", {
            params: { query: { role: t.value === "all" ? undefined : t.value, search: q || undefined, limit: 1 } },
          }),
        ),
      select: (p: { total: number }) => p.total,
    })),
  });

  const toggle = useMutation({
    mutationFn: (u: UserOut) =>
      unwrap(api.PATCH("/api/v1/users/{user_id}", { params: { path: { user_id: u.id } }, body: { is_active: !u.is_active } })),
    onSuccess: (u) => {
      toast.success(u.is_active ? `${u.full_name} can sign in again.` : `${u.full_name} has been deactivated.`);
      refresh(qc, aqk.users, aqk.overview);
      setToggling(null);
    },
    onError: toast.error,
  });

  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    if (t === "all") next.delete("tab");
    else next.set("tab", t);
    next.delete("add");
    setParams(next, { replace: true });
  };

  const closeAdd = () => {
    setAddOpen(false);
    if (params.has("add")) {
      const next = new URLSearchParams(params);
      next.delete("add");
      setParams(next, { replace: true });
    }
  };

  const columns: Column<UserOut>[] = [
    {
      key: "name",
      header: "Name",
      cell: (u) => (
        <div className="flex min-w-44 items-center gap-3">
          <Avatar name={u.full_name} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-semibold text-slate-900">
              {u.full_name}
              {u.id === me.id && <span className="ml-1.5 text-xs font-medium text-slate-500">(you)</span>}
            </p>
            <p className="max-w-52 truncate text-xs text-slate-500 md:max-w-none">{u.email}</p>
            <p className="mt-0.5 text-xs text-slate-600 md:hidden">
              {ROLE_NAME[u.role]}
              {u.student_profile
                ? ` · ${u.student_profile.roll_number}`
                : u.faculty_profile
                  ? ` · ${u.faculty_profile.designation}`
                  : ""}
              {!u.is_active && <span className="ml-1.5 font-semibold text-rose-700">· Inactive</span>}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Role",
      cell: (u) => <Badge tone={ROLE_TONE[u.role]}>{ROLE_NAME[u.role]}</Badge>,
      hideOnMobile: true,
    },
    {
      key: "detail",
      header: "Details",
      hideOnMobile: true,
      cell: (u) =>
        u.student_profile ? (
          <span className="font-mono text-[13px] text-slate-800">{u.student_profile.roll_number}</span>
        ) : u.faculty_profile ? (
          <span className="whitespace-nowrap text-slate-700">{u.faculty_profile.designation}</span>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: "programme",
      header: "Programme",
      hideOnMobile: true,
      cell: (u) =>
        u.student_profile ? (
          <span className="text-[13px] whitespace-nowrap text-slate-600">
            {programmeCode(u.student_profile.programme_id) ?? "—"} · Sem {u.student_profile.current_semester}
            {u.student_profile.section ? ` · ${u.student_profile.section}` : ""}
          </span>
        ) : u.faculty_profile?.employee_code ? (
          <span className="text-[13px] whitespace-nowrap text-slate-600">Emp. {u.faculty_profile.employee_code}</span>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: "status",
      header: "Status",
      hideOnMobile: true,
      cell: (u) =>
        u.is_active ? (
          <Badge tone="teal" dot>
            Active
          </Badge>
        ) : (
          <Badge tone="rose" dot>
            Inactive
          </Badge>
        ),
    },
    {
      key: "last",
      header: "Last sign-in",
      hideOnMobile: true,
      cell: (u) => (
        <span className="text-[13px] whitespace-nowrap text-slate-500">
          {u.last_login_at ? formatDateTime(u.last_login_at) : "Never"}
        </span>
      ),
    },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      className: "w-12 text-right",
      cell: (u) => (
        <ActionMenu
          label={`Actions for ${u.full_name}`}
          items={[
            { label: "Edit name", icon: <Pencil className="size-4" />, onSelect: () => setEditing(u) },
            { label: "Reset password", icon: <KeyRound className="size-4" />, onSelect: () => setResetting(u) },
            u.is_active
              ? {
                  label: "Deactivate",
                  icon: <UserX className="size-4" />,
                  danger: true,
                  disabled: u.id === me.id,
                  hint: u.id === me.id ? "You can't deactivate your own account" : undefined,
                  onSelect: () => setToggling(u),
                }
              : { label: "Reactivate", icon: <UserCheck className="size-4" />, onSelect: () => setToggling(u) },
          ]}
        />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Users"
        description="Students, faculty and administrators in your institute."
        actions={
          <>
            <ButtonLink to="/admin/users/import" variant="secondary" icon={<FileSpreadsheet className="size-4" />}>
              Import CSV
            </ButtonLink>
            <Button onClick={() => setAddOpen(true)} icon={<UserPlus className="size-4" />}>
              Add user
            </Button>
          </>
        }
      />

      <Tabs tabs={TABS.map((t, i) => ({ ...t, count: counts[i].data }))} value={tab} onChange={setTab} />

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
          <SearchBox
            id="user-search"
            label="Search users"
            value={search}
            onChange={setSearch}
            placeholder="Search by name, email or roll number"
            className="w-full sm:max-w-sm"
          />
          {list.isFetching && !list.isLoading && <span className="text-xs text-slate-500">Updating…</span>}
        </div>
        {list.error ? (
          <div className="p-4">
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          </div>
        ) : list.isLoading || !list.data ? (
          <Spinner />
        ) : (
          <>
            <DataTable
              caption="Users"
              columns={columns}
              rows={list.data.items}
              rowKey={(u) => u.id}
              empty={
                <EmptyState
                  icon={<Users className="size-6" />}
                  title={q ? `No users match “${q}”` : "No users here yet"}
                  description={q ? "Try a different name, email or roll number." : "Add users one at a time or import a CSV."}
                  action={
                    q ? (
                      <Button variant="secondary" onClick={() => setSearch("")}>
                        Clear search
                      </Button>
                    ) : (
                      <ButtonLink to="/admin/users/import">Import CSV</ButtonLink>
                    )
                  }
                />
              }
            />
            <Pagination total={list.data.total} limit={LIMIT} offset={offset} onChange={setOffset} noun="users" />
          </>
        )}
      </Card>

      <AddUserModal open={addOpen} onClose={closeAdd} defaultRole={tab === "all" ? "student" : tab} />
      <EditNameModal user={editing} onClose={() => setEditing(null)} />
      <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />
      <ConfirmDialog
        open={!!toggling}
        onClose={() => setToggling(null)}
        onConfirm={() => toggling && toggle.mutate(toggling)}
        loading={toggle.isPending}
        title={toggling?.is_active ? `Deactivate ${toggling.full_name}?` : `Reactivate ${toggling?.full_name}?`}
        message={
          toggling?.is_active
            ? "They won't be able to sign in until you reactivate them. Their results and records are kept."
            : "They will be able to sign in again with their existing password."
        }
        confirmLabel={toggling?.is_active ? "Deactivate" : "Reactivate"}
        tone={toggling?.is_active ? "danger" : "success"}
      />
    </>
  );
}
