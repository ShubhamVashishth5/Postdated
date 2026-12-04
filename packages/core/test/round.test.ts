import { roundAt as drandRoundAt, roundTime as drandRoundTime } from "drand-client";
import { describe, expect, it } from "vitest";
import { QUICKNET, QUICKNET_INFO, roundAt, roundForUnlock, roundTime } from "../src/round";

describe("round math", () => {
  it("round 1 is genesis", () => {
    expect(roundTime(1)).toBe(QUICKNET.genesisTime * 1000);
    expect(roundAt(QUICKNET.genesisTime * 1000)).toBe(1);
  });

  it("matches drand-client", () => {
    for (const t of [1_700_000_000_000, 1_765_000_000_123, 1_800_000_001_500, Date.now()]) {
      expect(roundAt(t)).toBe(drandRoundAt(t, QUICKNET_INFO));
      const r = roundAt(t);
      expect(roundTime(r)).toBe(drandRoundTime(QUICKNET_INFO, r));
    }
  });

  it("roundForUnlock never opens early and at most one period late", () => {
    for (let t = 1_765_000_000_000; t < 1_765_000_010_000; t += 137) {
      const r = roundForUnlock(t);
      expect(roundTime(r)).toBeGreaterThanOrEqual(t);
      expect(roundTime(r) - t).toBeLessThan(QUICKNET.period * 1000);
      expect(roundTime(r - 1)).toBeLessThan(t);
    }
  });

  it("an exact round time maps to that round", () => {
    expect(roundForUnlock(roundTime(5_000_000))).toBe(5_000_000);
  });
});
