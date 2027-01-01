ALTER TABLE runs ADD COLUMN paid INTEGER NOT NULL DEFAULT 0;
CREATE TABLE purchases (
  tx_hash TEXT PRIMARY KEY,   -- satu transaksi hanya bisa dipakai sekali
  address TEXT NOT NULL,
  plays INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX purchases_address ON purchases (address);
