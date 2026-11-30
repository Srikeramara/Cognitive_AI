/**
 * Typed API client. Types come from the backend OpenAPI spec (`npm run api:types` → schema.d.ts),
 * so a backend contract change surfaces as a TypeScript error here, not a runtime bug.
 */
import createClient, { type Middleware } from "openapi-fetch";

import type { components, paths } from "./schema";
import { clearSession, readSession, readToken, writeSession } from "./session";

export type Schemas = components["schemas"];

export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: { loc: (string | number)[]; msg: string }[];
  readonly requestId?: string;
  /** The full problem body, for endpoints that add detail (e.g. a list of rows that failed). */
  readonly body?: Record<string, unknown>;

  constructor(status: number, detail: string, body?: Record<string, unknown>) {
    super(detail);
    this.status = status;
    this.body = body;
    this.fieldErrors = (body?.errors as ApiError["fieldErrors"]) ?? [];
    this.requestId = body?.request_id as string | undefined;
  }

  /** Human-readable summary, including the first field error for validation problems. */
  get friendly(): string {
    if (this.fieldErrors.length) {
      const first = this.fieldErrors[0];
      const field = first.loc.filter((p) => p !== "body").join(" › ");
      return `${field ? `${field}: ` : ""}${first.msg}`;
    }
    return this.message;
  }
}

/* ---------- Session refresh ---------- */

/* ---------- Activity: what keeps a session alive ---------- */

// The server signs a shared-computer session out after the institute's idle timeout, counted from the
// last refresh. So this tab refreshes in the background only if the person has actually done something
// since the last refresh (or a screen asks to be kept alive, like a running test). An abandoned tab on a
// lab computer is then signed out on time, while anyone using the app is never interrupted.
let lastActivityAt = Date.now();
let lastRefreshAt = 0;
let keepAliveHolds = 0;

export function noteActivity(): void {
  lastActivityAt = Date.now();
}

/** Keep the session refreshed regardless of activity (e.g. while a test is running). Returns a release. */
export function keepSessionAlive(): () => void {
  keepAliveHolds += 1;
  let released = false;
  return () => {
    if (!released) keepAliveHolds -= 1;
    released = true;
  };
}

export function shouldRefreshInBackground(): boolean {
  return keepAliveHolds > 0 || lastActivityAt > lastRefreshAt;
}

/** Fired after a successful refresh in this tab (other tabs see the localStorage change). */
export const SESSION_REFRESHED = "pathwise:session-refreshed";

type RefreshResult = { status: "ok"; token: string } | { status: "ended" } | { status: "offline" };
let inflight: Promise<RefreshResult> | null = null;

/**
 * Trade the httpOnly refresh cookie for a new access token. Concurrent callers share one request, so a
 * burst of API calls never rotates the token more than once. A network failure is "offline", not
 * "ended": a student whose Wi-Fi blips mid-exam must not be signed out.
 */
export function refreshSession(): Promise<RefreshResult> {
  inflight ??= (async (): Promise<RefreshResult> => {
    try {
      const res = await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "same-origin" });
      if (res.status === 401) return { status: "ended" };
      if (!res.ok) return { status: "offline" };
      const body = (await res.json()) as Schemas["TokenResponse"];
      writeSession({
        token: body.access_token,
        expiresAt: body.expires_at,
        sessionExpiresAt: body.session_expires_at,
        remembered: body.remembered,
        user: body.user,
      });
      lastRefreshAt = Date.now();
      window.dispatchEvent(new Event(SESSION_REFRESHED));
      return { status: "ok", token: body.access_token };
    } catch {
      return { status: "offline" };
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** A screen that must not be navigated away from (the exam) can take over when a session ends. */
let sessionEndedHandler: (() => void) | null = null;
export function onSessionEnded(handler: () => void): () => void {
  sessionEndedHandler = handler;
  return () => {
    if (sessionEndedHandler === handler) sessionEndedHandler = null;
  };
}

/** The session can't continue: let the current screen handle it, or go to sign-in. */
export function sessionEnded(): void {
  if (sessionEndedHandler) {
    sessionEndedHandler(); // keep the page and everything in memory; it asks for the password in place
    return;
  }
  clearSession();
  if (!window.location.pathname.startsWith("/login")) {
    window.location.assign(`/login?expired=1&next=${encodeURIComponent(window.location.pathname)}`);
  }
}

const AUTH_PATHS = ["/auth/login", "/auth/refresh", "/auth/logout"];
const retryable = new WeakMap<Request, Request>();

const auth: Middleware = {
  async onRequest({ request }) {
    if (AUTH_PATHS.some((p) => request.url.includes(p))) return request;
    let token = readToken();
    if (!token && readSession()) {
      const r = await refreshSession(); // expired or about to: refresh first rather than fail
      if (r.status === "ok") token = r.token;
    }
    if (token) request.headers.set("Authorization", `Bearer ${token}`);
    retryable.set(request, request.clone());
    return request;
  },
  async onResponse({ request, response }) {
    if (response.status !== 401 || AUTH_PATHS.some((p) => request.url.includes(p))) return response;
    // The access token was rejected (expired while the laptop slept, or revoked): refresh once and retry.
    const r = readSession() ? await refreshSession() : ({ status: "ended" } as const);
    if (r.status === "ok") {
      const retry = retryable.get(request);
      if (retry) {
        retry.headers.set("Authorization", `Bearer ${r.token}`);
        return fetch(retry);
      }
    } else if (r.status === "ended") {
      sessionEnded();
    }
    return response;
  },
};

export const api = createClient<paths>({ baseUrl: "/" });
api.use(auth);

type Result<T> = { data?: T; error?: unknown; response: Response };

/** Return the response data or throw an ApiError built from the RFC 7807 problem body. */
export async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await promise;
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (result.response.ok) return result.data as T;
  const body = (result.error ?? {}) as Record<string, unknown>;
  const detail =
    typeof body.detail === "string" ? body.detail : `Something went wrong (HTTP ${result.response.status}).`;
  throw new ApiError(result.response.status, detail, body);
}

/** Download helper for endpoints returning JSON the user should save as a file. */
export function saveJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

/** Save a downloaded file (CSV exports) under the name the server suggests. */
export function saveBlob(blob: Blob, response: Response, fallback: string): void {
  const named = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1];
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: named ?? fallback });
  a.click();
  URL.revokeObjectURL(url);
}
