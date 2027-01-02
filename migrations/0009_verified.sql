-- Status verifikasi Orb disimpan agar tidak dibaca dari blockchain setiap permainan.
ALTER TABLE players ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN verified_at INTEGER NOT NULL DEFAULT 0;
