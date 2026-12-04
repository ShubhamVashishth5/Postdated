import { LIMITS, fetchLock } from "./api";
import { fromBase64, randomBytes, toBase64, type Bytes } from "./bytes";
import { PostdatedError } from "./errors";
import {
  DEFAULT_CHUNK_SIZE,
  FILE_EXTENSION,
  MAX_CHUNK_SIZE,
  MIN_CHUNK_SIZE,
  NONCE_PREFIX_BYTES,
  encodeHeader,
  readHeader,
  type Header,
  type ServerHeader,
} from "./format";
import { QUICKNET, roundForUnlock, roundTime } from "./round";
import { KEY_BYTES, decryptChunks, encodeMeta, encryptChunks, importFileKey, sealedSize, takeMeta, type FileMeta } from "./stream";
import { drandTimelock, type Timelock } from "./timelock";

export * from "./api";
export * from "./errors";
export * from "./round";
export {
  DEFAULT_CHUNK_SIZE,
  FILE_EXTENSION,
  MIME_TYPE,
  isApiUrl,
  looksLikePostdated,
  readHeader,
  type EmbeddedHeader,
  type Header,
  type ServerHeader,
} from "./format";
export type { FileMeta } from "./stream";
export { drandTimelock, type DrandTimelockOptions, type Timelock } from "./timelock";

// ---------------------------------------------------------------------------
// Locking

interface SealCommon {
  file: Blob;
  /** Original file name, stored encrypted inside the payload. */
  name: string;
  /** MIME type; defaults to file.type. */
  type?: string;
  /** Earliest moment the file may open. Rounded up to the next drand round (at most 3 s later). */
  unlockAt: Date | number;
  timelock?: Timelock;
  chunkSize?: number;
}

export interface SealEmbeddedOptions extends SealCommon {
  mode: "embedded";
}

export interface RegisterKeyRequest {
  wrappedKey: string;
  round: number;
  /** unix ms */
  unlockAt: number;
  /** unix ms */
  expiresAt: number;
}

export interface SealServerOptions extends SealCommon {
  mode: "server";
  expiresAt: Date | number;
  /** Stores the wrapped key on a Postdated API and says where it lives. */
  register: (req: RegisterKeyRequest) => Promise<{ api: string; lockId: string; deleteToken?: string }>;
}

export interface Sealed {
  header: Header;
  /** Original name + ".postdated". */
  fileName: string;
  /** Total size of the .postdated file in bytes. */
  size: number;
  /** The whole .postdated file (header, then encrypted chunks). Can be read once. */
  stream: ReadableStream<Bytes>;
  /** Keys on server only: lets the sender revoke the lock early. */
  deleteToken?: string;
}

export async function seal(options: SealEmbeddedOptions | SealServerOptions): Promise<Sealed> {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
    throw new PostdatedError("invalid-input", "Invalid chunk size");
  }
  const round = roundForUnlock(toMs(options.unlockAt, "unlock time"));
  const opensAt = roundTime(round);
  const timelock = options.timelock ?? drandTimelock();

  const rawKey = randomBytes(KEY_BYTES);
  try {
    const key = await importFileKey(rawKey);
    const wrappedKey = await timelock.encrypt(round, rawKey);
    const noncePrefix = toBase64(randomBytes(NONCE_PREFIX_BYTES));
    const common = { v: 1, chain: QUICKNET.hash, round, unlockAt: new Date(opensAt).toISOString() } as const;

    let header: Header;
    let deleteToken: string | undefined;
    if (options.mode === "server") {
      const expiresAt = toMs(options.expiresAt, "expiry time");
      if (expiresAt < opensAt + LIMITS.minWindowMs) {
        throw new PostdatedError("invalid-input", "Expiry must be at least a minute after the unlock time");
      }
      const registered = await options.register({ wrappedKey, round, unlockAt: opensAt, expiresAt });
      deleteToken = registered.deleteToken;
      header = {
        ...common,
        mode: "server",
        expiresAt: new Date(expiresAt).toISOString(),
        api: registered.api,
        lockId: registered.lockId,
        chunkSize,
        noncePrefix,
      };
    } else {
      header = { ...common, mode: "embedded", wrappedKey, chunkSize, noncePrefix };
    }

    const headerBytes = encodeHeader(header);
    const meta = encodeMeta({ name: options.name, type: options.type ?? options.file.type ?? "", size: options.file.size });
    const plain = new Blob([meta, options.file]);
    const body = encryptChunks(plain, key, headerBytes, chunkSize, fromBase64(noncePrefix));

    return {
      header,
      fileName: options.name + FILE_EXTENSION,
      size: headerBytes.length + sealedSize(plain.size, chunkSize),
      stream: prepend(headerBytes, body),
      deleteToken,
    };
  } finally {
    rawKey.fill(0);
  }
}

