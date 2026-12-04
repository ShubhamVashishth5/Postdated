export type PostdatedErrorCode =
  | "too-early" // unlock round not published yet, or the server says the window hasn't opened
  | "expired" // server window closed; key deleted
  | "not-found" // server doesn't know this lock (never existed, revoked, or cleaned up)
  | "damaged" // file is corrupt, truncated or was modified
  | "unsupported" // not a .postdated file, or made by a newer version
  | "network" // couldn't reach drand or the Postdated API
  | "invalid-input"; // bad arguments when locking

export class PostdatedError extends Error {
  readonly code: PostdatedErrorCode;
  /** For "too-early": when the file opens, unix ms. */
  readonly unlockAt?: number;

  constructor(code: PostdatedErrorCode, message: string, options?: { unlockAt?: number; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "PostdatedError";
    this.code = code;
    this.unlockAt = options?.unlockAt;
  }
}

export const isPostdatedError = (e: unknown, code?: PostdatedErrorCode): e is PostdatedError =>
  e instanceof PostdatedError && (code === undefined || e.code === code);
