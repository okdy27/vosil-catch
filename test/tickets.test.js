import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { encodeAbiParameters, keccak256, toHex } from "viem";
import { startRun, quota, confirmPurchase } from "../src/tickets.js";

const player = "0x" + "11".repeat(20);
const wallet = "0x" + "22".repeat(20);
const token = "0x" + "33".repeat(20);
const topic = (a) => "0x" + "0".repeat(24) + a.slice(2);

function setup() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const DB = { prepare(sql) {
    let args = [];
    const api = { bind: (...a) => ((args = a), api), first: async () => db.prepare(sql).get(...args) ?? null,
      run: async () => db.prepare(sql).run(...args) };
    return api;
  } };
  db.prepare("INSERT INTO players (address, joined_at, verified, verified_at) VALUES (?, 0, 1, ?)").run(player, Math.floor(Date.now() / 1000));
  return { DB, TICKETS_ENABLED: "true", TICKET_WALLET: wallet, TOKEN_ADDRESS: token, FREE_PLAYS: "3", TICKET_PLAYS: "5" };
}

const chain = (to, value = 10n) => ({
  transfers: async () => [],
  recentTransfers: async () => [],
  txHash: async () => "0x" + "ab".repeat(32),
  order: async () => ({ amount: "10" }),
  receipt: async () => ({ status: "success", logs: [{
    address: token,
    topics: [keccak256(toHex("Transfer(address,address,uint256)")), topic(player), topic(to)],
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  }] }),
});

test("3 gratis, lalu tiket, satu pembayaran hanya sekali", async () => {
  const env = setup();
  for (let i = 0; i < 3; i++) assert.equal((await startRun(env, `f${i}`, player)).paid, 0);
  assert.equal(await startRun(env, "x", player), null);
  await confirmPurchase(env, player, { txHash: "0x1" }, chain(wallet));
  await confirmPurchase(env, player, { txHash: "0x1" }, chain(wallet));
  assert.deepEqual(await quota(env, player), { freeLeft: 0, tickets: 5, verified: true });
  for (let i = 0; i < 5; i++) assert.equal((await startRun(env, `p${i}`, player)).paid, 1);
  assert.equal(await startRun(env, "y", player), null);
});

test("pembayaran ke dompet lain atau jumlah salah ditolak", async () => {
  const env = setup();
  assert.equal((await confirmPurchase(env, player, { txHash: "0x1" }, chain(token))).error, "payment_not_found");
  assert.equal((await confirmPurchase(env, player, { txHash: "0x1" }, chain(wallet, 9n))).error, "payment_not_found");
});

test("tanpa FREE_PLAYS, permainan tidak dibatasi", async () => {
  const env = { ...setup(), TICKETS_ENABLED: "false", FREE_PLAYS: undefined };
  for (let i = 0; i < 6; i++) assert.ok(await startRun(env, `r${i}`, player));
});

test("pembayaran dipulihkan dari riwayat blockchain bila layanan World tidak menjawab", async () => {
  const env = setup();
  const log = { address: token, transactionHash: "0x" + "cd".repeat(32), args: { from: player, to: wallet, value: 10n } };
  const broken = { order: async () => ({ amount: "10" }), txHash: async () => null, receipt: async () => null, transfers: async () => [log], recentTransfers: async () => [] };
  const first = await confirmPurchase(env, player, { userOpHash: "0x1", deep: true }, broken);
  assert.deepEqual([first.confirmed, first.added, first.tickets], [true, 5, 5]);
  const again = await confirmPurchase(env, player, { deep: true }, broken);
  assert.equal(again.pending, true);
  assert.equal((await quota(env, player)).tickets, 5);
});

test("kiriman terbaru tetap ditemukan walau userOpHash tidak bisa dicek", async () => {
  const env = setup();
  const base = chain(wallet);
  const result = await confirmPurchase(env, player, { userOpHash: "0x1" },
    { ...base, txHash: async () => null, recentTransfers: async () => ["0x" + "ef".repeat(32)] });
  assert.deepEqual([result.confirmed, result.added], [true, 5]);
});

test("belum terverifikasi dapat 1 permainan, juga saat penjualan tiket mati", async () => {
  const env = setup();
  env.TICKETS_ENABLED = "false";
  await env.DB.prepare("UPDATE players SET verified = 0, verified_at = 0").run();
  const no = async () => false;
  assert.equal((await startRun(env, "a", player, no)).paid, 0);
  assert.equal(await startRun(env, "b", player, no), null);
  // Setelah verifikasi (dan masa simpan 10 menit lewat), jatah menjadi 3.
  await env.DB.prepare("UPDATE players SET verified_at = 0").run();
  assert.deepEqual(await quota(env, player, async () => true), { freeLeft: 2, tickets: 0, verified: true });
});
