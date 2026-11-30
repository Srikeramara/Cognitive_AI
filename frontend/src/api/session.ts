/**
 * Session persistence.
 *
 * The access token is short-lived (15 min) and kept here so a reload doesn't sign the user out. The
 * refresh token is an httpOnly cookie the browser holds (scripts never see it); the client trades it
 * for a new access token before this one expires. A session ends for good at `sessionExpiresAt`.
 */
import type { components } from "./schema";

const KEY = "pathwise.session";
/** Refresh this long before the access token expires, so a request never goes out with a stale one. */
export const REFRESH_EARLY_MS = 60_000;

export type SessionUser = components["schemas"]["UserOut"];
export interface Session {
  token: string;
  expiresAt: string;
  /** When the session (not just the access token) ends. Absent in sessions saved by older builds. */
  sessionExpiresAt?: string | null;
  /** "Keep me signed in" on this device. */
  remembered?: boolean;
  user: SessionUser;
}

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : 0);

/** The signed-in user's session, even if the access token has expired (it can be refreshed). */
export function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as Session;
    const end = session.sessionExpiresAt ? ms(session.sessionExpiresAt) : ms(session.expiresAt);
    if (end <= Date.now()) {
      localStorage.removeItem(KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

/** A usable access token, or null if there is none or it's about to expire. */
export function readToken(): string | null {
  const session = readSession();
  if (!session || ms(session.expiresAt) - REFRESH_EARLY_MS <= Date.now()) return null;
  return session.token;
}

export function writeSession(session: Session): void {
  localStorage.setItem(KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(KEY);
}

export const SESSION_STORAGE_KEY = KEY;
