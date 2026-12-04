import { App as NativeApp } from "@capacitor/app";
import { looksLikePostdated } from "@postdated/core";
import { useEffect, useRef, useState, type TouchEvent } from "react";
import { Security, Steps } from "./components/Explainer";
import { LockView } from "./components/LockView";
import { OpenView } from "./components/OpenView";
import { Sheet } from "./components/Sheet";
import { Site } from "./components/Site";
import { IS_TOUCH } from "./lib/config";
import { clearOutgoing, isNative, watchIncomingFiles } from "./lib/native";

type Tab = "lock" | "open";

const INTRO_SEEN = "postdated.introSeen";

export function App() {
  const [tab, setTabState] = useState<Tab>(() => (location.hash === "#open" ? "open" : "lock"));
  // Slide between tabs (Open comes in from the right, Lock from the left), but not on first show.
  const [switched, setSwitched] = useState(false);
  const setTab = (next: Tab) => {
    setSwitched(true);
    setTabState(next);
  };
  const slide = switched ? (tab === "open" ? "from-right" : "from-left") : null;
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

  // Swipe left or right on a touch screen to switch between Lock and Open.
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    if (!(isNative || IS_TOUCH) || aboutOpen) return;
    const t = e.touches[0]!;
    swipe.current = { x: t.clientX, y: t.clientY, t: performance.now() };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const t = e.changedTouches[0]!;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy) && performance.now() - start.t < 600) {
      setTab(dx < 0 ? "open" : "lock");
    }
  };

  const tool = (
    <div className="tool" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <nav className="tabs" role="tablist" aria-label="Lock or open">
        <button type="button" role="tab" aria-selected={tab === "lock"} onClick={() => setTab("lock")}>
          Lock
        </button>
        <button type="button" role="tab" aria-selected={tab === "open"} onClick={() => setTab("open")}>
          Open
        </button>
      </nav>

      {notice && <p className="error notice">{notice}</p>}

      <main key={tab} className={slide ? `slide-${slide}` : undefined}>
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
    <Sheet
      label="How Postdated works"
      onClose={onClose}
      footer={
        <button type="button" className="primary" onClick={onClose}>
          Got it
        </button>
      }
    >
      <h2>Send a file that opens later</h2>
      <p className="sheet-lead">Pick a file and a date. Until then, nobody can open it. Not the person you send it to, and not us.</p>
      <Steps />
      <h2>How secure is it?</h2>
      <Security />
    </Sheet>
  );
}
