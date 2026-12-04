// drand quicknet: the League of Entropy network that tlock is built for.
// Pinned here so the app never trusts chain info fetched over the network.
// Source: https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/info

export const QUICKNET = {
  hash: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
  publicKey:
    "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a",
  groupHash: "f477d5c89f21a17c863a7f937c6a6d15859414d2be09cd448d4279af331c5d3e",
  schemeID: "bls-unchained-g1-rfc9380",
  genesisTime: 1692803367, // unix seconds
  period: 3, // seconds per round
} as const;

/** Same shape as drand-client's ChainInfo. */
export const QUICKNET_INFO = {
  public_key: QUICKNET.publicKey,
  period: QUICKNET.period,
  genesis_time: QUICKNET.genesisTime,
  hash: QUICKNET.hash,
  groupHash: QUICKNET.groupHash,
  schemeID: QUICKNET.schemeID,
  metadata: { beaconID: "quicknet" },
};

/** Public relays that serve quicknet. Tried in order. */
export const DRAND_RELAYS = [
  "https://api.drand.sh",
  "https://api2.drand.sh",
  "https://api3.drand.sh",
  "https://drand.cloudflare.com",
] as const;

const GENESIS_MS = QUICKNET.genesisTime * 1000;
const PERIOD_MS = QUICKNET.period * 1000;

/** The round that is current at `timeMs` (its signature is published at or before `timeMs`). */
export function roundAt(timeMs: number): number {
  if (!Number.isFinite(timeMs)) throw new RangeError("time must be a finite number");
  if (timeMs < GENESIS_MS) return 1;
  return Math.floor((timeMs - GENESIS_MS) / PERIOD_MS) + 1;
}

/** When `round` is published, in unix milliseconds. */
export function roundTime(round: number): number {
  if (!Number.isInteger(round) || round < 1) throw new RangeError("round must be a positive integer");
  return GENESIS_MS + (round - 1) * PERIOD_MS;
}

/**
 * The first round published at or after `timeMs`.
 * Locking to this round guarantees the file can never open before `timeMs`
 * (it opens at most one period, 3 s, after it).
 */
export function roundForUnlock(timeMs: number): number {
  const r = roundAt(timeMs);
  return roundTime(r) >= timeMs ? r : r + 1;
}
