import { isPostdatedError } from "@postdated/core";

export function describeError(e: unknown): string {
  if (isPostdatedError(e)) {
    switch (e.code) {
      case "too-early":
        return "It's not time yet.";
      case "expired":
        return "This file has expired. Its key was deleted, so it can't be opened anymore.";
      case "not-found":
        return "This file's key is gone. It expired, the sender cancelled it, or it never existed.";
      case "damaged":
        return "This file is damaged or was changed after it was locked.";
      case "network":
        return "Couldn't connect. Check your internet connection and try again.";
      case "unsupported":
      case "invalid-input":
        return e.message;
    }
  }
  console.error(e);
  return "Something went wrong. Please try again.";
}
