import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { availableCoins, queuePayout, processPayouts } from "../src/rewards.js";

// Tiruan D1 di atas SQLite bawaan Node.
function setup(daily = 10, total = 1000) {
  const db = new DatabaseSync(":memory:");
  for (const f of ["0001_init.sql", "0002_payouts.sql"]) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const DB = {
    prepare(sql) {
      let args = [];
      const st = db.prepare(sql);
      const api = {
        bind: (...a) => ((args = a), api),
        first: async () => st.get(...args) ?? null,
        all: async () => ({ results: st.all(...args) }),
        run: async () => st.run(...args),
      };
      return api;
    },
  };
  const give = (who, coins) =>
    db.prepare("INSERT INTO runs (id, address, started_at, finished_at, awarded) VALUES (?, ?, 0, 0, ?)")
      .run(crypto.randomUUID(), who, coins);
  return { env: { DB, DAILY_BUDGET_VOS: String(daily), TOTAL_BUDGET_VOS: String(total) }, db, give };
}

test("klaim hanya kelipatan 1000 coin dan tidak bisa dua kali", async () => {
  const { env, give } = setup();
  give("a", 2500);
  assert.equal((await queuePayout(env, "a")).coins, 2000);
  assert.equal(await queuePayout(env, "a"), null);
  assert.equal(await availableCoins(env, "a"), 500);
});

test("anggaran harian dan total dipatuhi", async () => {
  for (const [daily, total] of [[5, 1000], [1000, 5]]) {
    const { env, give } = setup(daily, total);
    give("a", 4000); give("b", 2000);
    assert.ok(await queuePayout(env, "a"));
    assert.equal(await queuePayout(env, "b"), null);
  }
});

test("transaksi tertunda disiarkan ulang, tidak ditandatangani ulang", async () => {
  const { env, db, give } = setup();
  give("a", 1000);
  await queuePayout(env, "a");
  let signs = 0, sends = 0, receipt = null;
  const chain = {
    nextNonce: async () => 0,
    sign: async () => (signs++, { raw: "0x01", hash: "0x02" }),
    broadcast: async () => { sends++; },
    receiptStatus: async () => receipt,
  };
  await processPayouts(env, chain);
  await processPayouts(env, chain);
  assert.deepEqual([signs, sends], [1, 2]);
  receipt = "success";
  await processPayouts(env, chain);
  assert.equal(db.prepare("SELECT status FROM payouts").get().status, "paid");
});

test("transaksi yang ditolak mengembalikan saldo", async () => {
  const { env, give } = setup();
  give("a", 1000);
  await queuePayout(env, "a");
  const chain = { nextNonce: async () => 0, sign: async () => ({ raw: "0x01", hash: "0x02" }), broadcast: async () => {}, receiptStatus: async () => "reverted" };
  await processPayouts(env, chain);
  await processPayouts(env, chain);
  assert.equal(await availableCoins(env, "a"), 1000);
});
