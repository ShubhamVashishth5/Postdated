import { FILE_EXTENSION, LIMITS, MIME_TYPE, createLock, seal, streamToBlob, type Header } from "@postdated/core";
import { useEffect, useState, type FormEvent } from "react";
import { API_URL, IS_TOUCH, MAX_FILE_BYTES, TURNSTILE_SITE_KEY } from "../lib/config";
import { describeError } from "../lib/errors";
import { defaultUnlock, formatBytes, formatWhen, fromLocalInput, toLocalInput } from "../lib/format";
import { addMyLock, loadMyLocks } from "../lib/myLocks";
import { isNative } from "../lib/native";
import { saveFile, shareFile } from "../lib/save";
import { DateTimeField } from "./DateTimeField";
import { DropZone } from "./DropZone";
import { CheckIcon, CloseIcon } from "./Icons";
import { MyLocks } from "./MyLocks";
import { Turnstile } from "./Turnstile";

const WEEK = 7 * 24 * 60 * 60 * 1000;

type State =
  | { kind: "form" }
  | { kind: "working"; step: string }
  | { kind: "done"; blob: Blob; fileName: string; header: Header };

interface Props {
  /** A file handed to the app from outside (Android share sheet). */
  initialFile: File | null;
  onOpenInstead: (file: File) => void;
}

