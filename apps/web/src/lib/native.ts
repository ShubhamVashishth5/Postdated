// Android (Capacitor) glue: files coming into the app, and files going out of it.

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export const isNative = Capacitor.isNativePlatform();

interface IncomingFile {
  uri: string;
  name: string;
  size: number;
  mimeType: string | null;
}

interface PostdatedFilesPlugin {
  takePendingFile(): Promise<{ file?: IncomingFile }>;
  saveAs(options: { path: string; name: string; mimeType: string }): Promise<{ saved: boolean }>;
  addListener(event: "fileReceived", listener: () => void): Promise<PluginListenerHandle>;
}

const PostdatedFiles = registerPlugin<PostdatedFilesPlugin>("PostdatedFiles");

/**
 * Calls onFile with the file that launched the app ("Open with" or the share sheet),
 * and with every file handed to it later. Returns a function that stops listening.
 */
export function watchIncomingFiles(onFile: (file: File) => void, onError: (error: unknown) => void): () => void {
  if (!isNative) return () => {};

  const take = async () => {
    try {
      const { file } = await PostdatedFiles.takePendingFile();
      if (file) onFile(await readIncoming(file));
    } catch (e) {
      onError(e);
    }
  };

  let handle: PluginListenerHandle | undefined;
  let stopped = false;
  void PostdatedFiles.addListener("fileReceived", take).then((h) => {
    if (stopped) void h.remove();
    else handle = h;
  });
  void take();
  return () => {
    stopped = true;
    void handle?.remove();
  };
}

/** Reads a content:// URI through Capacitor's local server: streamed, no base64. */
async function readIncoming(file: IncomingFile): Promise<File> {
  const res = await fetch(Capacitor.convertFileSrc(file.uri));
  if (!res.ok) throw new Error(`Couldn't read ${file.name}`);
  const blob = await res.blob();
  return new File([blob], file.name, { type: file.mimeType ?? blob.type });
}

/** Lets the user pick where to save. Resolves false if they cancel. */
export async function saveNative(blob: Blob, name: string, mimeType: string): Promise<boolean> {
  const path = await writeToCache(blob, name);
  const { saved } = await PostdatedFiles.saveAs({ path, name, mimeType: mimeType || "application/octet-stream" });
  return saved;
}

/** Opens the system share sheet. Resolves false if the user backs out. */
export async function shareNative(blob: Blob, name: string, title: string): Promise<boolean> {
  const path = await writeToCache(blob, name);
  try {
    await Share.share({ title, dialogTitle: title, files: [path] });
    return true;
  } catch (e) {
    if (e instanceof Error && /cancel/i.test(e.message)) return false;
    throw e;
  }
}

const OUT_DIR = "out";
const WRITE_CHUNK = 3 * 1024 * 1024;

/** Removes files written for earlier saves and shares. Call once at startup. */
export async function clearOutgoing(): Promise<void> {
  if (!isNative) return;
  try {
    const { files } = await Filesystem.readdir({ path: "", directory: Directory.Cache });
    if (files.some((f) => f.name === OUT_DIR)) {
      await Filesystem.rmdir({ path: OUT_DIR, directory: Directory.Cache, recursive: true });
    }
  } catch {
    // Nothing to clean, or the cache is unavailable; not worth bothering the user.
  }
}

async function writeToCache(blob: Blob, name: string): Promise<string> {
  const path = `${OUT_DIR}/${crypto.randomUUID()}/${safeFileName(name)}`;
  await Filesystem.writeFile({ path, data: "", directory: Directory.Cache, recursive: true });
  for (let offset = 0; offset < blob.size; offset += WRITE_CHUNK) {
    const data = await toBase64(blob.slice(offset, offset + WRITE_CHUNK));
    await Filesystem.appendFile({ path, data, directory: Directory.Cache });
  }
  return (await Filesystem.getUri({ path, directory: Directory.Cache })).uri;
}

function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().slice(0, 150);
  return cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : "file";
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
