CREATE TABLE nonces (nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, address TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  coins INTEGER,
  awarded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX runs_address ON runs (address, finished_at);