// ---------------------------------------------------------------------------
// Opening

export interface OpenOptions {
  timelock?: Timelock;
  /** Gets the wrapped key of a keys-on-server file. Default: asks header.api. */
  fetchWrappedKey?: (header: ServerHeader) => Promise<string>;
  /** If set, keys-on-server files may only point at these API origins. */
  allowedApiOrigins?: string[];
  /** Clock used for the early "not yet" check. drand is the real gate. */
  now?: () => number;
}

export interface Opened {
  header: Header;
  meta: FileMeta;
  /** The decrypted file. Errors with "damaged" if any chunk fails to verify. Can be read once. */
  stream: ReadableStream<Bytes>;
}

/** Reads only the header; no network, no decryption. */
export async function inspect(file: Blob): Promise<Header> {
  return (await readHeader(file)).header;
}

export async function open(file: Blob, options: OpenOptions = {}): Promise<Opened> {
  const { header, headerBytes, bodyOffset } = await readHeader(file);
  const opensAt = roundTime(header.round);
  if ((options.now ?? Date.now)() < opensAt) {
    throw new PostdatedError("too-early", "This file can't be opened yet", { unlockAt: opensAt });
  }

  let wrappedKey: string;
  if (header.mode === "embedded") {
    wrappedKey = header.wrappedKey;
  } else {
    const origin = new URL(header.api).origin;
    if (options.allowedApiOrigins && !options.allowedApiOrigins.includes(origin)) {
      throw new PostdatedError("unsupported", `This file's key is held by a server this app doesn't trust (${origin})`);
    }
    wrappedKey = options.fetchWrappedKey
      ? await options.fetchWrappedKey(header)
      : (await fetchLock(header.api, header.lockId)).wrappedKey;
  }

  const rawKey = await (options.timelock ?? drandTimelock()).decrypt(wrappedKey);
  let key: CryptoKey;
  try {
    key = await importFileKey(rawKey);
  } finally {
    rawKey.fill(0);
  }

  const plain = decryptChunks(file.slice(bodyOffset), key, headerBytes, header.chunkSize, fromBase64(header.noncePrefix));
  const { meta, file: stream } = await takeMeta(plain);
  return { header, meta, stream };
}

// ---------------------------------------------------------------------------
// Helpers

/** Collects a stream into a Blob. Rejects with the stream's own error. */
export async function streamToBlob(stream: ReadableStream<Uint8Array>, type = ""): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts, { type });
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
}

function prepend(first: Bytes, rest: ReadableStream<Bytes>): ReadableStream<Bytes> {
  const reader = rest.getReader();
  let sentFirst = false;
  return new ReadableStream<Bytes>(
    {
      async pull(controller) {
        if (!sentFirst) {
          sentFirst = true;
          controller.enqueue(first);
          return;
        }
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 1 },
  );
}

function toMs(t: Date | number, what: string): number {
  const ms = typeof t === "number" ? t : t.getTime();
  if (!Number.isFinite(ms)) throw new PostdatedError("invalid-input", `Invalid ${what}`);
  return ms;
}
