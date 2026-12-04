const env = import.meta.env;

const origin = (url: string) => new URL(url).origin;

/** The Postdated API this app locks keys with. */
export const API_URL: string = (env.VITE_API_URL || "http://localhost:8787").replace(/\/+$/, "");

/** API origins this app will fetch keys from when opening a file. */
export const TRUSTED_API_ORIGINS: string[] = [
  origin(API_URL),
  ...(env.VITE_TRUSTED_APIS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(origin),
];

export const TURNSTILE_SITE_KEY: string | undefined = env.VITE_TURNSTILE_SITE_KEY || undefined;

/** Files are held in memory while locking and opening; keep well under device limits. */
export const MAX_FILE_BYTES = 2 * 1024 ** 3;

/** Phones and tablets: no drag and drop, so don't suggest it. */
export const IS_TOUCH: boolean = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
