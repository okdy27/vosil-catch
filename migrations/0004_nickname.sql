ALTER TABLE players ADD COLUMN nickname TEXT;
CREATE UNIQUE INDEX players_nickname ON players (nickname COLLATE NOCASE);