export function LockView({ initialFile, onOpenInstead }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [unlockInput, setUnlockInput] = useState(() => toLocalInput(defaultUnlock()));
  // An expiry needs the server to hold the key; without one, the key travels in the file.
  const [expiryInput, setExpiryInput] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileKey, setTurnstileKey] = useState(0);
  const [state, setState] = useState<State>({ kind: "form" });
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [myLocks, setMyLocks] = useState(() => loadMyLocks());

  useEffect(() => {
    if (!initialFile) return;
    setFile(initialFile);
    setError(null);
    setState({ kind: "form" });
  }, [initialFile]);

  const unlockAt = fromLocalInput(unlockInput);
  const expires = expiryInput !== null;
  const expiresAt = expires ? fromLocalInput(expiryInput) : NaN;
  const needsTurnstile = expires && TURNSTILE_SITE_KEY !== undefined;
  const problem = validate();

  /** null when ready; "" when not ready but nothing worth saying. */
  function validate(): string | null {
    const now = Date.now();
    if (!file) return "";
    if (file.size > MAX_FILE_BYTES) return `Files up to ${formatBytes(MAX_FILE_BYTES)} for now.`;
    if (Number.isNaN(unlockAt) || unlockAt <= now) return "Pick a time in the future.";
    if (expires) {
      if (Number.isNaN(expiresAt) || expiresAt < unlockAt + LIMITS.minWindowMs) return "It has to expire after it opens.";
      if (expiresAt > now + LIMITS.maxLifetimeMs) return "Expiry can be at most 2 years away.";
    }
    if (needsTurnstile && !turnstileToken) return "";
    return null;
  }

  function chooseFile(f: File) {
    if (f.name.endsWith(FILE_EXTENSION)) onOpenInstead(f);
    else setFile(f);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file || problem !== null) return;
    setError(null);
    setState({ kind: "working", step: "Locking the key to the date…" });
    try {
      const sealed = expires
        ? await seal({
            mode: "server",
            file,
            name: file.name,
            unlockAt,
            expiresAt,
            register: async (req) => {
              setState({ kind: "working", step: "Saving the key on our server…" });
              return { api: API_URL, ...(await createLock(API_URL, { ...req, turnstileToken: turnstileToken ?? undefined })) };
            },
          })
        : await seal({ mode: "embedded", file, name: file.name, unlockAt });
      setState({ kind: "working", step: "Encrypting…" });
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
      setNote(null);
      setState({ kind: "done", blob, fileName: sealed.fileName, header: sealed.header });
    } catch (err) {
      setError(describeError(err));
      setState({ kind: "form" });
    } finally {
      setTurnstileToken(null);
      setTurnstileKey((k) => k + 1);
    }
  }

  async function act(action: () => Promise<boolean>, done: string) {
    setNote(null);
    try {
      if (await action()) setNote(done);
    } catch (err) {
      setNote(describeError(err));
    }
  }

  const sentList = <MyLocks locks={myLocks} onChange={() => setMyLocks(loadMyLocks())} />;

  if (state.kind === "done") {
    const { header, fileName, blob } = state;
    return (
      <div className="screen">
        <div className="stage done">
          <span className="done-mark">
            <CheckIcon />
          </span>
          <h2>Locked</h2>
          <p className="file-name">{fileName}</p>
          <p className="explain">
            Send it however you like. Nobody can read it before it opens
            {header.mode === "server" ? ", and once it expires we delete the key." : "."}
          </p>
        </div>

        <div className="rows panel">
          <div className="row">
            <span>Opens</span>
            <span className="row-text">{formatWhen(Date.parse(header.unlockAt))}</span>
          </div>
          <div className="row">
            <span>Expires</span>
            <span className="row-text">
              {header.mode === "server" ? formatWhen(Date.parse(header.expiresAt)) : "Never"}
            </span>
          </div>
        </div>

        {isNative ? (
          <div className="buttons">
            <button type="button" className="primary" onClick={() => act(() => shareFile(blob, fileName, "Send"), "Sent")}>
              Send
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => act(() => saveFile(blob, fileName, "application/octet-stream"), "Saved")}
            >
              Save
            </button>
          </div>
        ) : (
          <button type="button" className="primary" onClick={() => saveFile(blob, fileName)}>
            Download
          </button>
        )}
        {note && <p className="hint">{note}</p>}
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setFile(null);
            setState({ kind: "form" });
          }}
        >
          Lock another file
        </button>
      </div>
    );
  }

  const working = state.kind === "working";
  return (
    <form className="screen" onSubmit={submit}>
      <div className="stage">
        <DropZone
          file={file}
          onFile={chooseFile}
          placeholder="Choose a file"
          hint={isNative ? "or share one from another app" : IS_TOUCH ? "" : "or drop it here"}
        />
      </div>

      {sentList}

      <div className="rows panel">
        <div className="row">
          <span>Opens</span>
          <DateTimeField label="Opens" value={unlockInput} onChange={setUnlockInput} />
        </div>
        <div className="row">
          <span>Expires</span>
          {expires ? (
            <span className="row-value">
              <DateTimeField label="Expires" value={expiryInput} onChange={setExpiryInput} />
              <button type="button" className="icon-button" aria-label="Never expire" onClick={() => setExpiryInput(null)}>
                <CloseIcon />
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="never"
              onClick={() => setExpiryInput(toLocalInput((Number.isNaN(unlockAt) ? defaultUnlock() : unlockAt) + WEEK))}
            >
              Never
            </button>
          )}
        </div>
      </div>

      {problem === null || problem === "" ? (
        <p className="explain">{describeChoice(unlockAt, expires ? expiresAt : null)}</p>
      ) : null}

      {needsTurnstile && <Turnstile key={turnstileKey} siteKey={TURNSTILE_SITE_KEY!} onToken={setTurnstileToken} />}
      {error && <p className="error">{error}</p>}
      {problem && !working && <p className="hint">{problem}</p>}

      <button type="submit" className="primary" disabled={working || problem !== null}>
        {state.kind === "working" ? state.step : "Lock"}
      </button>
    </form>
  );
}

/** One plain sentence about what the chosen settings mean. */
function describeChoice(unlockAt: number, expiresAt: number | null): string {
  if (Number.isNaN(unlockAt)) return "";
  const opens = `Nobody can open it before ${formatWhen(unlockAt)}, not even us.`;
  if (expiresAt === null) return `${opens} The key travels inside the file, so nothing is kept on our server.`;
  if (Number.isNaN(expiresAt)) return opens;
  return `${opens} Our server keeps the key until ${formatWhen(expiresAt)}, then deletes it.`;
}
