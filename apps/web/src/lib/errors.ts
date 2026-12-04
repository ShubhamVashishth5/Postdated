import { isPostdatedError } from "@postdated/core";

export function describeError(e: unknown): string {
  if (isPostdatedError(e)) {
    switch (e.code) {
      case "too-early":
        return "Not yet.";
      case "expired":
        return "This file has expired.";
      case "not-found":
        return "This file was cancelled or has expired.";
      case "damaged":
        return "This file is damaged.";
      case "network":
        return "Couldn't connect. Try again.";
      case "unsupported":
      case "invalid-input":
        return e.message;
    }
  }
  console.error(e);
  return "Something went wrong.";
}
