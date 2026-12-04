import { isNative, saveNative, shareNative } from "./native";

/** Web: downloads the file. Android: asks where to save it. Resolves false if cancelled. */
export async function saveFile(blob: Blob, name: string, mimeType = blob.type): Promise<boolean> {
  if (isNative) return saveNative(blob, name, mimeType);
  download(blob, name);
  return true;
}

/** Android only: the system share sheet (WhatsApp, email, another app...). */
export async function shareFile(blob: Blob, name: string, title: string): Promise<boolean> {
  return shareNative(blob, name, title);
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
