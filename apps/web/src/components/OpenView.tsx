import {
  FILE_EXTENSION,
  inspect,
  isPostdatedError,
  open,
  roundTime,
  streamToBlob,
  type FileMeta,
  type Header,
} from "@postdated/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { TRUSTED_API_ORIGINS } from "../lib/config";
import { describeError } from "../lib/errors";
import { formatBytes, formatCountdown, formatWhen, timeZone } from "../lib/format";
import { isNative } from "../lib/native";
import { saveFile, shareFile } from "../lib/save";
import { DropZone } from "./DropZone";

type State =
  | { kind: "empty" }
  | { kind: "ready" }
  | { kind: "waiting"; until: number }
  | { kind: "opening" }
  | { kind: "opened"; blob: Blob; meta: FileMeta }
  | { kind: "error"; message: string; retry: boolean };

/** drand can lag the local clock by a few seconds; keep retrying this long after the unlock time. */
const RETRY_WINDOW_MS = 20_000;

export function OpenView({ initialFile }: { initialFile: File | null }) {
  const [file, setFile] = useState<File | null>(initialFile);
  const [header, setHeader] = useState<Header | null>(null);
  const [state, setState] = useState<State>({ kind: "empty" });
  const current = useRef<File | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const now = useNow(state.kind === "waiting");

  useEffect(() => setFile(initialFile), [initialFile]);

  useEffect(() => {
    current.current = file;
    setHeader(null);
    setSavedNote(null);
    if (!file) {
      setState({ kind: "empty" });
      return;
    }
    inspect(file)
      .then((h) => {
        if (current.current !== file) return;
        setHeader(h);
        const opensAt = roundTime(h.round);
        setState(Date.now() < opensAt ? { kind: "waiting", until: opensAt } : { kind: "ready" });
      })
      .catch((e) => current.current === file && setState({ kind: "error", message: describeError(e), retry: false }));
  }, [file]);

  const attempt = useCallback(async (target: File) => {
    setState({ kind: "opening" });
    try {
      const opened = await open(target, { allowedApiOrigins: TRUSTED_API_ORIGINS });
      const blob = await streamToBlob(opened.stream, opened.meta.type);
      if (current.current === target) setState({ kind: "opened", blob, meta: opened.meta });
    } catch (e) {
      if (current.current !== target) return;
      if (isPostdatedError(e, "too-early")) {
        const until = e.unlockAt ?? Date.now();
        if (Date.now() >= until && Date.now() < until + RETRY_WINDOW_MS) {
          setTimeout(() => current.current === target && attempt(target), 2000);
        } else {
          setState({ kind: "waiting", until: Math.max(until, Date.now() + 2000) });
        }
        return;
      }
      const retry = isPostdatedError(e, "network");
      setState({ kind: "error", message: describeError(e), retry });
    }
  }, []);

  // Open automatically when the countdown runs out.
  useEffect(() => {
    if (state.kind === "waiting" && now >= state.until && file) attempt(file);
  }, [now, state, file, attempt]);

  return (
    <section className="card">
      <DropZone
        file={file}
        onFile={setFile}
        label="Choose a .postdated file"
        hint={isNative ? "or open one with Postdated from your files or chats" : "or drop it here"}
        accept={isNative ? undefined : FILE_EXTENSION}
      />

      {header && <HeaderSummary header={header} />}

      {state.kind === "ready" && file && (
        <button type="button" className="primary" onClick={() => attempt(file)}>
          Open file
        </button>
      )}

      {state.kind === "waiting" && (
        <div className="countdown" aria-live="polite">
          <span className="muted small">Opens in</span>
          <span className="clock">{formatCountdown(state.until - now)}</span>
          <span className="muted small">Keep this page open and it will open on its own.</span>
        </div>
      )}

      {state.kind === "opening" && <p className="center muted">Checking the time with drand and unlocking…</p>}

      {state.kind === "opened" && (
        <div className="opened">
          <p className="eyebrow">Opened</p>
          <p className="file-name">{state.meta.name || "file"}</p>
          <p className="muted small">{formatBytes(state.meta.size)}</p>
          <button
            type="button"
            className="primary"
            onClick={async () => {
              setSavedNote(null);
              try {
                if (await saveFile(state.blob, state.meta.name || "file", state.meta.type)) setSavedNote("Saved.");
              } catch (e) {
                setSavedNote(describeError(e));
              }
            }}
          >
            {isNative ? "Save to device" : "Save file"}
          </button>
          {isNative && (
            <button
              type="button"
              className="quiet"
              onClick={async () => {
                try {
                  await shareFile(state.blob, state.meta.name || "file", "Open with");
                } catch (e) {
                  setSavedNote(describeError(e));
                }
              }}
            >
              Open in another app
            </button>
          )}
          {savedNote && <p className="muted small">{savedNote}</p>}
        </div>
      )}

      {state.kind === "error" && (
        <>
          <p className="error">{state.message}</p>
          {state.retry && file && (
            <button type="button" className="quiet" onClick={() => attempt(file)}>
              Try again
            </button>
          )}
        </>
      )}
    </section>
  );
}

function HeaderSummary({ header }: { header: Header }) {
  const opensAt = roundTime(header.round);
  return (
    <dl className="summary">
      <div>
        <dt>Opens</dt>
        <dd>
          {formatWhen(opensAt)} <span className="muted">({timeZone()})</span>
        </dd>
      </div>
      {header.mode === "server" ? (
        <div>
          <dt>Until</dt>
          <dd>{formatWhen(Date.parse(header.expiresAt))}</dd>
        </div>
      ) : (
        <div>
          <dt>Until</dt>
          <dd>No expiry. The key is inside the file.</dd>
        </div>
      )}
    </dl>
  );
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}
