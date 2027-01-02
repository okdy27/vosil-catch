// Pemantauan klaim untuk pengelola. Hanya baca.
import { createPublicClient, erc20Abi, formatEther, formatUnits, http } from "viem";
import { worldchain } from "viem/chains";
import { payoutAccount, rewardsEnabled } from "./rewards.js";
import { COINS_PER_VOS_POINT } from "./shared/rules.js";

const digest = async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

export async function isAdmin(req, env) {
  // Token pendek atau kosong berarti halaman admin belum diaktifkan.
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.trim().length < 16) return false;
  const given = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const [a, b] = await Promise.all([digest(given), digest(env.ADMIN_TOKEN.trim())]);
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

async function hotWallet(env) {
  if (!env.PAYOUT_PRIVATE_KEY) return null;
  let address;
  try {
    address = payoutAccount(env).address;
  } catch {
    return { error: "Private key tidak valid. Pasang ulang PAYOUT_PRIVATE_KEY." };
  }
  try {
    const client = createPublicClient({ chain: worldchain, transport: http(env.RPC_URL || undefined) });
    const token = { address: env.TOKEN_ADDRESS, abi: erc20Abi };
    const [vos, decimals, eth] = await Promise.all([
      client.readContract({ ...token, functionName: "balanceOf", args: [address] }),
      client.readContract({ ...token, functionName: "decimals" }),
      client.getBalance({ address }),
    ]);
    return { address, vos: formatUnits(vos, decimals), eth: formatEther(eth) };
  } catch {
    return { address, error: "Saldo belum bisa dibaca dari blockchain." };
  }
}

export async function claimReport(env, wallet = hotWallet) {
  const time = Math.floor(Date.now() / 1000);
  const dayStart = time - (time % 86400);
  const vos = (coins) => (coins || 0) / COINS_PER_VOS_POINT;
  const [totals, today, claims] = await Promise.all([
    env.DB.prepare("SELECT status, COUNT(*) AS count, SUM(coins) AS coins FROM payouts GROUP BY status").all(),
    env.DB.prepare("SELECT SUM(coins) AS coins FROM payouts WHERE status != 'failed' AND created_at >= ?").bind(dayStart).first(),
    env.DB.prepare(
      `SELECT p.id, p.address, pl.nickname, pl.username, p.coins, p.status, p.tx_hash, p.error, p.created_at
       FROM payouts p LEFT JOIN players pl ON pl.address = p.address ORDER BY p.id DESC LIMIT 100`,
    ).all(),
  ]);
  return {
    enabled: rewardsEnabled(env),
    wallet: await wallet(env),
    today: { vos: vos(today.coins), budget: Number(env.DAILY_BUDGET_VOS) },
    totalBudget: Number(env.TOTAL_BUDGET_VOS),
    totals: totals.results.map((r) => ({ status: r.status, count: r.count, vos: vos(r.coins) })),
    claims: claims.results.map(({ coins, ...c }) => ({ ...c, vos: vos(coins) })),
  };
}
