import { fromBase64, toBase64 } from "../src/bytes";
import { PostdatedError } from "../src/errors";
import { roundTime } from "../src/round";
import type { Timelock } from "../src/timelock";

/** Stands in for drand: "decrypts" only once the fake clock reaches the round. */
export function fakeTimelock(clock: () => number): Timelock {
  return {
    async encrypt(round, data) {
      const body = btoa(JSON.stringify({ round, key: toBase64(data) }));
      return `-----BEGIN AGE ENCRYPTED FILE-----\n${body}\n-----END AGE ENCRYPTED FILE-----\n`;
    },
    async decrypt(ciphertext) {
      const body = ciphertext.split("\n")[1]!;
      const { round, key } = JSON.parse(atob(body)) as { round: number; key: string };
      if (clock() < roundTime(round)) {
        throw new PostdatedError("too-early", "not yet", { unlockAt: roundTime(round) });
      }
      return fromBase64(key);
    },
  };
}

export async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function bytesOfLength(n: number, seed = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out[i] = x & 0xff;
  }
  return out;
}

/** Awaits a promise expected to reject with a PostdatedError and returns its code. */
export async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof PostdatedError) return e.code;
    throw e;
  }
  throw new Error("expected a rejection");
}
