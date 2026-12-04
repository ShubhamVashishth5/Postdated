// What Postdated does and how safe it is. Used on the web page and in the app's "?" sheet.

const drand = (
  <a href="https://drand.love" target="_blank" rel="noreferrer">
    drand
  </a>
);

export function Steps() {
  return (
    <ol className="steps">
      <li>
        <span className="step-number">1</span>
        <h3>Lock</h3>
        <p>Choose a file and the date it should open. It gets encrypted right here, on your device.</p>
      </li>
      <li>
        <span className="step-number">2</span>
        <h3>Send</h3>
        <p>You get a .postdated file. Send it however you like: email, WhatsApp, a USB stick.</p>
      </li>
      <li>
        <span className="step-number">3</span>
        <h3>Open</h3>
        <p>Until the date it's unreadable, to everyone. After that, it opens in Postdated on any device.</p>
      </li>
    </ol>
  );
}

export function Security() {
  return (
    <div className="security">
      <div>
        <h3>Protected</h3>
        <ul>
          <li>
            <strong>Your file never leaves your device unencrypted.</strong> It's locked with AES-256 before you send it,
            and it never passes through our server.
          </li>
          <li>
            <strong>Nobody can open it early, including us.</strong> The key that unlocks it doesn't exist yet. {drand}, a
            public clock run by independent organisations including Cloudflare and several universities, publishes it at
            the time you picked. Making it early would take many of them working together.
          </li>
          <li>
            <strong>The name and contents are hidden.</strong> Anyone holding the file can only see its size and when it
            opens.
          </li>
          <li>
            <strong>Tampering is caught.</strong> If even one byte of the file is changed, it refuses to open.
          </li>
        </ul>
      </div>
      <div>
        <h3>Not protected</h3>
        <ul>
          <li>
            <strong>The file is the key.</strong> Anyone who has it can open it once the date passes, so send it the way
            you'd send a password.
          </li>
          <li>
            <strong>Expiry is a promise, not maths.</strong> If you set one, our server keeps the key and deletes it at
            that time. You're trusting us to do that.
          </li>
          <li>
            <strong>Opened is opened.</strong> Whoever opens it in time can keep a copy.
          </li>
          <li>
            <strong>With an expiry, our server sees a little.</strong> When the file opens and expires, and the IP address
            asking for the key. Never the file.
          </li>
          <li>
            <strong>It depends on drand being up.</strong> If drand ever paused, files would wait until it came back.
          </li>
        </ul>
      </div>
    </div>
  );
}
