import clsx from "clsx";
import { LogOut, Menu, Settings, X } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useAuth, useUser } from "@/auth/AuthProvider";
import { Avatar, Spinner } from "@/components/ui";
import { useInstitution } from "@/lib/queries";
import { NAV, ROLE_LABEL } from "./nav";

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <img src="/favicon.svg" alt="" className="size-8" />
      {!compact && (
        <span className="leading-tight">
          <span className="block text-[15px] font-bold text-slate-900">Pathwise</span>
          <span className="block text-[11px] font-medium text-slate-500">Cognitive assessment</span>
        </span>
      )}
    </span>
  );
}

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const user = useUser();
  return (
    <nav aria-label="Main" className="flex-1 space-y-5 overflow-y-auto px-3 py-2 scrollbar-thin">
      {NAV[user.role].map((group, gi) => (
        <div key={group.section ?? gi}>
          {group.section && (
            <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{group.section}</p>
          )}
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    clsx(
                      "flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                      isActive ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                    )
                  }
                >
                  <item.icon className="size-[18px] shrink-0" aria-hidden />
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function UserMenu({ onNavigate }: { onNavigate?: () => void }) {
  const user = useUser();
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="border-t border-slate-200 p-3">
      <div className="flex items-center gap-3 rounded-xl px-2 py-2">
        <Avatar name={user.full_name} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-900">{user.full_name}</p>
          <p className="truncate text-xs text-slate-500">
            {ROLE_LABEL[user.role]}
            {user.student_profile ? ` · ${user.student_profile.roll_number}` : ""}
          </p>
        </div>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-1">
        <NavLink
          to="/account"
          onClick={onNavigate}
          className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-100"
        >
          <Settings className="size-4" /> Account
        </NavLink>
        <button
          type="button"
          onClick={() => {
            logout();
            navigate("/login", { replace: true });
          }}
          className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[13px] font-medium text-slate-600 hover:bg-red-50 hover:text-red-700"
        >
          <LogOut className="size-4" /> Sign out
        </button>
      </div>
    </div>
  );
}

export function AppShell() {
  const user = useUser();
  const { data: institution } = useInstitution();
  const [drawer, setDrawer] = useState(false);
  const location = useLocation();
  useEffect(() => setDrawer(false), [location.pathname]);
  const mobileItems = NAV[user.role].flatMap((g) => g.items).filter((i) => i.mobile).slice(0, 5);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[260px_1fr]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="px-5 pt-5 pb-3">
          <Logo />
          {institution && (
            <p className="mt-3 truncate rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600" title={institution.name}>
              {institution.name}
            </p>
          )}
        </div>
        <SideNav />
        <UserMenu />
      </aside>

      {/* Mobile top bar + drawer */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:hidden">
        <Logo />
        <button
          type="button"
          onClick={() => setDrawer(true)}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          aria-label="Open menu"
        >
          <Menu className="size-5" />
        </button>
      </header>
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setDrawer(false)} aria-hidden />
          <aside className="animate-in absolute inset-y-0 right-0 flex w-72 flex-col bg-white shadow-pop" aria-label="Menu">
            <div className="flex items-center justify-between px-5 pt-4 pb-2">
              <Logo />
              <button type="button" onClick={() => setDrawer(false)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <SideNav onNavigate={() => setDrawer(false)} />
            <UserMenu onNavigate={() => setDrawer(false)} />
          </aside>
        </div>
      )}

      <main className="min-w-0 pb-24 lg:pb-10">
        <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8 lg:pt-8">
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </div>
      </main>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Quick navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
        style={{ gridTemplateColumns: `repeat(${mobileItems.length}, minmax(0, 1fr))` }}
      >
        {mobileItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              clsx(
                "flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium",
                isActive ? "text-brand-700" : "text-slate-500",
              )
            }
          >
            <item.icon className="size-5" aria-hidden />
            <span className="max-w-full truncate px-1">{item.short ?? item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
