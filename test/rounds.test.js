import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { saveRound } from "../src/rounds.js";

function setup() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const DB = { prepare(sql) {
    let args = [];
    const api = { bind: (...a) => ((args = a), api), first: async () => db.prepare(sql).get(...args) ?? null };
    return api;
  } };
  const start = (id) => db.prepare("INSERT INTO runs (id, address, started_at) VALUES (?, 'a', ?)")
    .run(id, Math.floor(Date.now() / 1000) - 600);
  const total = () => db.prepare("SELECT SUM(awarded) AS t FROM runs").get().t;
  return { env: { DB, DAILY_COIN_CAP: "500" }, start, total };
}
const send = (env, runId, round, coins, final = false, seconds = 60) =>
  saveRound(env, "a", { runId, round, coins, seconds, final });

test("coin masuk tiap ronde dan kiriman ulang tidak dihitung dua kali", async () => {
  const { env, start, total } = setup();
  start("r");
  assert.equal((await send(env, "r", 1, 40)).added, 40);
  assert.equal((await send(env, "r", 1, 40)).added, 0);
  assert.equal((await send(env, "r", 2, 10, true, 20)).added, 10);
  assert.equal(total(), 50);
  assert.equal((await send(env, "r", 3, 5)).error, "rejected"); // permainan sudah selesai
});

test("batas harian, urutan ronde, dan angka tidak wajar", async () => {
  const { env, start, total } = setup();
  start("r"); start("s");
  assert.equal((await send(env, "r", 2, 5)).error, "rejected");
  assert.equal((await send(env, "r", 1, 9999)).error, "rejected");
  assert.equal((await send(env, "r", 1, 5, false, 10)).error, "rejected");
  for (let round = 1; round <= 4; round++) await send(env, "r", round, 150);
  assert.equal(total(), 500);
  assert.equal((await send(env, "s", 1, 100)).added, 0);
});
