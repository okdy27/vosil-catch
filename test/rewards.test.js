import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { claimReport, isAdmin } from "../src/admin.js";
import { availableCoins, payoutAccount, queuePayout, processPayouts } from "../src/rewards.js";

// Tiruan D1 di atas SQLite bawaan Node.
function setup(daily = 10, total = 1000) {
  const db = new DatabaseSync(":memory:");
  for (const f of ["0001_init.sql", "0002_payouts.sql", "0003_players.sql", "0004_nickname.sql", "0008_payout_error.sql"]) db.exec(readFileSync(`migrations/${f}`, "utf8"));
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

test("halaman admin hanya terbuka dengan token yang benar", async () => {
  const req = (token) => new Request("https://x/api/admin/claims", { headers: { Authorization: `Bearer ${token}` } });
  const env = { ADMIN_TOKEN: "a".repeat(32) };
  assert.equal(await isAdmin(req("a".repeat(32)), env), true);
  assert.equal(await isAdmin(req("b".repeat(32)), env), false);
  assert.equal(await isAdmin(req(""), {}), false);
  assert.equal(await isAdmin(req("pendek"), { ADMIN_TOKEN: "pendek" }), false);
});

test("alasan gagal kirim tercatat dan tampil di laporan", async () => {
  const { env, give } = setup();
  give("a", 1424);
  await queuePayout(env, "a");
  const chain = { nextNonce: async () => 0, sign: async () => { throw new Error("insufficient funds"); } };
  await processPayouts(env, chain);
  const report = await claimReport(env, async () => null);
  assert.deepEqual([report.claims[0].vos, report.claims[0].status, report.claims[0].error], [1, "queued", "insufficient funds"]);
  assert.equal(await availableCoins(env, "a"), 424);
});

test("private key MetaMask tanpa 0x tetap diterima", () => {
  const key = "1".repeat(64);
  assert.equal(payoutAccount({ PAYOUT_PRIVATE_KEY: key }).address, payoutAccount({ PAYOUT_PRIVATE_KEY: `0x${key}` }).address);
});

test("klaim yang terlalu besar tidak menahan klaim berikutnya", async () => {
  const { env, db, give } = setup(1000);
  give("besar", 900000); give("kecil", 1000);
  await queuePayout(env, "besar"); await queuePayout(env, "kecil");
  const nonces = [];
  await processPayouts(env, {
    nextNonce: async () => 7,
    sign: async (to, coins, nonce) => {
      if (to === "besar") throw new Error("transfer amount exceeds balance");
      nonces.push(nonce);
      return { raw: "0x1", hash: "0x2" };
    },
    broadcast: async () => {},
    receiptStatus: async () => null,
  });
  assert.deepEqual(db.prepare("SELECT status FROM payouts ORDER BY id").all().map((r) => r.status), ["queued", "signed"]);
  assert.deepEqual(nonces, [7]);
});
