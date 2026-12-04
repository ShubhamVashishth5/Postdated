-- One row per keys-on-server file. Times are unix milliseconds.
CREATE TABLE locks (
  id           TEXT PRIMARY KEY,   -- 128-bit random, base64url
  wrapped_key  TEXT NOT NULL,      -- tlock ciphertext of the file key
  round        INTEGER NOT NULL,   -- drand quicknet round
  unlock_at    INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  delete_hash  TEXT NOT NULL,      -- hex SHA-256 of the sender's delete token
  created_at   INTEGER NOT NULL
);

CREATE INDEX locks_expires_at ON locks (expires_at);
