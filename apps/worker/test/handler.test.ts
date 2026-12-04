import { createLock, open, roundForUnlock, roundTime, seal, streamToBlob, type CreateLockRequest } from "@postdated/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeTimelock, readAll } from "../../../packages/core/test/helpers";
import { cleanup, handle, originAllowed, type Deps } from "../src/handler";
import { MemoryLockStore } from "../src/store";

const API = "https://api.test";
const APP = "https://app.test";
const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);
const ROUND = roundForUnlock(T0 + 3600_000);
const UNLOCK = roundTime(ROUND);
const EXPIRES = UNLOCK + 24 * 3600_000;
const WRAPPED = "-----BEGIN AGE ENCRYPTED FILE-----\nYWJj\n-----END AGE ENCRYPTED FILE-----\n";

let store: MemoryLockStore;
let now: number;
let deps: Deps;

beforeEach(() => {
  store = new MemoryLockStore();
  now = T0;
  deps = { store, now: () => now, allowedOrigins: [APP] };
});

const valid = (over: Partial<CreateLockRequest> = {}): CreateLockRequest => ({
  wrappedKey: WRAPPED,
  round: ROUND,
  unlockAt: UNLOCK,
  expiresAt: EXPIRES,
  ...over,
});

const post = (body: unknown, headers: Record<string, string> = {}) =>
  handle(
    new Request(`${API}/v1/locks`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: APP, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    deps,
  );

const get = (id: string) => handle(new Request(`${API}/v1/locks/${id}`), deps);

const del = (id: string, token?: string) =>
  handle(
    new Request(`${API}/v1/locks/${id}`, {
      method: "DELETE",
      headers: token ? { authorization: `Bearer ${token}`, origin: APP } : { origin: APP },
    }),
    deps,
  );

async function created() {
  const res = await post(valid());
  expect(res.status).toBe(201);
  return (await res.json()) as { lockId: string; deleteToken: string };
}

describe("POST /v1/locks", () => {
  it("stores the wrapped key and returns an id and delete token", async () => {
    const { lockId, deleteToken } = await created();
    expect(lockId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(deleteToken.length).toBeGreaterThanOrEqual(40);
    const row = store.rows.get(lockId)!;
    expect(row.wrappedKey).toBe(WRAPPED);
    expect(row.deleteHash).not.toContain(deleteToken);
  });

  it("rejects bad requests", async () => {
    const bad: unknown[] = [
      "not json",
      "null",
      valid({ wrappedKey: "hello" }),
      valid({ wrappedKey: WRAPPED + "x".repeat(3000) }),
      valid({ round: 0 }),
      valid({ unlockAt: UNLOCK + 1 }),
      valid({ expiresAt: UNLOCK + 1000 }),
      valid({ expiresAt: T0 + 3 * 366 * 24 * 3600_000 }),
      { ...valid(), expiresAt: "tomorrow" },
    ];
    for (const body of bad) {
      const res = await post(body);
      expect([400, 413], JSON.stringify(body)).toContain(res.status);
      expect(((await res.json()) as { error: string }).error).toBe("invalid");
    }
    expect(store.rows.size).toBe(0);
  });

  it("rejects an expiry that has effectively passed", async () => {
    const round = roundForUnlock(T0 - 3600_000);
    const res = await post(valid({ round, unlockAt: roundTime(round), expiresAt: T0 + 1000 }));
    expect(res.status).toBe(400);
  });

  it("rejects oversized bodies", async () => {
    const res = await post(JSON.stringify({ pad: "x".repeat(10_000) }));
    expect(res.status).toBe(413);
  });

  it("checks Turnstile when configured", async () => {
    deps.verifyTurnstile = async (token) => token === "good";
    expect((await post(valid())).status).toBe(403);
    expect((await post(valid({ turnstileToken: "bad" }))).status).toBe(403);
    expect((await post(valid({ turnstileToken: "good" }))).status).toBe(201);
  });

  it("rate limits", async () => {
    deps.rateLimit = async () => false;
    expect((await post(valid())).status).toBe(429);
  });
});

describe("GET /v1/locks/:id", () => {
  it("refuses before unlock, serves inside the window, deletes at expiry", async () => {
    const { lockId } = await created();

    now = UNLOCK - 1;
    let res = await get(lockId);
    expect(res.status).toBe(423);
    expect(await res.json()).toMatchObject({ error: "too-early", unlockAt: UNLOCK });

    now = UNLOCK;
    res = await get(lockId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ wrappedKey: WRAPPED, round: ROUND, unlockAt: UNLOCK, expiresAt: EXPIRES });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    now = EXPIRES - 1;
    expect((await get(lockId)).status).toBe(200);

    now = EXPIRES;
    expect((await get(lockId)).status).toBe(410);
    expect(store.rows.has(lockId)).toBe(false);
    expect((await get(lockId)).status).toBe(404);
  });

  it("404s unknown and malformed ids", async () => {
    expect((await get("AAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
    expect((await get("../../etc")).status).toBe(404);
  });
});

describe("DELETE /v1/locks/:id", () => {
  it("needs the right token", async () => {
    const { lockId, deleteToken } = await created();
    expect((await del(lockId)).status).toBe(403);
    expect((await del(lockId, "wrong")).status).toBe(403);
    expect((await del(lockId, deleteToken)).status).toBe(204);
    now = UNLOCK;
    expect((await get(lockId)).status).toBe(404);
  });
});

describe("cleanup", () => {
  it("removes only expired locks", async () => {
    const a = await created();
    const res = await post(valid({ expiresAt: EXPIRES + 3600_000 }));
    const b = (await res.json()) as { lockId: string };
    now = EXPIRES;
    expect(await cleanup(deps)).toBe(1);
    expect(store.rows.has(a.lockId)).toBe(false);
    expect(store.rows.has(b.lockId)).toBe(true);
  });
});

describe("CORS", () => {
  it("answers preflight for allowed origins only", async () => {
    const preflight = (origin: string) =>
      handle(new Request(`${API}/v1/locks`, { method: "OPTIONS", headers: { origin } }), deps);
    const ok = await preflight(APP);
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(APP);
    expect(ok.headers.get("access-control-allow-methods")).toContain("DELETE");
    const other = await preflight("https://evil.test");
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("supports a wildcard inside one hostname label", () => {
    const allowed = ["https://web-liart-two*.vercel.app", "https://localhost"];
    for (const ok of [
      "https://web-liart-two.vercel.app",
      "https://web-liart-two-e7gghwcnk2.vercel.app",
      "https://web-liart-two-git-master-team.vercel.app",
      "https://localhost",
    ]) {
      expect(originAllowed(ok, allowed), ok).toBe(true);
    }
    for (const bad of [
      "https://other.vercel.app",
      "https://web-liart-two.evil.com",
      "https://web-liart-two.x.vercel.app",
      "https://web-liart-two-a.vercel.app.evil.com",
      "http://web-liart-two.vercel.app",
      "https://localhost:8080",
    ]) {
      expect(originAllowed(bad, allowed), bad).toBe(false);
    }
  });
});

describe("with @postdated/core end to end", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => handle(new Request(input, init), deps));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("locks, refuses early, opens in the window, refuses after expiry", async () => {
    let clock = T0;
    const timelock = fakeTimelock(() => clock);
    const sealed = await seal({
      mode: "server",
      file: new Blob(["meet me at noon"]),
      name: "note.txt",
      unlockAt: T0 + 3600_000,
      expiresAt: EXPIRES,
      timelock,
      register: async (req) => ({ api: API, ...(await createLock(API, req)) }),
    });
    const file = await streamToBlob(sealed.stream);
    const openAt = (t: number) => {
      clock = now = t;
      return open(file, { timelock, now: () => t });
    };

    await expect(openAt(UNLOCK - 1)).rejects.toMatchObject({ code: "too-early" });

    const opened = await openAt(UNLOCK + 5000);
    expect(new TextDecoder().decode(await readAll(opened.stream))).toBe("meet me at noon");

    await expect(openAt(EXPIRES)).rejects.toMatchObject({ code: "expired" });
    await expect(openAt(EXPIRES + 1)).rejects.toMatchObject({ code: "not-found" });
  });
});
