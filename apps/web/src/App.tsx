import { App as NativeApp } from "@capacitor/app";
import { looksLikePostdated } from "@postdated/core";
import { useEffect, useState } from "react";
import { LockView } from "./components/LockView";
import { OpenView } from "./components/OpenView";
import { clearOutgoing, isNative, watchIncomingFiles } from "./lib/native";

type Tab = "lock" | "open";

export function App() {
  const [tab, setTab] = useState<Tab>(() => (location.hash === "#open" ? "open" : "lock"));
  const [toOpen, setToOpen] = useState<File | null>(null);
  const [toLock, setToLock] = useState<File | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    history.replaceState(null, "", tab === "open" ? "#open" : location.pathname + location.search);
  }, [tab]);

  // Android: files opened with or shared to the app.
  useEffect(() => {
    void clearOutgoing();
    return watchIncomingFiles(
      async (file) => {
        setNotice(null);
        if (await looksLikePostdated(file)) {
          setToOpen(file);
          setTab("open");
        } else {
          setToLock(file);
          setTab("lock");
        }
      },
      () => setNotice("Couldn't read the file that was shared with Postdated."),
    );
  }, []);

  // Android back button: from "Open" go back to "Lock", otherwise leave the app.
  useEffect(() => {
    if (!isNative) return;
    const listener = NativeApp.addListener("backButton", () => {
      if (tab === "open") setTab("lock");
      else void NativeApp.exitApp();
    });
    return () => void listener.then((l) => l.remove());
  }, [tab]);

  return (
    <div className="page">
      <header className="masthead">
        <a className="wordmark" href="./">
          Postdated
        </a>
        <p className="tagline">Send a file that can't be opened before its date.</p>
      </header>

      <nav className="tabs" role="tablist" aria-label="Lock or open">
        <button type="button" role="tab" aria-selected={tab === "lock"} onClick={() => setTab("lock")}>
          Lock a file
        </button>
        <button type="button" role="tab" aria-selected={tab === "open"} onClick={() => setTab("open")}>
          Open a file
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

      <HowItWorks />

      <footer className="footer muted small">
        Files are encrypted on your device. The unlock time is enforced by{" "}
        <a href="https://drand.love" target="_blank" rel="noreferrer">
          drand
        </a>
        .
      </footer>
    </div>
  );
}

function HowItWorks() {
  return (
    <section className="how">
      <h3>What Postdated promises</h3>
      <dl>
        <dt>Nobody can open it early.</dt>
        <dd>
          Not the recipient, and not us. The file's key is locked to a moment in time using drand, a public clock run by
          independent organisations in the League of Entropy. The key that opens it doesn't exist until that moment.
        </dd>
        <dt>We never see your file.</dt>
        <dd>
          Encryption happens on your device. Your file never touches our server. At most, the server holds the time-locked
          key.
        </dd>
        <dt>Expiry is a promise from our server.</dt>
        <dd>
          If the key lives on our server, we hand it out only between the two times and delete it at expiry. That part
          relies on us. Anyone who opened the file in time may have kept a copy.
        </dd>
        <dt>Whoever has the file can open it.</dt>
        <dd>Once it unlocks, the file is all anyone needs. Send it the way you'd send a password.</dd>
      </dl>
    </section>
  );
}
