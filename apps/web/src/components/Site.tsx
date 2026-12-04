import type { ReactNode } from "react";
import { Security, Steps } from "./Explainer";

const REPO = "https://github.com/ShubhamVashishth5/Postdated";

/** The web page around the app: what Postdated is, how it works, how safe it is. */
export function Site({ app }: { app: ReactNode }) {
  return (
    <div className="site">
      <header className="site-header">
        <span className="wordmark">Postdated</span>
        <nav>
          <a href="#how">How it works</a>
          <a href="#security">Security</a>
          <a href="#questions">Questions</a>
          <a href={REPO} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </nav>
      </header>

      <section className="hero">
        <div className="hero-text">
          <h1>Send a file that opens later.</h1>
          <p className="lead">
            Pick a file and a date. Until then, nobody can open it. Not the person you send it to, and not us.
          </p>
          <p className="aside">No account needed. Your file stays on your device.</p>
        </div>
        <div className="hero-app">{app}</div>
      </section>

      <section id="how" className="section">
        <h2>How it works</h2>
        <Steps />
        <p className="good-for">Good for birthday letters, exam papers, announcements, or a note to your future self.</p>
      </section>

      <section id="security" className="section">
        <h2>How secure is it?</h2>
        <p className="section-lead">
          Opening early is blocked by cryptography, not by a rule on our server. Here's exactly what that covers, and what
          it doesn't.
        </p>
        <Security />
        <p className="section-foot">
          Don't take our word for it: the code is{" "}
          <a href={REPO} target="_blank" rel="noreferrer">
            open source
          </a>
          .
        </p>
      </section>

      <section id="questions" className="section">
        <h2>Questions</h2>
        <dl className="questions">
          <div>
            <dt>Why two dates?</dt>
            <dd>
              The first is when it opens. The second is optional: after it, the file can't be opened at all. Leave it at
              Never and no server is involved.
            </dd>
          </div>
          <div>
            <dt>Do I need an account?</dt>
            <dd>No. There's nothing to sign up for, on either side.</dd>
          </div>
          <div>
            <dt>What if Postdated goes away?</dt>
            <dd>
              Files without an expiry don't need us and will still open. Files with an expiry need our server, so those
              would stop working.
            </dd>
          </div>
          <div>
            <dt>How exact is the time?</dt>
            <dd>To within 3 seconds. drand publishes a new key every 3 seconds, and your file uses the first one after the time you picked.</dd>
          </div>
        </dl>
      </section>

      <footer className="site-footer">
        <span>Postdated</span>
        <a href={REPO} target="_blank" rel="noreferrer">
          Source code
        </a>
      </footer>
    </div>
  );
}
