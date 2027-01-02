// Pengiriman hadiah VOS dari "hot wallet" (pilihan A).
import { createPublicClient, encodeFunctionData, erc20Abi, formatUnits, http, keccak256, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { worldchain } from "viem/chains";
import { getIsUserVerified } from "@worldcoin/minikit-js/address-book";
import { COINS_PER_VOS_POINT } from "./shared/rules.js";

const now = () => Math.floor(Date.now() / 1000);

export const rewardsEnabled = (env) => env.REWARDS_ENABLED === "true" && Boolean(env.PAYOUT_PRIVATE_KEY);

// Koin yang sudah didapat dikurangi yang sedang atau sudah dikirim.
export async function availableCoins(env, address) {
  const row = await env.DB.prepare(
    `SELECT (SELECT COALESCE(SUM(awarded), 0) FROM runs WHERE address = ?1)
          - (SELECT COALESCE(SUM(coins), 0) FROM payouts WHERE address = ?1 AND status != 'failed') AS coins`,
  ).bind(address).first();
  return row.coins;
}

export const isHuman = (env, address) => getIsUserVerified(address, env.RPC_URL || undefined);

// Satu pernyataan SQL: saldo, anggaran harian, dan anggaran total tidak bisa ditembus bersamaan.
export async function queuePayout(env, address) {
  const time = now();
  const dayStart = time - (time % 86400);
  return env.DB.prepare(
    `WITH bal AS (
       SELECT ((SELECT COALESCE(SUM(awarded), 0) FROM runs WHERE address = ?1)
             - (SELECT COALESCE(SUM(coins), 0) FROM payouts WHERE address = ?1 AND status != 'failed'))
             AS coins
     )
     INSERT INTO payouts (address, coins, created_at)
     SELECT ?1, coins, ?2 FROM (SELECT CAST(coins / ?5 AS INTEGER) * CAST(?5 AS INTEGER) AS coins FROM bal)
     WHERE coins >= ?5
       AND coins + (SELECT COALESCE(SUM(coins), 0) FROM payouts WHERE status != 'failed' AND created_at >= ?3) <= ?4 * ?5
       AND coins + (SELECT COALESCE(SUM(coins), 0) FROM payouts WHERE status != 'failed') <= ?6 * ?5
     RETURNING id, coins`,
  ).bind(address, time, dayStart, Number(env.DAILY_BUDGET_VOS), COINS_PER_VOS_POINT, Number(env.TOTAL_BUDGET_VOS)).first();
}

// Saldo VOS milik pemain, dibaca langsung dari kontrak token (hanya baca, tanpa private key).
export async function vosBalance(env, address) {
  const client = createPublicClient({ chain: worldchain, transport: http(env.RPC_URL || undefined) });
  const token = { address: env.TOKEN_ADDRESS, abi: erc20Abi };
  const [raw, decimals] = await Promise.all([
    client.readContract({ ...token, functionName: "balanceOf", args: [address] }),
    client.readContract({ ...token, functionName: "decimals" }),
  ]);
  return formatUnits(raw, decimals);
}

// MetaMask mengekspor private key tanpa "0x", jadi ditambahkan di sini.
export const payoutAccount = (env) => privateKeyToAccount(`0x${env.PAYOUT_PRIVATE_KEY.trim().replace(/^0x/i, "")}`);

export function worldChain(env) {
  const client = createPublicClient({ chain: worldchain, transport: http(env.RPC_URL || undefined) });
  const account = payoutAccount(env);
  let decimals;
  return {
    async sign(to, coins, nonce) {
      decimals ??= await client.readContract({ address: env.TOKEN_ADDRESS, abi: erc20Abi, functionName: "decimals" });
      const amount = parseUnits(String(coins / COINS_PER_VOS_POINT), decimals);
      const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
      // Gagal di sini jika saldo VOS atau ETH di hot wallet tidak cukup.
      const gas = await client.estimateGas({ account, to: env.TOKEN_ADDRESS, data });
      const fees = await client.estimateFeesPerGas();
      const raw = await account.signTransaction({
        type: "eip1559", chainId: worldchain.id, to: env.TOKEN_ADDRESS, data, nonce,
        gas: (gas * 12n) / 10n,
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
      return { raw, hash: keccak256(raw) };
    },
    nextNonce: () => client.getTransactionCount({ address: account.address, blockTag: "pending" }),
    broadcast: (raw) => client.sendRawTransaction({ serializedTransaction: raw }),
    async receiptStatus(hash) {
      try {
        return (await client.getTransactionReceipt({ hash })).status; // "success" | "reverted"
      } catch (err) {
        if (err.name === "TransactionReceiptNotFoundError") return null;
        throw err;
      }
    },
  };
}

// Dipanggil tiap menit. Transaksi yang sudah ditandatangani tidak pernah ditandatangani ulang,
// hanya disiarkan ulang, sehingga satu klaim tidak bisa terbayar dua kali.
export async function processPayouts(env, chain) {
  const time = now();
  const lock = await env.DB.prepare(
    `INSERT INTO locks (name, until) VALUES ('payout', ?1)
     ON CONFLICT(name) DO UPDATE SET until = ?1 WHERE locks.until <= ?2 RETURNING name`,
  ).bind(time + 55, time).first();
  if (!lock) return;

  try {
    const setStatus = (id, status) => env.DB.prepare("UPDATE payouts SET status = ?, error = NULL WHERE id = ?").bind(status, id).run();
    const signed = (await env.DB.prepare("SELECT * FROM payouts WHERE status = 'signed' ORDER BY id").all()).results;
    let waiting = false;
    for (const p of signed) {
      const receipt = await chain.receiptStatus(p.tx_hash);
      if (receipt === "success") await setStatus(p.id, "paid");
      else if (receipt === "reverted") await setStatus(p.id, "failed");
      else {
        waiting = true;
        try { await chain.broadcast(p.raw_tx); } catch (err) { console.warn("rebroadcast", p.id, err.shortMessage ?? err.message); }
      }
    }
    if (waiting) return;

    const queued = (await env.DB.prepare("SELECT * FROM payouts WHERE status = 'queued' ORDER BY error IS NOT NULL, id LIMIT 10").all()).results;
    if (!queued.length) return;
    let nonce = await chain.nextNonce();
    const note = (id, err) => env.DB.prepare("UPDATE payouts SET error = ? WHERE id = ?")
      .bind(String(err.shortMessage ?? err.message).slice(0, 160), id).run();
    for (const p of queued) {
      let signed_;
      try {
        signed_ = await chain.sign(p.address, p.coins, nonce);
      } catch (err) {
        await note(p.id, err); // misalnya saldo dompet kurang untuk klaim besar: lanjut ke klaim berikutnya
        continue;
      }
      nonce++;
      // Simpan dulu, baru siarkan.
      await env.DB.prepare("UPDATE payouts SET status = 'signed', error = NULL, raw_tx = ?, tx_hash = ? WHERE id = ?")
        .bind(signed_.raw, signed_.hash, p.id).run();
      try {
        await chain.broadcast(signed_.raw);
      } catch (err) {
        await note(p.id, err);
        throw err; // dikirim ulang pada jadwal berikutnya
      }
    }
  } finally {
    await env.DB.prepare("UPDATE locks SET until = 0 WHERE name = 'payout'").run();
  }
}
