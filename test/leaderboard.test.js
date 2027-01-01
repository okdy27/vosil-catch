import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { leaderboard } from "../src/leaderboard.js";

test("total pemain dan dua jenis peringkat", async () => {
  const db = new DatabaseSync(":memory:");
  for (const f of ["0001_init.sql", "0002_payouts.sql", "0003_players.sql", "0004_nickname.sql"]) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const add = db.prepare("INSERT INTO runs (id, address, started_at, finished_at, coins, awarded) VALUES (?, ?, 0, 1, ?, ?)");
  add.run("1", "a", 90, 90); add.run("2", "b", 50, 50); add.run("3", "b", 60, 60);
  db.exec("INSERT INTO players (address, username, joined_at) VALUES ('a', 'alice', 0)");
  const DB = {
    prepare(sql) {
      let args = [];
      const api = {
        bind: (...a) => ((args = a), api),
        first: async () => db.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: db.prepare(sql).all(...args) }),
      };
      return api;
    },
  };
  const best = await leaderboard({ DB }, "best", "b");
  assert.equal(best.players, 2);
  assert.equal(best.games, 3);
  assert.deepEqual(best.top.map((r) => r.score), [90, 60]);
  assert.equal(best.top[0].name, "alice");
  assert.equal(best.mine.rank, 2);
  const total = await leaderboard({ DB }, "total", null);
  assert.deepEqual(total.top.map((r) => r.score), [110, 90]);
  assert.match(total.top[0].name, /^Player-[0-9a-f]{6}$/);
});
