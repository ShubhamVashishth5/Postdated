import { App as NativeApp } from "@capacitor/app";
import { looksLikePostdated } from "@postdated/core";
import { useEffect, useRef, useState } from "react";
import { Security, Steps } from "./components/Explainer";
import { LockView } from "./components/LockView";
import { OpenView } from "./components/OpenView";
import { Site } from "./components/Site";
import { clearOutgoing, isNative, watchIncomingFiles } from "./lib/native";

type Tab = "lock" | "open";

const INTRO_SEEN = "postdated.introSeen";

export function App() {
  const [tab, setTab] = useState<Tab>(() => (location.hash === "#open" ? "open" : "lock"));
  const [toOpen, setToOpen] = useState<File | null>(null);
  const [toLock, setToLock] = useState<File | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // On Android, explain the app the first time it opens.
  const [aboutOpen, setAboutOpen] = useState(() => isNative && !localStorage.getItem(INTRO_SEEN));
  const closeAbout = () => {
    localStorage.setItem(INTRO_SEEN, "1");
    setAboutOpen(false);
  };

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
    if (aboutOpen) closeAbout();
    else if (tab === "open") setTab("lock");
    else void NativeApp.exitApp();
  };
  useEffect(() => {
    if (!isNative) return;
    const listener = NativeApp.addListener("backButton", () => back.current());
    return () => void listener.then((l) => l.remove());
  }, []);

  const tool = (
    <div className="tool">
      <nav className="tabs" role="tablist" aria-label="Lock or open">
        <button type="button" role="tab" aria-selected={tab === "lock"} onClick={() => setTab("lock")}>
          Lock
        </button>
        <button type="button" role="tab" aria-selected={tab === "open"} onClick={() => setTab("open")}>
          Open
        </button>
      </nav>

      {notice && <p className="error notice">{notice}</p>}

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
    </div>
  );

  // On the web the app sits inside a page that explains it; the Android app is just the app.
  if (!isNative) return <Site app={tool} />;

  return (
    <div className="app">
      <header className="top">
        <span className="wordmark">Postdated</span>
        <button type="button" className="about-button" aria-label="How it works" onClick={() => setAboutOpen(true)}>
          ?
        </button>
      </header>
      {tool}
      {aboutOpen && <About onClose={closeAbout} />}
    </div>
  );
}

function About({ onClose }: { onClose: () => void }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="How Postdated works" onClick={(e) => e.stopPropagation()}>
        <h2>Send a file that opens later</h2>
        <p className="sheet-lead">Pick a file and a date. Until then, nobody can open it. Not the person you send it to, and not us.</p>
        <Steps />
        <h2>How secure is it?</h2>
        <Security />
        <button type="button" className="primary" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>
  );
}
