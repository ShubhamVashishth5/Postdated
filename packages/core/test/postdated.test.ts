import { describe, expect, it } from "vitest";
import { encodeHeader, readHeader } from "../src/format";
import { inspect, open, seal, streamToBlob, type OpenOptions, type SealServerOptions } from "../src/index";
import { roundForUnlock, roundTime } from "../src/round";
import { TAG_BYTES } from "../src/stream";
import { bytesOfLength, errorCode, fakeTimelock, readAll } from "./helpers";

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);
const UNLOCK = T0 + 60 * 60 * 1000;
const AFTER = roundTime(roundForUnlock(UNLOCK));

let clock = T0;
const timelock = fakeTimelock(() => clock);
const openAt = (t: number): OpenOptions => {
  clock = t;
  return { timelock, now: () => t };
};

async function sealEmbedded(content: Uint8Array<ArrayBuffer>, chunkSize = 64, name = "note.txt") {
  clock = T0;
  const sealed = await seal({
    mode: "embedded",
    file: new Blob([content], { type: "text/plain" }),
    name,
    unlockAt: UNLOCK,
    timelock,
    chunkSize,
  });
  const blob = await streamToBlob(sealed.stream);
  return { sealed, blob };
}

async function openToBytes(blob: Blob, options: OpenOptions) {
  const opened = await open(blob, options);
  return { ...opened, bytes: await readAll(opened.stream) };
}

describe("keys in file (embedded)", () => {
  it("round-trips a file and its name and type", async () => {
    const content = bytesOfLength(1000);
    const { sealed, blob } = await sealEmbedded(content, 64, "report.pdf");

    expect(sealed.fileName).toBe("report.pdf.postdated");
    expect(blob.size).toBe(sealed.size);
    expect(sealed.header.mode).toBe("embedded");
    expect(Date.parse(sealed.header.unlockAt)).toBe(AFTER);

    const opened = await openToBytes(blob, openAt(AFTER));
    expect(opened.bytes).toEqual(content);
    expect(opened.meta).toEqual({ name: "report.pdf", type: "text/plain", size: 1000 });
  });

  it("round-trips every size around chunk boundaries", async () => {
    for (let size = 0; size <= 150; size++) {
      const content = bytesOfLength(size, size + 7);
      const { sealed, blob } = await sealEmbedded(content, 32, "x");
      expect(blob.size, `size ${size}`).toBe(sealed.size);
      const opened = await openToBytes(blob, openAt(AFTER));
      expect(opened.bytes, `size ${size}`).toEqual(content);
    }
  });

  it("refuses before the unlock round", async () => {
    const { blob } = await sealEmbedded(bytesOfLength(10));
    expect(await errorCode(open(blob, openAt(AFTER - 1)))).toBe("too-early");
  });

  it("is refused by the time lock even if the local clock lies", async () => {
    const { blob } = await sealEmbedded(bytesOfLength(10));
    clock = AFTER - 1; // what drand would say
    expect(await errorCode(open(blob, { timelock, now: () => AFTER + 1e9 }))).toBe("too-early");
  });

  it("inspect reads the header without a key", async () => {
    const { sealed, blob } = await sealEmbedded(bytesOfLength(10));
    expect(await inspect(blob)).toEqual(sealed.header);
  });
});

