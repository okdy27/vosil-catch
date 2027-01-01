CREATE TABLE players (address TEXT PRIMARY KEY, username TEXT, joined_at INTEGER NOT NULL);
INSERT OR IGNORE INTO players (address, joined_at) SELECT address, MIN(started_at) FROM runs GROUP BY address;
