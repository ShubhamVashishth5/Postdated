import {
  LIMITS,
  type ApiErrorBody,
  type ApiErrorCode,
  type CreateLockRequest,
  type CreateLockResponse,
  type GetLockResponse,
} from "@postdated/core/api";
import { roundTime } from "@postdated/core/round";
import type { LockStore } from "./store";

export interface Deps {
  store: LockStore;
  now: () => number;
  /** Origins allowed to create and delete locks. "*" allows any. Reading a lock is open to any origin. */
  allowedOrigins: string[];
  /** Checks a Turnstile token; omit to skip the check. */
  verifyTurnstile?: (token: string, ip: string | null) => Promise<boolean>;
  /** Per-IP limit on lock creation; omit to skip. */
  rateLimit?: (key: string) => Promise<boolean>;
}

const MAX_BODY_BYTES = 8 * 1024;
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export async function handle(request: Request, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const cors = corsHeaders(origin, deps.allowedOrigins);

  try {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    if (url.pathname === "/v1/locks" && request.method === "POST") {
      return withHeaders(await createLock(request, deps), cors);
    }

    const match = /^\/v1\/locks\/([^/]+)$/.exec(url.pathname);
    if (match) {
      const id = decodeURIComponent(match[1]!);
      if (request.method === "GET") return withHeaders(await getLock(id, deps), { ...cors, "access-control-allow-origin": "*" });
      if (request.method === "DELETE") return withHeaders(await deleteLock(id, request, deps), cors);
    }

    if (url.pathname === "/" && request.method === "GET") {
      return withHeaders(json(200, { service: "postdated-api", version: 1 }), cors);
    }
    return withHeaders(error(404, "not-found", "No such endpoint"), cors);
  } catch (e) {
    console.error("unhandled error", e instanceof Error ? e.message : "unknown");
    return withHeaders(error(500, "internal", "Something went wrong"), cors);
  }
}

async function createLock(request: Request, deps: Deps): Promise<Response> {
  const ip = request.headers.get("cf-connecting-ip");
  if (deps.rateLimit && !(await deps.rateLimit(ip ?? "unknown"))) {
    return error(429, "rate-limited", "Too many locks from this address. Try again in a minute.");
  }

  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return error(413, "invalid", "Request is too large");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return error(413, "invalid", "Request is too large");

  let body: Partial<CreateLockRequest>;
  try {
    body = JSON.parse(text) as Partial<CreateLockRequest>;
  } catch {
    return error(400, "invalid", "Body must be JSON");
  }
  if (typeof body !== "object" || body === null) return error(400, "invalid", "Body must be a JSON object");

  if (deps.verifyTurnstile) {
    if (typeof body.turnstileToken !== "string" || !(await deps.verifyTurnstile(body.turnstileToken, ip))) {
      return error(403, "forbidden", "Human check failed. Reload the page and try again.");
    }
  }

  const problem = validateCreate(body, deps.now());
  if (problem) return error(400, "invalid", problem);
  const req = body as CreateLockRequest;

  const id = randomId(16);
  const deleteToken = randomId(32);
  await deps.store.insert({
    id,
    wrappedKey: req.wrappedKey,
    round: req.round,
    unlockAt: req.unlockAt,
    expiresAt: req.expiresAt,
    deleteHash: await sha256Hex(deleteToken),
    createdAt: deps.now(),
  });

  const response: CreateLockResponse = { lockId: id, deleteToken };
  return json(201, response);
}

export function validateCreate(b: Partial<CreateLockRequest>, now: number): string | null {
  const { wrappedKey, round, unlockAt, expiresAt } = b;
  if (typeof wrappedKey !== "string" || !wrappedKey.includes("BEGIN AGE ENCRYPTED FILE")) {
    return "wrappedKey must be a tlock ciphertext";
  }
  if (new TextEncoder().encode(wrappedKey).length > LIMITS.maxWrappedKeyBytes) return "wrappedKey is too large";
  if (!Number.isSafeInteger(round) || round! < 1) return "round must be a positive integer";
  if (unlockAt !== roundTime(round!)) return "unlockAt must be the publish time of round";
  if (!Number.isSafeInteger(expiresAt)) return "expiresAt must be a unix time in milliseconds";
  if (expiresAt! < unlockAt + LIMITS.minWindowMs) return "expiresAt must be at least a minute after unlockAt";
  if (expiresAt! < now + LIMITS.minWindowMs) return "expiresAt must be at least a minute from now";
  if (expiresAt! > now + LIMITS.maxLifetimeMs) return "expiresAt is too far in the future";
  return null;
}

async function getLock(id: string, deps: Deps): Promise<Response> {
  if (!ID_PATTERN.test(id)) return goneOrMissing();
  const row = await deps.store.get(id);
  if (!row) return goneOrMissing();

  const now = deps.now();
  if (now >= row.expiresAt) {
    await deps.store.delete(id);
    return error(410, "expired", "This file has expired. Its key was deleted.");
  }
  if (now < row.unlockAt) {
    return error(423, "too-early", "This file can't be opened yet", { unlockAt: row.unlockAt });
  }

  const response: GetLockResponse = {
    wrappedKey: row.wrappedKey,
    round: row.round,
    unlockAt: row.unlockAt,
    expiresAt: row.expiresAt,
  };
  return json(200, response);
}

async function deleteLock(id: string, request: Request, deps: Deps): Promise<Response> {
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return error(403, "forbidden", "Missing delete token");
  if (!ID_PATTERN.test(id)) return goneOrMissing();

  const row = await deps.store.get(id);
  if (!row) return goneOrMissing();
  if (!timingSafeEqual(await sha256Hex(token), row.deleteHash)) return error(403, "forbidden", "Wrong delete token");

  await deps.store.delete(id);
  return new Response(null, { status: 204 });
}

export async function cleanup(deps: Pick<Deps, "store" | "now">): Promise<number> {
  return deps.store.deleteExpired(deps.now());
}

// ---------------------------------------------------------------------------

const goneOrMissing = () =>
  error(404, "not-found", "This file's key isn't here. It expired, was revoked, or never existed.");

/**
 * An allowed origin is "*", an exact origin, or a pattern where "*" stands for
 * part of one hostname label, e.g. "https://myapp*.vercel.app" for every Vercel
 * deployment URL of a project. "*" never matches a dot.
 */
export function originAllowed(origin: string, allowed: string[]): boolean {
  return allowed.some((pattern) => {
    if (pattern === "*" || pattern === origin) return true;
    if (!pattern.includes("*")) return false;
    const escaped = pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`^${escaped.join("[a-z0-9-]*")}$`).test(origin);
  });
}

function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  const headers: Record<string, string> = { vary: "Origin" };
  if (origin && originAllowed(origin, allowed)) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-methods"] = "GET, POST, DELETE, OPTIONS";
    headers["access-control-allow-headers"] = "content-type, authorization";
    headers["access-control-max-age"] = "86400";
  }
  return headers;
}

function withHeaders(res: Response, headers: Record<string, string>): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  out.headers.set("cache-control", "no-store");
  return out;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const error = (status: number, code: ApiErrorCode, message: string, extra: Partial<ApiErrorBody> = {}) =>
  json(status, { error: code, message, ...extra } satisfies ApiErrorBody);

function randomId(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
