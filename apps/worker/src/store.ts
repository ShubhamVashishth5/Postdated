export interface LockRow {
  id: string;
  wrappedKey: string;
  round: number;
  unlockAt: number;
  expiresAt: number;
  deleteHash: string;
  createdAt: number;
}

export interface LockStore {
  insert(row: LockRow): Promise<void>;
  get(id: string): Promise<LockRow | null>;
  /** True if a row was deleted. */
  delete(id: string): Promise<boolean>;
  /** Deletes every row with expiresAt <= now; returns how many. */
  deleteExpired(now: number): Promise<number>;
}

interface DbRow {
  id: string;
  wrapped_key: string;
  round: number;
  unlock_at: number;
  expires_at: number;
  delete_hash: string;
  created_at: number;
}

export class D1LockStore implements LockStore {
  constructor(private readonly db: D1Database) {}

  async insert(row: LockRow): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO locks (id, wrapped_key, round, unlock_at, expires_at, delete_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      )
      .bind(row.id, row.wrappedKey, row.round, row.unlockAt, row.expiresAt, row.deleteHash, row.createdAt)
      .run();
  }

  async get(id: string): Promise<LockRow | null> {
    const r = await this.db.prepare("SELECT * FROM locks WHERE id = ?1").bind(id).first<DbRow>();
    return r
      ? {
          id: r.id,
          wrappedKey: r.wrapped_key,
          round: r.round,
          unlockAt: r.unlock_at,
          expiresAt: r.expires_at,
          deleteHash: r.delete_hash,
          createdAt: r.created_at,
        }
      : null;
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.db.prepare("DELETE FROM locks WHERE id = ?1").bind(id).run();
    return result.meta.changes > 0;
  }

  async deleteExpired(now: number): Promise<number> {
    const result = await this.db.prepare("DELETE FROM locks WHERE expires_at <= ?1").bind(now).run();
    return result.meta.changes;
  }
}

/** In-memory store for tests and local experiments. */
export class MemoryLockStore implements LockStore {
  readonly rows = new Map<string, LockRow>();

  async insert(row: LockRow): Promise<void> {
    if (this.rows.has(row.id)) throw new Error("duplicate id");
    this.rows.set(row.id, { ...row });
  }

  async get(id: string): Promise<LockRow | null> {
    const row = this.rows.get(id);
    return row ? { ...row } : null;
  }

  async delete(id: string): Promise<boolean> {
    return this.rows.delete(id);
  }

  async deleteExpired(now: number): Promise<number> {
    let n = 0;
    for (const [id, row] of this.rows) {
      if (row.expiresAt <= now) {
        this.rows.delete(id);
        n++;
      }
    }
    return n;
  }
}
