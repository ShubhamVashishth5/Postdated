import {
  FILE_EXTENSION,
  drandTimelock,
  fetchLock,
  inspect,
  isPostdatedError,
  open,
  roundTime,
  streamToBlob,
  type FileMeta,
  type Header,
  type Timelock,
} from "@postdated/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { IS_TOUCH, TRUSTED_API_ORIGINS } from "../lib/config";
import { describeError } from "../lib/errors";
import { formatBytes, formatCountdown, formatWhen } from "../lib/format";
import { isNative } from "../lib/native";
import { saveFile, shareFile } from "../lib/save";
import { DropZone } from "./DropZone";
import { CheckIcon } from "./Icons";

type State =
  | { kind: "empty" }
  | { kind: "ready" }
  | { kind: "waiting"; until: number }
  | { kind: "opening"; step: string }
  | { kind: "opened"; blob: Blob; meta: FileMeta }
  | { kind: "error"; message: string; retry: boolean };

/** drand can lag the local clock by a few seconds; keep retrying this long after the unlock time. */
const RETRY_WINDOW_MS = 20_000;

export function OpenView({ initialFile }: { initialFile: File | null }) {
  const [file, setFile] = useState<File | null>(initialFile);
  const [header, setHeader] = useState<Header | null>(null);
  const [state, setState] = useState<State>({ kind: "empty" });
  const [note, setNote] = useState<string | null>(null);
  const current = useRef<File | null>(null);
  const now = useNow(state.kind === "waiting");

  useEffect(() => setFile(initialFile), [initialFile]);

  useEffect(() => {
    current.current = file;
    setHeader(null);
    setNote(null);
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
    const step = (text: string) => current.current === target && setState({ kind: "opening", step: text });
    step("Checking the time with drand…");
    // Wrap the network steps so the button can say what's happening.
    const drand = drandTimelock();
    const timelock: Timelock = {
      encrypt: drand.encrypt,
      decrypt: async (ciphertext) => {
        step("Checking the time with drand…");
        const key = await drand.decrypt(ciphertext);
        step("Decrypting…");
        return key;
      },
    };
    try {
      const opened = await open(target, {
        allowedApiOrigins: TRUSTED_API_ORIGINS,
        timelock,
        fetchWrappedKey: async (h) => {
          step("Getting the key from our server…");
          return (await fetchLock(h.api, h.lockId)).wrappedKey;
        },
      });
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
      setState({ kind: "error", message: describeError(e), retry: isPostdatedError(e, "network") });
    }
  }, []);

  // Open by itself when the countdown runs out.
  useEffect(() => {
    if (state.kind === "waiting" && now >= state.until && file) attempt(file);
  }, [now, state, file, attempt]);

  async function act(action: () => Promise<boolean>, done: string) {
    setNote(null);
    try {
      if (await action()) setNote(done);
    } catch (e) {
      setNote(describeError(e));
    }
  }

  if (state.kind === "opened") {
    const name = state.meta.name || "file";
    return (
      <div className="screen">
        <div className="stage done opened">
          <span className="done-mark">
            <CheckIcon />
          </span>
          <h2>Opened</h2>
          <p className="file-name">{name}</p>
          <p className="meta">{formatBytes(state.meta.size)} · decrypted on this device</p>
        </div>
        <div className="buttons">
          <button
            type="button"
            className="primary"
            onClick={() => act(() => saveFile(state.blob, name, state.meta.type), "Saved")}
          >
            {isNative ? "Save" : "Download"}
          </button>
          {isNative && (
            <button type="button" className="secondary" onClick={() => act(() => shareFile(state.blob, name, "Open with"), "")}>
              Open in…
            </button>
          )}
        </div>
        {note && <p className="hint">{note}</p>}
        <button type="button" className="text-button" onClick={() => setFile(null)}>
          Open another file
        </button>
      </div>
    );
  }

  return (
    <div className="screen">
      <div className="stage">
        <DropZone
          file={file}
          onFile={setFile}
          placeholder="Choose a .postdated file"
          hint={isNative ? "or open one with Postdated" : IS_TOUCH ? "" : "or drop it here"}
          accept={isNative ? undefined : FILE_EXTENSION}
        />
      </div>

      {!file && (
        <p className="explain">
          Got a .postdated file? Open it here. If it's not time yet, you'll see a countdown and it opens by itself.
        </p>
      )}

      {header && (
        <div className="rows panel">
          <div className="row">
            <span>Opens</span>
            <span className="row-text">{formatWhen(roundTime(header.round))}</span>
          </div>
          <div className="row">
            <span>Expires</span>
            <span className="row-text">{header.mode === "server" ? formatWhen(Date.parse(header.expiresAt)) : "Never"}</span>
          </div>
        </div>
      )}

      {state.kind === "error" && <p className="error">{state.message}</p>}
      {state.kind === "error" && state.retry && file && (
        <button type="button" className="secondary" onClick={() => attempt(file)}>
          Try again
        </button>
      )}

      {state.kind === "waiting" && (
        <div className="countdown" aria-live="polite">
          <span className="clock">{formatCountdown(state.until - now)}</span>
          <span className="hint">until it opens</span>
          <span className="explain countdown-note">Keep this screen open and it will unlock by itself.</span>
        </div>
      )}

      {(state.kind === "ready" || state.kind === "opening") && file && (
        <button type="button" className="primary" disabled={state.kind === "opening"} onClick={() => attempt(file)}>
          {state.kind === "opening" ? state.step : "Open"}
        </button>
      )}
    </div>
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
