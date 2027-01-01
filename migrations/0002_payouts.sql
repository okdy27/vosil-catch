CREATE TABLE payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL,
  coins INTEGER NOT NULL,           -- 100 coin = 1 VOS
  status TEXT NOT NULL DEFAULT 'queued', -- queued | signed | paid | failed
  tx_hash TEXT,
  raw_tx TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX payouts_address ON payouts (address, status);
CREATE INDEX payouts_status ON payouts (status, id);
CREATE TABLE locks (name TEXT PRIMARY KEY, until INTEGER NOT NULL);
