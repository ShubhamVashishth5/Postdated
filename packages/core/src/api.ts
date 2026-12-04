// Contract between the apps and the Postdated API (apps/worker). Shared by both sides.

import { PostdatedError } from "./errors";

export const LIMITS = {
  /** Smallest allowed gap between unlock and expiry. */
  minWindowMs: 60 * 1000,
  /** Furthest allowed expiry from now. */
  maxLifetimeMs: 2 * 366 * 24 * 60 * 60 * 1000,
  /** Largest tlock ciphertext the server stores. */
  maxWrappedKeyBytes: 2048,
};

/** Times are unix milliseconds. */
export interface CreateLockRequest {
  wrappedKey: string;
  round: number;
  unlockAt: number;
  expiresAt: number;
  /** Cloudflare Turnstile token, when the server requires one. */
  turnstileToken?: string;
}

export interface CreateLockResponse {
  lockId: string;
  /** Lets the sender revoke the lock early. Shown once; the server stores only its hash. */
  deleteToken: string;
}

export interface GetLockResponse {
  wrappedKey: string;
  round: number;
  unlockAt: number;
  expiresAt: number;
}

export type ApiErrorCode = "too-early" | "expired" | "not-found" | "invalid" | "rate-limited" | "forbidden" | "internal";

export interface ApiErrorBody {
  error: ApiErrorCode;
  message: string;
  unlockAt?: number;
}

export async function createLock(api: string, body: CreateLockRequest): Promise<CreateLockResponse> {
  const res = await call(`${trim(api)}/v1/locks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 201) return (await res.json()) as CreateLockResponse;
  throw await toError(res);
}

export async function fetchLock(api: string, lockId: string): Promise<GetLockResponse> {
  const res = await call(`${trim(api)}/v1/locks/${encodeURIComponent(lockId)}`, { method: "GET" });
  if (res.ok) return (await res.json()) as GetLockResponse;
  throw await toError(res);
}

export async function deleteLock(api: string, lockId: string, deleteToken: string): Promise<void> {
  const res = await call(`${trim(api)}/v1/locks/${encodeURIComponent(lockId)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${deleteToken}` },
  });
  if (res.status === 204) return;
  throw await toError(res);
}

const trim = (api: string) => api.replace(/\/+$/, "");

async function call(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
  } catch (cause) {
    throw new PostdatedError("network", "Couldn't reach the Postdated server", { cause });
  }
}

async function toError(res: Response): Promise<PostdatedError> {
  let body: Partial<ApiErrorBody> = {};
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    // not JSON
  }
  const message = body.message ?? `Server answered ${res.status}`;
  switch (body.error) {
    case "too-early":
      return new PostdatedError("too-early", message, { unlockAt: body.unlockAt });
    case "expired":
      return new PostdatedError("expired", message);
    case "not-found":
      return new PostdatedError("not-found", message);
    case "invalid":
    case "forbidden":
      return new PostdatedError("invalid-input", message);
    default:
      return new PostdatedError("network", message);
  }
}
