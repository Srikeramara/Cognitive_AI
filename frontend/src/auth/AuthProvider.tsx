import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import {
  api,
  noteActivity,
  refreshSession,
  SESSION_REFRESHED,
  sessionEnded,
  shouldRefreshInBackground,
  unwrap,
} from "@/api/client";
import {
  clearSession,
  readSession,
  REFRESH_EARLY_MS,
  SESSION_STORAGE_KEY,
  writeSession,
  type Session,
  type SessionUser,
} from "@/api/session";

export type Role = SessionUser["role"];

interface AuthValue {
  user: SessionUser | null;
  login: (institutionCode: string, email: string, password: string, remember?: boolean) => Promise<SessionUser>;
  logout: () => void;
  refreshUser: (user: SessionUser) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export const HOME_FOR_ROLE: Record<Role, string> = {
  admin: "/admin",
  faculty: "/faculty",
  student: "/student",
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => readSession());
  // Who was signed in last, even after the stored session lapsed (so re-auth mid-exam keeps the cache).
  const lastUserId = useRef<string | null>(session?.user.id ?? null);
  const queryClient = useQueryClient();

  const login = useCallback(async (institutionCode: string, email: string, password: string, remember = false) => {
    const res = await unwrap(
      api.POST("/api/v1/auth/login", { body: { institution_code: institutionCode, email, password, remember } }),
    );
    const next = {
      token: res.access_token,
      expiresAt: res.expires_at,
      sessionExpiresAt: res.session_expires_at,
      remembered: res.remembered,
      user: res.user,
    };
    // Signing back in as the same person (e.g. mid-exam) keeps cached data, so the page isn't reloaded.
    const sameUser = readSession()?.user.id === res.user.id || lastUserId.current === res.user.id;
    writeSession(next);
    if (!sameUser) queryClient.clear();
    lastUserId.current = res.user.id;
    setSession(next);
    return res.user;
  }, [queryClient]);

  const logout = useCallback(() => {
    // End the session on the server too (revokes the refresh cookie); don't wait for it.
    void fetch("/api/v1/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    clearSession();
    queryClient.clear();
    lastUserId.current = null;
    setSession(null);
  }, [queryClient]);

  // Background refresh: a minute before the access token expires, but only if the person has been
  // active since the last refresh, or a running test holds the session (see keepSessionAlive).
  useEffect(() => {
    if (!session) return;
    const expiring = () => new Date(session.expiresAt).getTime() - REFRESH_EARLY_MS <= Date.now();
    const tick = () => {
      if (expiring() && shouldRefreshInBackground()) {
        void refreshSession().then((r) => {
          if (r.status === "ended") sessionEnded(); // success fires SESSION_REFRESHED, which updates state
        });
      }
    };
    tick();
    const interval = window.setInterval(tick, 20_000);
    const onVisible = () => document.visibilityState === "visible" && (noteActivity(), tick());
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [session]);

  // What counts as using the app: typing, tapping, clicking, scrolling.
  useEffect(() => {
    const events = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, noteActivity, { passive: true, capture: true }));
    return () => events.forEach((e) => window.removeEventListener(e, noteActivity, { capture: true }));
  }, []);

  // Stay in step with other tabs: a refresh there updates the token here; signing out there signs out here.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SESSION_STORAGE_KEY) return;
      const next = readSession();
      setSession((current) => {
        if (!next && current) queryClient.clear();
        return next;
      });
    };
    const onRefreshed = () => setSession(readSession());
    window.addEventListener("storage", onStorage);
    window.addEventListener(SESSION_REFRESHED, onRefreshed);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SESSION_REFRESHED, onRefreshed);
    };
  }, [queryClient]);

  const refreshUser = useCallback((user: SessionUser) => {
    setSession((s) => {
      if (!s) return s;
      const next = { ...s, user };
      writeSession(next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ user: session?.user ?? null, login, logout, refreshUser }),
    [session, login, logout, refreshUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** The signed-in user; only call inside a route wrapped by <RequireRole>. */
export function useUser(): SessionUser {
  const { user } = useAuth();
  if (!user) throw new Error("No signed-in user");
  return user;
}

export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (!roles.includes(user.role)) return <Navigate to={HOME_FOR_ROLE[user.role]} replace />;
  return <>{children}</>;
}
