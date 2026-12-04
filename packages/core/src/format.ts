// The .postdated container:
//
//   "PDT1" (4 bytes) | header length (uint32 BE) | header (JSON, UTF-8) | encrypted chunks...
//
// All header bytes (magic + length + JSON) are the AES-GCM associated data of every
// chunk, so any edit to the header makes decryption fail.

import { concatBytes, fromBase64, readU32be, u32be, utf8Decode, utf8Encode, type Bytes } from "./bytes";
import { PostdatedError } from "./errors";
import { QUICKNET } from "./round";

export const MAGIC = utf8Encode("PDT1");
export const FORMAT_VERSION = 1;
export const FILE_EXTENSION = ".postdated";
export const MIME_TYPE = "application/x-postdated";
export const DEFAULT_CHUNK_SIZE = 1024 * 1024;
export const MIN_CHUNK_SIZE = 16;
export const MAX_CHUNK_SIZE = 16 * 1024 * 1024;
export const NONCE_PREFIX_BYTES = 7;
const MAX_HEADER_BYTES = 64 * 1024;
const PREAMBLE_BYTES = MAGIC.length + 4;

interface HeaderBase {
  v: 1;
  /** drand chain hash; only quicknet is supported. */
  chain: string;
  /** drand round the file key is time-locked to. */
  round: number;
  /** ISO time the round is published, for display. The round is the real gate. */
  unlockAt: string;
  chunkSize: number;
  /** base64, 7 bytes. */
  noncePrefix: string;
}

/** Keys on server: the wrapped key lives on the Postdated API until expiry. */
export interface ServerHeader extends HeaderBase {
  mode: "server";
  /** ISO time after which the server refuses and deletes the key. For display; the server holds its own copy. */
  expiresAt: string;
  /** Base URL of the Postdated API that holds the key. */
  api: string;
  lockId: string;
}

/** Keys in file: the wrapped key travels in the header. No expiry. */
export interface EmbeddedHeader extends HeaderBase {
  mode: "embedded";
  /** tlock (age-armored) ciphertext of the file key. */
  wrappedKey: string;
}

export type Header = ServerHeader | EmbeddedHeader;

export interface ParsedHeader {
  header: Header;
  /** Exact bytes as stored (magic + length + JSON): the AAD for every chunk. */
  headerBytes: Bytes;
  /** Where the encrypted chunks start. */
  bodyOffset: number;
}

export function encodeHeader(header: Header): Bytes {
  validateHeader(header);
  const json = utf8Encode(JSON.stringify(header));
  if (json.length > MAX_HEADER_BYTES) throw new PostdatedError("invalid-input", "Header is too large");
  return concatBytes(MAGIC, u32be(json.length), json);
}

export async function readHeader(file: Blob): Promise<ParsedHeader> {
  if (file.size < PREAMBLE_BYTES) throw notPostdated();
  const preamble = new Uint8Array(await file.slice(0, PREAMBLE_BYTES).arrayBuffer());
  if (!MAGIC.every((b, i) => preamble[i] === b)) throw notPostdated();

  const length = readU32be(preamble, MAGIC.length);
  if (length > MAX_HEADER_BYTES || PREAMBLE_BYTES + length > file.size) throw damaged("Header length is invalid");

  const json = new Uint8Array(await file.slice(PREAMBLE_BYTES, PREAMBLE_BYTES + length).arrayBuffer());
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(json));
  } catch (cause) {
    throw new PostdatedError("damaged", "Header is not valid JSON", { cause });
  }
  return {
    header: validateHeader(parsed),
    headerBytes: concatBytes(preamble, json),
    bodyOffset: PREAMBLE_BYTES + length,
  };
}

/** Cheap check of the magic bytes; doesn't validate the header. */
export async function looksLikePostdated(file: Blob): Promise<boolean> {
  if (file.size < PREAMBLE_BYTES) return false;
  const head = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer());
  return MAGIC.every((b, i) => head[i] === b);
}

export function validateHeader(value: unknown): Header {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw damaged("Header is not an object");
  const h = value as Record<string, unknown>;

  if (h.v !== FORMAT_VERSION) {
    throw new PostdatedError("unsupported", "This file was made by a newer version of Postdated");
  }
  if (h.chain !== QUICKNET.hash) throw new PostdatedError("unsupported", "This file uses an unknown drand network");
  if (!isPositiveInt(h.round)) throw damaged("Invalid round");
  if (!isIsoTime(h.unlockAt)) throw damaged("Invalid unlock time");
  if (!isPositiveInt(h.chunkSize) || h.chunkSize < MIN_CHUNK_SIZE || h.chunkSize > MAX_CHUNK_SIZE) {
    throw damaged("Invalid chunk size");
  }
  if (typeof h.noncePrefix !== "string" || !isBase64OfLength(h.noncePrefix, NONCE_PREFIX_BYTES)) {
    throw damaged("Invalid nonce prefix");
  }

  if (h.mode === "server") {
    if (!isIsoTime(h.expiresAt)) throw damaged("Invalid expiry time");
    if (typeof h.api !== "string" || !isApiUrl(h.api)) throw damaged("Invalid API address");
    if (typeof h.lockId !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(h.lockId)) throw damaged("Invalid lock id");
  } else if (h.mode === "embedded") {
    if (typeof h.wrappedKey !== "string" || h.wrappedKey.length > 4096 || !h.wrappedKey.includes("BEGIN AGE ENCRYPTED FILE")) {
      throw damaged("Invalid wrapped key");
    }
  } else {
    throw new PostdatedError("unsupported", "Unknown mode");
  }
  return h as unknown as Header;
}

/** https only, except plain http to localhost for development. */
export function isApiUrl(s: string): boolean {
  try {
    const u = new URL(s);
    if (u.username || u.password || u.search || u.hash) return false;
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}

const isPositiveInt = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 1;
const isIsoTime = (x: unknown): x is string => typeof x === "string" && x.length <= 40 && !Number.isNaN(Date.parse(x));

function isBase64OfLength(s: string, n: number): boolean {
  try {
    return fromBase64(s).length === n;
  } catch {
    return false;
  }
}

const notPostdated = () => new PostdatedError("unsupported", "This is not a .postdated file");
const damaged = (message: string) => new PostdatedError("damaged", message);
