import { afterEach, describe, expect, it } from "vitest";

import { readSession, readToken, writeSession, type SessionUser } from "./session";

const user = { id: "u1", email: "a@b.in" } as SessionUser;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

describe("session store", () => {
  afterEach(() => localStorage.clear());

  it("keeps the user signed in after the access token expires, while the session lasts", () => {
    writeSession({ token: "t", expiresAt: iso(-1000), sessionExpiresAt: iso(3600_000), user });
    expect(readSession()?.user.id).toBe("u1");
    expect(readToken()).toBeNull(); // must be refreshed before use
  });

  it("treats a token about to expire as unusable, so it is refreshed first", () => {
    writeSession({ token: "t", expiresAt: iso(30_000), sessionExpiresAt: iso(3600_000), user });
    expect(readToken()).toBeNull();
    writeSession({ token: "t", expiresAt: iso(10 * 60_000), sessionExpiresAt: iso(3600_000), user });
    expect(readToken()).toBe("t");
  });

  it("signs out once the session itself has ended", () => {
    writeSession({ token: "t", expiresAt: iso(60_000), sessionExpiresAt: iso(-1), user });
    expect(readSession()).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("falls back to the access-token expiry for sessions saved by older builds", () => {
    writeSession({ token: "t", expiresAt: iso(-1), user });
    expect(readSession()).toBeNull();
  });
});
