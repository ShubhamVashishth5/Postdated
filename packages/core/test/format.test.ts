import { describe, expect, it } from "vitest";
import { encodeHeader, looksLikePostdated, readHeader, validateHeader, type Header } from "../src/format";
import { QUICKNET } from "../src/round";
import { errorCode } from "./helpers";

const embedded: Header = {
  v: 1,
  mode: "embedded",
  chain: QUICKNET.hash,
  round: 12345,
  unlockAt: "2027-01-01T00:00:00.000Z",
  wrappedKey: "-----BEGIN AGE ENCRYPTED FILE-----\nabc\n-----END AGE ENCRYPTED FILE-----\n",
  chunkSize: 1024,
  noncePrefix: "AAAAAAAAAA==",
};

const server: Header = {
  v: 1,
  mode: "server",
  chain: QUICKNET.hash,
  round: 12345,
  unlockAt: "2027-01-01T00:00:00.000Z",
  expiresAt: "2027-01-08T00:00:00.000Z",
  api: "https://api.example.com",
  lockId: "abcdefghijklmnopqrstuv",
  chunkSize: 1024,
  noncePrefix: "AAAAAAAAAA==",
};

describe("header", () => {
  it("round-trips both modes", async () => {
    for (const h of [embedded, server]) {
      const bytes = encodeHeader(h);
      const parsed = await readHeader(new Blob([bytes, new Uint8Array([1, 2, 3])]));
      expect(parsed.header).toEqual(h);
      expect(parsed.headerBytes).toEqual(bytes);
      expect(parsed.bodyOffset).toBe(bytes.length);
    }
  });

  it("recognises the magic bytes", async () => {
    expect(await looksLikePostdated(new Blob([encodeHeader(embedded)]))).toBe(true);
    expect(await looksLikePostdated(new Blob(["PDT1"]))).toBe(false);
    expect(await looksLikePostdated(new Blob(["%PDF-1.7 not ours"]))).toBe(false);
  });

  it("rejects files that aren't .postdated", async () => {
    expect(await errorCode(readHeader(new Blob(["hello world, not ours"])))).toBe("unsupported");
    expect(await errorCode(readHeader(new Blob(["PDT"])))).toBe("unsupported");
  });

  it("rejects a header length past the end of the file", async () => {
    const bytes = encodeHeader(embedded);
    expect(await errorCode(readHeader(new Blob([bytes.slice(0, bytes.length - 5)])))).toBe("damaged");
  });

  it("rejects newer versions and other chains as unsupported", () => {
    expect(() => validateHeader({ ...embedded, v: 2 })).toThrow(/newer version/);
    expect(() => validateHeader({ ...embedded, chain: "00" })).toThrow(/unknown drand network/);
  });

  it("validates fields", () => {
    const bad: Array<Record<string, unknown>> = [
      { ...embedded, round: 0 },
      { ...embedded, round: 1.5 },
      { ...embedded, unlockAt: "soon" },
      { ...embedded, chunkSize: 8 },
      { ...embedded, noncePrefix: "AAAA" },
      { ...embedded, wrappedKey: "plain text" },
      { ...server, api: "http://evil.example.com" },
      { ...server, api: "https://user:pw@example.com" },
      { ...server, lockId: "short" },
      { ...server, lockId: "has/slash/in/it/xxxxxxx" },
      { ...server, expiresAt: undefined },
      { ...embedded, mode: "other" },
    ];
    for (const h of bad) expect(() => validateHeader(h), JSON.stringify(h)).toThrow();
  });

  it("allows http only for localhost APIs", () => {
    expect(validateHeader({ ...server, api: "http://localhost:8787" })).toBeTruthy();
    expect(validateHeader({ ...server, api: "http://127.0.0.1:8787" })).toBeTruthy();
  });
});
