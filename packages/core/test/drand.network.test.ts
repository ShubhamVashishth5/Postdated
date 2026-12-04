// Uses the real drand quicknet. Run with: npm run test:network -w @postdated/core
import { describe, expect, it } from "vitest";
import { LIMITS } from "../src/api";
import { open, seal, streamToBlob } from "../src/index";
import { roundForUnlock, roundTime } from "../src/round";
import { drandTimelock } from "../src/timelock";
import { bytesOfLength, errorCode, readAll } from "./helpers";

const sleepUntil = (t: number) => new Promise((r) => setTimeout(r, Math.max(0, t - Date.now())));

describe("drand quicknet", () => {
  const timelock = drandTimelock();

  it("time-locks a key: refused before the round, opened after", async () => {
    const round = roundForUnlock(Date.now() + 6000);
    const key = bytesOfLength(32, 42);
    const wrapped = await timelock.encrypt(round, key);
    expect(new TextEncoder().encode(wrapped).length).toBeLessThan(LIMITS.maxWrappedKeyBytes);

    expect(await errorCode(timelock.decrypt(wrapped))).toBe("too-early");

    await sleepUntil(roundTime(round) + 1500);
    expect(await timelock.decrypt(wrapped)).toEqual(key);
  });

  it("locks and opens a whole file", async () => {
    const content = bytesOfLength(3 * 1024 * 1024 + 17);
    const sealed = await seal({ mode: "embedded", file: new Blob([content]), name: "big.bin", unlockAt: Date.now() + 5000 });
    const blob = await streamToBlob(sealed.stream);

    expect(await errorCode(open(blob))).toBe("too-early");

    await sleepUntil(roundTime(sealed.header.round) + 1500);
    const opened = await open(blob);
    expect(opened.meta.name).toBe("big.bin");
    expect(await readAll(opened.stream)).toEqual(content);
  });

  it("falls back to the next relay when one is down", async () => {
    const flaky = drandTimelock({ relays: ["https://relay.invalid", "https://api.drand.sh"], timeoutMs: 3000 });
    const round = roundForUnlock(Date.now() - 60_000);
    const key = bytesOfLength(32, 7);
    expect(await flaky.decrypt(await flaky.encrypt(round, key))).toEqual(key);
  });
});
