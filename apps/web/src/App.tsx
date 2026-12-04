import { App as NativeApp } from "@capacitor/app";
import { looksLikePostdated } from "@postdated/core";
import { useEffect, useRef, useState } from "react";
import { LockView } from "./components/LockView";
import { OpenView } from "./components/OpenView";
import { clearOutgoing, isNative, watchIncomingFiles } from "./lib/native";

type Tab = "lock" | "open";

export function App() {
  const [tab, setTab] = useState<Tab>(() => (location.hash === "#open" ? "open" : "lock"));
  const [toOpen, setToOpen] = useState<File | null>(null);
  const [toLock, setToLock] = useState<File | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);

  useEffect(() => {
    history.replaceState(null, "", tab === "open" ? "#open" : location.pathname + location.search);
  }, [tab]);

  // Android: files opened with or shared to the app.
  useEffect(() => {
    void clearOutgoing();
    return watchIncomingFiles(
      async (file) => {
        setNotice(null);
        setAboutOpen(false);
        if (await looksLikePostdated(file)) {
          setToOpen(file);
          setTab("open");
        } else {
          setToLock(file);
          setTab("lock");
        }
      },
      () => setNotice("Couldn't read that file."),
    );
  }, []);

  // Android back button: close the sheet, then go back to Lock, then leave.
  const back = useRef(() => {});
  back.current = () => {
    if (aboutOpen) setAboutOpen(false);
    else if (tab === "open") setTab("lock");
    else void NativeApp.exitApp();
  };
  useEffect(() => {
    if (!isNative) return;
    const listener = NativeApp.addListener("backButton", () => back.current());
    return () => void listener.then((l) => l.remove());
  }, []);

  return (
    <div className="app">
      <header className="top">
        <span className="wordmark">Postdated</span>
        <button type="button" className="about-button" aria-label="How it works" onClick={() => setAboutOpen(true)}>
          ?
        </button>
      </header>

      <nav className="tabs" role="tablist" aria-label="Lock or open">
        <button type="button" role="tab" aria-selected={tab === "lock"} onClick={() => setTab("lock")}>
          Lock
        </button>
        <button type="button" role="tab" aria-selected={tab === "open"} onClick={() => setTab("open")}>
          Open
        </button>
      </nav>

      {notice && <p className="error">{notice}</p>}

      <main>
        {tab === "lock" ? (
          <LockView
            initialFile={toLock}
            onOpenInstead={(file) => {
              setToOpen(file);
              setTab("open");
            }}
          />
        ) : (
          <OpenView initialFile={toOpen} />
        )}
      </main>

      {aboutOpen && <About onClose={() => setAboutOpen(false)} />}
    </div>
  );
}

function About({ onClose }: { onClose: () => void }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="How it works" onClick={(e) => e.stopPropagation()}>
        <h2>How it works</h2>
        <p>Nobody can open a locked file before its time. Not the person you send it to, and not us.</p>
        <p>
          The time comes from <a href="https://drand.love" target="_blank" rel="noreferrer">drand</a>, a public clock run
          by a group of universities and companies.
        </p>
        <p>If you set an expiry, our server keeps the key and deletes it when time's up. Without one, no server is involved.</p>
        <p>Anyone with the file can open it once it unlocks.</p>
        <button type="button" className="secondary" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>
  );
}
