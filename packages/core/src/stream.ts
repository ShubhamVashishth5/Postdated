// Chunked AES-256-GCM, in the style of age's STREAM construction.
//
// The plaintext is   uint32 BE meta length | meta JSON | file bytes
// split into chunks of `chunkSize` bytes. Chunk i is sealed with
//   nonce = 7-byte random prefix | uint32 BE i | 1 byte (1 on the last chunk, else 0)
//   AAD   = the header bytes
// The counter stops reordering, the last-chunk flag stops truncation, and the AAD
// ties every chunk to its header.

import { concatBytes, readU32be, u32be, utf8Decode, utf8Encode, type Bytes } from "./bytes";
import { PostdatedError } from "./errors";
import { NONCE_PREFIX_BYTES } from "./format";

export const TAG_BYTES = 16;
export const KEY_BYTES = 32;
const MAX_META_BYTES = 8 * 1024;

export interface FileMeta {
  name: string;
  type: string;
  size: number;
}

export async function importFileKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== KEY_BYTES) throw new PostdatedError("damaged", "File key has the wrong length");
  return crypto.subtle.importKey("raw", new Uint8Array(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function encodeMeta(meta: FileMeta): Bytes {
  const json = utf8Encode(JSON.stringify({ name: meta.name, type: meta.type, size: meta.size }));
  if (json.length > MAX_META_BYTES) throw new PostdatedError("invalid-input", "File name is too long");
  return concatBytes(u32be(json.length), json);
}

/** Size of the encrypted body for a plaintext of `plainSize` bytes. */
export function sealedSize(plainSize: number, chunkSize: number): number {
  const chunks = Math.max(1, Math.ceil(plainSize / chunkSize));
  return plainSize + chunks * TAG_BYTES;
}

function chunkNonce(prefix: Uint8Array, index: number, last: boolean): Bytes {
  const nonce = new Uint8Array(12);
  nonce.set(prefix, 0);
  new DataView(nonce.buffer).setUint32(NONCE_PREFIX_BYTES, index);
  nonce[11] = last ? 1 : 0;
  return nonce;
}

export function encryptChunks(
  plain: Blob,
  key: CryptoKey,
  aad: Bytes,
  chunkSize: number,
  noncePrefix: Uint8Array,
): ReadableStream<Bytes> {
  if (plain.size === 0) throw new PostdatedError("invalid-input", "Nothing to encrypt");
  const count = Math.ceil(plain.size / chunkSize);
  if (count > 0xffffffff) throw new PostdatedError("invalid-input", "File is too large");
  let index = 0;

  return new ReadableStream<Bytes>(
    {
      async pull(controller) {
        const start = index * chunkSize;
        const part = await plain.slice(start, Math.min(plain.size, start + chunkSize)).arrayBuffer();
        const last = index === count - 1;
        const sealed = await crypto.subtle.encrypt(
          { name: "AES-GCM", iv: chunkNonce(noncePrefix, index, last), additionalData: aad, tagLength: 128 },
          key,
          part,
        );
        controller.enqueue(new Uint8Array(sealed));
        index++;
        if (last) controller.close();
      },
    },
    { highWaterMark: 1 },
  );
}

export function decryptChunks(
  body: Blob,
  key: CryptoKey,
  aad: Bytes,
  chunkSize: number,
  noncePrefix: Uint8Array,
): ReadableStream<Bytes> {
  const sealedChunk = chunkSize + TAG_BYTES;
  const count = Math.ceil(body.size / sealedChunk);
  const lastLength = body.size - (count - 1) * sealedChunk;
  // Every chunk holds at least one byte of plaintext, so a last chunk of <= TAG_BYTES means truncation.
  if (count === 0 || lastLength <= TAG_BYTES) throw damaged();
  let index = 0;

  return new ReadableStream<Bytes>(
    {
      async pull(controller) {
        const start = index * sealedChunk;
        const part = await body.slice(start, Math.min(body.size, start + sealedChunk)).arrayBuffer();
        const last = index === count - 1;
        let plain: ArrayBuffer;
        try {
          plain = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: chunkNonce(noncePrefix, index, last), additionalData: aad, tagLength: 128 },
            key,
            part,
          );
        } catch (cause) {
          controller.error(damaged(cause));
          return;
        }
        controller.enqueue(new Uint8Array(plain));
        index++;
        if (last) controller.close();
      },
    },
    { highWaterMark: 1 },
  );
}

/** Reads the meta block off the front of a decrypted stream; the rest is the file. */
export async function takeMeta(plain: ReadableStream<Bytes>): Promise<{ meta: FileMeta; file: ReadableStream<Bytes> }> {
  const reader = plain.getReader();
  let buffered: Bytes = new Uint8Array(0);
  const fill = async (n: number) => {
    while (buffered.length < n) {
      const { done, value } = await reader.read();
      if (done) throw damaged();
      buffered = concatBytes(buffered, value);
    }
  };

  await fill(4);
  const metaLength = readU32be(buffered, 0);
  if (metaLength > MAX_META_BYTES) throw damaged();
  await fill(4 + metaLength);
  const meta = parseMeta(buffered.subarray(4, 4 + metaLength));

  let pending: Bytes | null = buffered.slice(4 + metaLength);
  let seen = 0;
  const file = new ReadableStream<Bytes>(
    {
      // A pull that enqueues nothing is not called again, so loop until we enqueue or finish.
      async pull(controller) {
        for (;;) {
          let chunk: Bytes;
          if (pending) {
            chunk = pending;
            pending = null;
          } else {
            const { done, value } = await reader.read();
            if (done) {
              if (seen === meta.size) controller.close();
              else controller.error(damaged());
              return;
            }
            chunk = value;
          }
          seen += chunk.length;
          if (seen > meta.size) {
            controller.error(damaged());
            return;
          }
          if (chunk.length > 0) {
            controller.enqueue(chunk);
            return;
          }
        }
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 1 },
  );
  return { meta, file };
}

function parseMeta(bytes: Uint8Array): FileMeta {
  try {
    const m = JSON.parse(utf8Decode(bytes)) as Partial<FileMeta>;
    if (typeof m.name === "string" && typeof m.type === "string" && Number.isSafeInteger(m.size) && m.size! >= 0) {
      return { name: m.name, type: m.type, size: m.size! };
    }
  } catch {
    // fall through
  }
  throw damaged();
}

const damaged = (cause?: unknown) =>
  new PostdatedError("damaged", "This file is damaged or was modified", cause === undefined ? undefined : { cause });
