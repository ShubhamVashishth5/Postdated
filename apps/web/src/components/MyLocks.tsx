import { deleteLock, isPostdatedError } from "@postdated/core";
import { useState } from "react";
import { describeError } from "../lib/errors";
import { formatWhen } from "../lib/format";
import { removeMyLock, type MyLock } from "../lib/myLocks";

/** Files with an expiry sent from here, so they can be cancelled. */
export function MyLocks({ locks, onChange }: { locks: MyLock[]; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (locks.length === 0) return null;

  async function cancel(lock: MyLock) {
    if (!confirm(`Cancel ${lock.fileName}? Nobody will be able to open it.`)) return;
    setBusy(lock.lockId);
    setError(null);
    try {
      await deleteLock(lock.api, lock.lockId, lock.deleteToken);
      removeMyLock(lock.lockId);
    } catch (e) {
      if (isPostdatedError(e, "not-found")) removeMyLock(lock.lockId);
      else setError(describeError(e));
    } finally {
      setBusy(null);
      onChange();
    }
  }

  return (
    <section className="sent">
      <h3>Sent</h3>
      <ul>
        {locks.map((lock) => (
          <li key={lock.lockId}>
            <div>
              <span className="file-name">{lock.fileName}</span>
              <span className="meta">Opens {formatWhen(Date.parse(lock.unlockAt))}</span>
            </div>
            <button type="button" className="text-button" disabled={busy === lock.lockId} onClick={() => cancel(lock)}>
              {busy === lock.lockId ? "Cancelling…" : "Cancel"}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
