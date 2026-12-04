import {
  FILE_EXTENSION,
  LIMITS,
  MIME_TYPE,
  createLock,
  seal,
  streamToBlob,
  type Header,
} from "@postdated/core";
import { useEffect, useState, type FormEvent } from "react";
import { API_URL, MAX_FILE_BYTES, TURNSTILE_SITE_KEY } from "../lib/config";
import { describeError } from "../lib/errors";
import { defaultUnlock, formatBytes, formatWhen, fromLocalInput, timeZone, toLocalInput } from "../lib/format";
import { addMyLock, loadMyLocks } from "../lib/myLocks";
import { isNative } from "../lib/native";
import { saveFile, shareFile } from "../lib/save";
import { DropZone } from "./DropZone";
import { MyLocks } from "./MyLocks";
import { Turnstile } from "./Turnstile";

type Mode = "server" | "embedded";
const WEEK = 7 * 24 * 60 * 60 * 1000;

type State =
  | { kind: "form" }
  | { kind: "working" }
  | { kind: "done"; blob: Blob; fileName: string; header: Header; deleteToken?: string };

interface Props {
  /** A file handed to the app from outside (Android share sheet). */
  initialFile: File | null;
  onOpenInstead: (file: File) => void;
}

export function LockView({ initialFile, onOpenInstead }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<Mode>("server");
  const [unlockInput, setUnlockInput] = useState(() => toLocalInput(defaultUnlock()));
  const [expiryInput, setExpiryInput] = useState(() => toLocalInput(defaultUnlock() + WEEK));
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileKey, setTurnstileKey] = useState(0);
  const [state, setState] = useState<State>({ kind: "form" });
  const [error, setError] = useState<string | null>(null);
  const [myLocks, setMyLocks] = useState(() => loadMyLocks());
  const [savedNote, setSavedNote] = useState<string | null>(null);

  useEffect(() => {
    if (!initialFile) return;
    setFile(initialFile);
    setError(null);
    setState({ kind: "form" });
  }, [initialFile]);

  const unlockAt = fromLocalInput(unlockInput);
  const expiresAt = fromLocalInput(expiryInput);
  const needsTurnstile = mode === "server" && TURNSTILE_SITE_KEY !== undefined;
  const problem = validate();

  function validate(): string | null {
    const now = Date.now();
    if (!file) return "Choose a file to lock.";
    if (file.size > MAX_FILE_BYTES) return `Files up to ${formatBytes(MAX_FILE_BYTES)} for now.`;
    if (Number.isNaN(unlockAt)) return "Pick when it opens.";
    if (unlockAt <= now) return "The unlock time has to be in the future.";
    if (mode === "server") {
      if (Number.isNaN(expiresAt)) return "Pick when it stops opening.";
      if (expiresAt < unlockAt + LIMITS.minWindowMs) return "Leave at least a minute between opening and expiry.";
      if (expiresAt > now + LIMITS.maxLifetimeMs) return "Expiry can be at most two years away.";
    }
    if (needsTurnstile && !turnstileToken) return "Complete the check above.";
    return null;
  }

  function chooseFile(f: File) {
    if (f.name.endsWith(FILE_EXTENSION)) {
      onOpenInstead(f);
      return;
    }
    setFile(f);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file || problem) return;
    setError(null);
    setState({ kind: "working" });
    try {
      const sealed =
        mode === "server"
          ? await seal({
              mode,
              file,
              name: file.name,
              unlockAt,
              expiresAt,
              register: async (req) => ({
                api: API_URL,
                ...(await createLock(API_URL, { ...req, turnstileToken: turnstileToken ?? undefined })),
              }),
            })
          : await seal({ mode, file, name: file.name, unlockAt });
      const blob = await streamToBlob(sealed.stream, MIME_TYPE);

      if (sealed.header.mode === "server" && sealed.deleteToken) {
        addMyLock({
          lockId: sealed.header.lockId,
          api: sealed.header.api,
          deleteToken: sealed.deleteToken,
          fileName: sealed.fileName,
          unlockAt: sealed.header.unlockAt,
          expiresAt: sealed.header.expiresAt,
        });
        setMyLocks(loadMyLocks());
      }
      setState({ kind: "done", blob, fileName: sealed.fileName, header: sealed.header, deleteToken: sealed.deleteToken });
    } catch (err) {
      setError(describeError(err));
      setState({ kind: "form" });
    } finally {
      setTurnstileToken(null);
      setTurnstileKey((k) => k + 1);
    }
  }

  function reset() {
    setFile(null);
    setSavedNote(null);
    setState({ kind: "form" });
  }

  async function fileAction(action: () => Promise<boolean>, done: string) {
    setSavedNote(null);
    try {
      if (await action()) setSavedNote(done);
    } catch (err) {
      setSavedNote(describeError(err));
    }
  }

  if (state.kind === "done") {
    const { header, fileName, blob } = state;
    return (
      <>
        <section className="card done">
          <p className="eyebrow">Locked</p>
          <h2 className="file-name">{fileName}</h2>
          <p>
            Opens <strong>{formatWhen(Date.parse(header.unlockAt))}</strong> <span className="muted">({timeZone()})</span>
            {header.mode === "server" ? (
              <>
                {" "}
                and can be opened until <strong>{formatWhen(Date.parse(header.expiresAt))}</strong>. After that its key is
                deleted.
              </>
            ) : (
              <>. The key is inside the file, so it never expires.</>
            )}
          </p>
          {isNative ? (
            <div className="actions">
              <button
                type="button"
                className="primary"
                onClick={() => fileAction(() => shareFile(blob, fileName, `Send ${fileName}`), "Shared.")}
              >
                Send…
              </button>
              <button
                type="button"
                className="quiet"
                onClick={() => fileAction(() => saveFile(blob, fileName, "application/octet-stream"), "Saved.")}
              >
                Save to device
              </button>
            </div>
          ) : (
            <button type="button" className="primary" onClick={() => saveFile(blob, fileName)}>
              Download {formatBytes(blob.size)}
            </button>
          )}
          {savedNote && <p className="muted small">{savedNote}</p>}
          <p className="muted small">
            Send this file to the recipient any way you like: email, chat, a USB stick. Anyone who has it can open it once
            it unlocks, so share it like you'd share a password.
          </p>
          {state.deleteToken && (
            <p className="muted small">
              This {isNative ? "phone" : "browser"} remembers the lock, so you can cancel it below until it expires.
            </p>
          )}
          <button type="button" className="link" onClick={reset}>
            Lock another file
          </button>
        </section>
        <MyLocks locks={myLocks} onChange={() => setMyLocks(loadMyLocks())} />
      </>
    );
  }

  const working = state.kind === "working";
  return (
    <>
      <form className="card" onSubmit={submit}>
        <DropZone
          file={file}
          onFile={chooseFile}
          label="Choose a file to lock"
          hint={isNative ? "or share one to Postdated from any app" : "or drop it here"}
        />

        <label className="field">
          <span>Opens on</span>
          <input type="datetime-local" value={unlockInput} onChange={(e) => setUnlockInput(e.target.value)} required />
          <span className="muted small">Your time zone: {timeZone()}</span>
        </label>

        <fieldset className="modes">
          <legend>Where the key lives</legend>
          <label className={`mode${mode === "server" ? " selected" : ""}`}>
            <input type="radio" name="mode" checked={mode === "server"} onChange={() => setMode("server")} />
            <span>
              <strong>On our server</strong>
              <span className="muted">Can also expire. After the expiry time the key is deleted.</span>
            </span>
          </label>
          <label className={`mode${mode === "embedded" ? " selected" : ""}`}>
            <input type="radio" name="mode" checked={mode === "embedded"} onChange={() => setMode("embedded")} />
            <span>
              <strong>Inside the file</strong>
              <span className="muted">No server involved. Opens after the date and never expires.</span>
            </span>
          </label>
        </fieldset>

        {mode === "server" && (
          <label className="field">
            <span>Stops opening on</span>
            <input type="datetime-local" value={expiryInput} onChange={(e) => setExpiryInput(e.target.value)} required />
          </label>
        )}

        {needsTurnstile && <Turnstile key={turnstileKey} siteKey={TURNSTILE_SITE_KEY!} onToken={setTurnstileToken} />}

        {error && <p className="error">{error}</p>}
        <button type="submit" className="primary" disabled={working || problem !== null}>
          {working ? "Locking…" : "Lock file"}
        </button>
        {problem && !working && file && <p className="muted small center">{problem}</p>}
      </form>
      <MyLocks locks={myLocks} onChange={() => setMyLocks(loadMyLocks())} />
    </>
  );
}
