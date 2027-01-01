import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { leaderboard } from "../src/leaderboard.js";

test("peringkat memakai coin yang belum ditukar", async () => {
  const db = new DatabaseSync(":memory:");
  for (const f of ["0001_init.sql", "0002_payouts.sql", "0003_players.sql", "0004_nickname.sql"]) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const add = db.prepare("INSERT INTO runs (id, address, started_at, finished_at, coins, awarded) VALUES (?, ?, 0, 1, ?, ?)");
  add.run("1", "a", 1500, 1500); add.run("2", "b", 400, 400); add.run("3", "b", 300, 300);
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
  let data = await leaderboard({ DB }, "b");
  assert.equal(data.players, 2);
  assert.equal(data.games, 3);
  assert.deepEqual(data.top.map((r) => r.score), [1500, 700]);
  assert.equal(data.top[0].name, "alice");
  assert.equal(data.mine.rank, 2);
  // Setelah alice menukar 1000 coin, peringkatnya turun.
  db.exec("INSERT INTO payouts (address, coins, created_at) VALUES ('a', 1000, 0)");
  data = await leaderboard({ DB }, null);
  assert.deepEqual(data.top.map((r) => r.score), [700, 500]);
  assert.match(data.top[0].name, /^Player-[0-9a-f]{6}$/);
});