describe("tamper detection", () => {
  const CHUNK = 32;

  async function sealedParts() {
    const { blob } = await sealEmbedded(bytesOfLength(200), CHUNK);
    const all = new Uint8Array(await blob.arrayBuffer());
    const { bodyOffset } = await readHeader(blob);
    return { all, bodyOffset };
  }

  const damagedCode = async (bytes: Uint8Array<ArrayBuffer>) => {
    try {
      const opened = await open(new Blob([bytes]), openAt(AFTER));
      await readAll(opened.stream);
    } catch (e) {
      return (e as { code?: string }).code;
    }
    return "opened";
  };

  it("detects a flipped body byte", async () => {
    const { all, bodyOffset } = await sealedParts();
    for (const at of [bodyOffset, bodyOffset + 50, all.length - 1]) {
      const copy = all.slice();
      copy[at]! ^= 1;
      expect(await damagedCode(copy)).toBe("damaged");
    }
  });

  it("detects an edited header", async () => {
    const { all, bodyOffset } = await sealedParts();
    const { header } = await readHeader(new Blob([all]));
    const edited = encodeHeader({ ...header, unlockAt: "2026-01-01T12:00:00.000Z" });
    expect(await damagedCode(new Uint8Array([...edited, ...all.slice(bodyOffset)]))).toBe("damaged");
  });

  it("detects a dropped last chunk", async () => {
    const { all } = await sealedParts();
    const sealedChunk = CHUNK + TAG_BYTES;
    const lastLength = (all.length - (await readHeader(new Blob([all]))).bodyOffset) % sealedChunk || sealedChunk;
    expect(await damagedCode(all.slice(0, all.length - lastLength))).toBe("damaged");
  });

  it("detects truncation and appended bytes", async () => {
    const { all } = await sealedParts();
    expect(await damagedCode(all.slice(0, all.length - 1))).toBe("damaged");
    expect(await damagedCode(all.slice(0, all.length - TAG_BYTES))).toBe("damaged");
    expect(await damagedCode(new Uint8Array([...all, 0]))).toBe("damaged");
    expect(await damagedCode(new Uint8Array([...all, ...new Uint8Array(CHUNK + TAG_BYTES)]))).toBe("damaged");
  });

  it("detects swapped chunks", async () => {
    const { all, bodyOffset } = await sealedParts();
    const n = CHUNK + TAG_BYTES;
    const copy = all.slice();
    copy.set(all.slice(bodyOffset + n, bodyOffset + 2 * n), bodyOffset);
    copy.set(all.slice(bodyOffset, bodyOffset + n), bodyOffset + n);
    expect(await damagedCode(copy)).toBe("damaged");
  });
});

describe("keys on server", () => {
  function fakeServer() {
    const store = new Map<string, string>();
    let n = 0;
    const register: SealServerOptions["register"] = async (req) => {
      const lockId = `lock_${String(++n).padStart(16, "0")}`;
      store.set(lockId, req.wrappedKey);
      return { api: "https://api.example.com", lockId, deleteToken: "secret" };
    };
    return { store, register };
  }

  it("round-trips through the server", async () => {
    const server = fakeServer();
    clock = T0;
    const content = bytesOfLength(500);
    const sealed = await seal({
      mode: "server",
      file: new Blob([content]),
      name: "a.bin",
      unlockAt: UNLOCK,
      expiresAt: UNLOCK + 24 * 3600 * 1000,
      register: server.register,
      timelock,
    });
    expect(sealed.deleteToken).toBe("secret");
    expect(sealed.header.mode).toBe("server");
    if (sealed.header.mode !== "server") return;
    expect(sealed.header.lockId).toBe("lock_0000000000000001");

    const blob = await streamToBlob(sealed.stream);
    const opened = await openToBytes(blob, {
      ...openAt(AFTER),
      fetchWrappedKey: async (h) => server.store.get(h.lockId)!,
    });
    expect(opened.bytes).toEqual(content);
  });

  it("rejects an expiry too close to the unlock time", async () => {
    const server = fakeServer();
    clock = T0;
    const code = await errorCode(
      seal({ mode: "server", file: new Blob(["x"]), name: "x", unlockAt: UNLOCK, expiresAt: UNLOCK + 1000, register: server.register, timelock }),
    );
    expect(code).toBe("invalid-input");
    expect(server.store.size).toBe(0);
  });

  it("only talks to allowed API origins", async () => {
    const server = fakeServer();
    clock = T0;
    const sealed = await seal({
      mode: "server",
      file: new Blob(["x"]),
      name: "x",
      unlockAt: UNLOCK,
      expiresAt: UNLOCK + 3600 * 1000,
      register: server.register,
      timelock,
    });
    const blob = await streamToBlob(sealed.stream);
    const options = { ...openAt(AFTER), fetchWrappedKey: async () => server.store.get("lock_0000000000000001")! };
    expect(await errorCode(open(blob, { ...options, allowedApiOrigins: ["https://other.example.com"] }))).toBe("unsupported");
    await expect(open(blob, { ...options, allowedApiOrigins: ["https://api.example.com"] })).resolves.toBeTruthy();
  });

  it("a key from another file doesn't open this one", async () => {
    const server = fakeServer();
    clock = T0;
    const make = () =>
      seal({
        mode: "server",
        file: new Blob(["secret"]),
        name: "x",
        unlockAt: UNLOCK,
        expiresAt: UNLOCK + 3600 * 1000,
        register: server.register,
        timelock,
      });
    const first = await streamToBlob((await make()).stream);
    await make();
    const wrongKey = server.store.get("lock_0000000000000002")!;
    expect(await errorCode(open(first, { ...openAt(AFTER), fetchWrappedKey: async () => wrongKey }))).toBe("damaged");
  });
});
