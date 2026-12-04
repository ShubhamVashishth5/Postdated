// Time-lock encryption of the 32-byte file key with tlock (drand quicknet).

import type { Chain, ChainClient, ChainOptions, RandomnessBeacon } from "drand-client";
import { Buffer, timelockDecrypt, timelockEncrypt } from "tlock-js";
import { PostdatedError } from "./errors";
import { DRAND_RELAYS, QUICKNET, QUICKNET_INFO, roundTime } from "./round";

export interface Timelock {
  /** Encrypt `data` so it can only be decrypted once drand publishes `round`. */
  encrypt(round: number, data: Uint8Array): Promise<string>;
  /** Throws PostdatedError "too-early" if the round isn't published yet. */
  decrypt(ciphertext: string): Promise<Uint8Array>;
}

class RelayError extends Error {
  constructor(readonly status: number, url: string) {
    super(`drand relay answered ${status} for ${url}`);
  }
}

/**
 * A drand ChainClient pinned to quicknet. Chain info never comes from the network,
 * beacons are fetched from several relays in turn, and drand-client verifies each
 * beacon's signature against the pinned public key.
 */
class QuicknetClient implements ChainClient {
  readonly options: ChainOptions = {
    disableBeaconVerification: false,
    noCache: false,
    chainVerificationParams: { chainHash: QUICKNET.hash, publicKey: QUICKNET.publicKey },
  };
  private readonly pinned: Chain;

  constructor(
    private readonly relays: readonly string[],
    private readonly timeoutMs: number,
  ) {
    this.pinned = { baseUrl: `${relays[0]}/${QUICKNET.hash}`, info: async () => QUICKNET_INFO };
  }

  chain(): Chain {
    return this.pinned;
  }

  get(round: number): Promise<RandomnessBeacon> {
    return this.fromAnyRelay(`public/${round}`);
  }

  latest(): Promise<RandomnessBeacon> {
    return this.fromAnyRelay("public/latest");
  }

  private async fromAnyRelay(path: string): Promise<RandomnessBeacon> {
    let lastError: unknown;
    for (const relay of this.relays) {
      const url = `${relay}/${QUICKNET.hash}/${path}`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(this.timeoutMs) });
        if (!res.ok) throw new RelayError(res.status, url);
        return (await res.json()) as RandomnessBeacon;
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError;
  }
}

export interface DrandTimelockOptions {
  relays?: readonly string[];
  /** Per-relay request timeout. */
  timeoutMs?: number;
}

export function drandTimelock(options: DrandTimelockOptions = {}): Timelock {
  const client = new QuicknetClient(options.relays ?? DRAND_RELAYS, options.timeoutMs ?? 8000);

  return {
    async encrypt(round, data) {
      return timelockEncrypt(round, Buffer.from(data), client);
    },

    async decrypt(ciphertext) {
      try {
        return new Uint8Array(await timelockDecrypt(ciphertext, client));
      } catch (e) {
        throw classifyDecryptError(e, ciphertext);
      }
    },
  };
}

function classifyDecryptError(e: unknown, ciphertext: string): PostdatedError {
  const message = e instanceof Error ? e.message : String(e);
  const round = roundFromMessage(message) ?? roundFromCiphertext(ciphertext);
  const unlockAt = round ? roundTime(round) : undefined;

  // tlock-js checks the local clock first; relays answer 425 (or 404) for rounds not yet published.
  if (/too early/i.test(message) || (e instanceof RelayError && (e.status === 425 || e.status === 404))) {
    return new PostdatedError("too-early", "This file can't be opened yet", { unlockAt, cause: e });
  }
  if (e instanceof TypeError || (e instanceof DOMException && e.name === "TimeoutError") || e instanceof RelayError) {
    return new PostdatedError("network", "Couldn't reach drand to check the time", { cause: e });
  }
  return new PostdatedError("damaged", "The time-locked key is damaged", { cause: e });
}

const roundFromMessage = (m: string): number | undefined => {
  const match = /round (\d+)/.exec(m);
  return match ? Number(match[1]) : undefined;
};

/** The tlock stanza line is "-> tlock <round> <chainHash>" inside the age payload. */
function roundFromCiphertext(ciphertext: string): number | undefined {
  try {
    const body = ciphertext
      .split("\n")
      .filter((l) => l && !l.startsWith("-----"))
      .join("");
    const match = /-> tlock (\d+) /.exec(atob(body));
    return match ? Number(match[1]) : undefined;
  } catch {
    return undefined;
  }
}
