import { cleanup, handle, type Deps } from "./handler";
import { D1LockStore } from "./store";

export interface Env {
  DB: D1Database;
  /** Comma-separated origins allowed to create and delete locks, e.g. "https://postdated.app,https://localhost". */
  ALLOWED_ORIGINS: string;
  /** Secret: set with `wrangler secret put TURNSTILE_SECRET` to require a Turnstile check on create. */
  TURNSTILE_SECRET?: string;
  /** Rate limiting binding for lock creation (see wrangler.jsonc). */
  CREATE_LIMITER?: RateLimit;
}

function deps(env: Env): Deps {
  const secret = env.TURNSTILE_SECRET;
  const limiter = env.CREATE_LIMITER;
  return {
    store: new D1LockStore(env.DB),
    now: Date.now,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    verifyTurnstile: secret ? (token, ip) => verifyTurnstile(secret, token, ip) : undefined,
    rateLimit: limiter ? async (key) => (await limiter.limit({ key })).success : undefined,
  };
}

async function verifyTurnstile(secret: string, token: string, ip: string | null): Promise<boolean> {
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  if (!res.ok) return false;
  const data = (await res.json()) as { success?: boolean };
  return data.success === true;
}

export default {
  fetch(request, env) {
    return handle(request, deps(env));
  },

  async scheduled(_controller, env) {
    const removed = await cleanup(deps(env));
    console.log(`cleanup removed ${removed} expired lock(s)`);
  },
} satisfies ExportedHandler<Env>;
