/** Admin-area helpers: query hooks, labels, a portal action menu, pagination and small utilities. */
import { useQuery, type QueryClient, type QueryKey } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, MoreVertical, Search } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { api, unwrap, type Schemas } from "@/api/client";
import { Button } from "@/components/ui";
import { refreshQueries } from "@/lib/queries";

export type UserOut = Schemas["UserOut"];
export type Role = UserOut["role"];

/* ---------- Query keys & hooks ---------- */

export const aqk = {
  overview: ["admin", "overview"] as const,
  users: ["users"] as const,
  programmes: ["programmes"] as const,
  outcomes: (programmeId: string) => ["programmes", programmeId, "outcomes"] as const,
  terms: ["terms"] as const,
  faculty: ["users", "faculty-all"] as const,
  roster: (offeringId: string) => ["offerings", offeringId, "students"] as const,
  accommodations: (studentId: string) => ["accommodations", studentId] as const,
  notices: ["privacy", "notices"] as const,
  audit: ["audit-logs"] as const,
  user: (id: string) => ["users", "one", id] as const,
};

export function useOverview() {
  return useQuery({ queryKey: aqk.overview, queryFn: () => unwrap(api.GET("/api/v1/admin/overview")) });
}

export function useProgrammes() {
  return useQuery({ queryKey: aqk.programmes, queryFn: () => unwrap(api.GET("/api/v1/programmes")) });
}

export function useTerms() {
  return useQuery({ queryKey: aqk.terms, queryFn: () => unwrap(api.GET("/api/v1/terms")) });
}

/** All active faculty (for class assignment). */
export function useFaculty() {
  return useQuery({
    queryKey: aqk.faculty,
    queryFn: () => unwrap(api.GET("/api/v1/users", { params: { query: { role: "faculty", limit: 200 } } })),
    select: (page) => page.items.filter((u) => u.is_active),
  });
}

/** Refresh the given query keys after a mutation (see refreshQueries for why in-flight requests are cancelled). */
export function refresh(qc: QueryClient, ...keys: QueryKey[]): void {
  void refreshQueries(qc, ...keys);
}

/** Value that only updates after `ms` without changes (for search boxes). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/* ---------- Labels ---------- */

export const ROLE_TONE: Record<Role, "brand" | "violet" | "slate"> = { student: "brand", faculty: "violet", admin: "slate" };
export const ROLE_NAME: Record<Role, string> = { student: "Student", faculty: "Faculty", admin: "Admin" };

export const TERM_TYPE_LABEL: Record<Schemas["TermType"], string> = { odd: "Odd", even: "Even", summer: "Summer" };

export const ACCOMMODATION_LABEL: Record<Schemas["AccommodationKind"], string> = {
  compensatory_time: "Compensatory time",
  scribe: "Scribe",
  screen_reader: "Screen reader",
  large_print: "Large print",
  other: "Other",
};

export const PURPOSE_META: Record<Schemas["ConsentPurpose"], { label: string; description: string }> = {
  assessment_interaction_capture: {
    label: "Assessment interaction capture",
    description: "Time per question, navigation and answer changes during online assessments.",
  },
  confidence_rating: {
    label: "Confidence rating",
    description: "Optional self-rated confidence on each question.",
  },
};

export const UGC_MULTIPLIER = 1.333;

/** Today's date in IST as YYYY-MM-DD (for <input type="date"> defaults). */
export function todayIst(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A readable random password that satisfies the 10-character minimum. */
export function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return `${Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("")}@1`;
}

export function downloadText(filename: string, text: string, type = "text/csv"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Action menu (rendered in a portal so table scroll areas never clip it) ---------- */

export interface MenuItem {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
}

export function ActionMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  /** Place the menu by its button; false when the button has scrolled out of view. */
  const place = useCallback(() => {
    if (!button.current) return false;
    const r = button.current.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return false;
    const width = 224;
    const height = items.length * 44 + 12;
    const below = r.bottom + 6 + height < window.innerHeight;
    setPos({
      top: below ? r.bottom + 6 : Math.max(8, r.top - height - 6),
      left: Math.max(8, Math.min(window.innerWidth - width - 8, r.right - width)),
    });
    return true;
  }, [items.length]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === "Escape") setOpen(false);
        return;
      }
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    // Follow the button on scroll and resize (a list refreshing underneath, or the browser's scroll
    // anchoring, fires scroll events); close only once the button itself is off screen.
    const follow = () => {
      if (!place()) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (open && pos) menu.current?.querySelector<HTMLElement>("[role=menuitem]:not([disabled])")?.focus({ preventScroll: true });
    // Focus once the menu is placed; moving it later must not steal focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pos !== null]);

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
      >
        <MoreVertical className="size-4" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            aria-label={label}
            style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: 224 }}
            className="animate-in fixed z-50 rounded-xl border border-slate-200 bg-white p-1.5 shadow-pop"
          >
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                title={item.hint}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={clsx(
                  "flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium",
                  "disabled:cursor-not-allowed disabled:opacity-45",
                  item.danger ? "text-red-700 hover:bg-red-50" : "text-slate-700 hover:bg-slate-50",
                )}
              >
                {item.icon}
                <span className="min-w-0 flex-1">
                  {item.label}
                  {item.disabled && item.hint && <span className="block text-xs font-normal text-slate-500">{item.hint}</span>}
                </span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/* ---------- Pagination ---------- */

export function Pagination({
  total,
  limit,
  offset,
  onChange,
  noun = "items",
}: {
  total: number;
  limit: number;
  offset: number;
  onChange: (offset: number) => void;
  noun?: string;
}) {
  if (!total) return null;
  const from = offset + 1;
  const to = Math.min(total, offset + limit);
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-[13px] text-slate-600">
      <p>
        Showing{" "}
        <span className="font-semibold text-slate-900">
          {from}–{to}
        </span>{" "}
        of <span className="font-semibold text-slate-900">{total}</span> {noun}
      </p>
      <div className="flex items-center gap-2">
        <span className="hidden sm:inline">
          Page {page} of {pages}
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={offset === 0}
          onClick={() => onChange(Math.max(0, offset - limit))}
          icon={<ChevronLeft className="size-4" />}
        >
          Previous
        </Button>
        <Button size="sm" variant="secondary" disabled={to >= total} onClick={() => onChange(offset + limit)}>
          Next
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

/** Search input with a leading icon. */
export function SearchBox({
  id,
  label,
  value,
  onChange,
  placeholder,
  className,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={clsx("relative", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="block h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none"
      />
    </div>
  );
}
