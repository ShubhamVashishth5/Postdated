// Keys-on-server locks made in this browser, so the sender can cancel them later.

export interface MyLock {
  lockId: string;
  api: string;
  deleteToken: string;
  fileName: string;
  unlockAt: string;
  expiresAt: string;
}

const KEY = "postdated.myLocks.v1";

export function loadMyLocks(now = Date.now()): MyLock[] {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "[]") as MyLock[];
    return all.filter((l) => Date.parse(l.expiresAt) > now);
  } catch {
    return [];
  }
}

export function addMyLock(lock: MyLock): void {
  write([lock, ...loadMyLocks()]);
}

export function removeMyLock(lockId: string): void {
  write(loadMyLocks().filter((l) => l.lockId !== lockId));
}

function write(locks: MyLock[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(locks));
  } catch {
    // storage full or disabled: the delete token is still shown once on screen
  }
}
