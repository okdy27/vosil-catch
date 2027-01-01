// Jatah gratis harian dan tiket berbayar (dibayar VOS ke dompet hadiah).
import { createPublicClient, encodeFunctionData, erc20Abi, http, isAddress, parseEventLogs, parseUnits } from "viem";
import { worldchain } from "viem/chains";

const now = () => Math.floor(Date.now() / 1000);
const dayStart = () => now() - (now() % 86400); // ganti hari pukul 00.00 UTC (07.00 WIB)
const client = (env) => createPublicClient({ chain: worldchain, transport: http(env.RPC_URL || undefined) });

export const ticketsEnabled = (env) => env.TICKETS_ENABLED === "true" && isAddress(env.TICKET_WALLET ?? "");

export async function quota(env, address) {
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM runs WHERE address = ?1 AND paid = 0 AND started_at >= ?2) AS used,
            (SELECT COALESCE(SUM(plays), 0) FROM purchases WHERE address = ?1)
          - (SELECT COUNT(*) FROM runs WHERE address = ?1 AND paid = 1) AS tickets`,
  ).bind(address, dayStart()).first();
  return { freeLeft: Math.max(0, Number(env.FREE_PLAYS) - row.used), tickets: row.tickets };
}

// Mencatat permainan baru. Jatah gratis dipakai dulu, lalu tiket. Satu SQL agar tidak bisa ditembus.
export async function startRun(env, runId, address) {
  const limit = ticketsEnabled(env) ? Number(env.FREE_PLAYS) : Number.MAX_SAFE_INTEGER;
  return env.DB.prepare(
    `INSERT INTO runs (id, address, started_at, paid)
     SELECT ?1, ?2, ?3, CASE WHEN used < ?5 THEN 0 ELSE 1 END FROM (
       SELECT (SELECT COUNT(*) FROM runs WHERE address = ?2 AND paid = 0 AND started_at >= ?4) AS used,
              (SELECT COALESCE(SUM(plays), 0) FROM purchases WHERE address = ?2)
            - (SELECT COUNT(*) FROM runs WHERE address = ?2 AND paid = 1) AS tickets
     )
     WHERE used < ?5 OR tickets > 0
     RETURNING paid`,
  ).bind(runId, address, now(), dayStart(), limit).first();
}

// Data transaksi yang harus ditandatangani pemain di World App.
export async function purchaseOrder(env) {
  const decimals = await client(env).readContract({ address: env.TOKEN_ADDRESS, abi: erc20Abi, functionName: "decimals" });
  const amount = parseUnits(env.TICKET_PRICE_VOS, decimals);
  return {
    token: env.TOKEN_ADDRESS,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [env.TICKET_WALLET, amount] }),
    amount: amount.toString(),
  };
}

export const chainLookup = (env) => ({
  async txHash(userOpHash) {
    const res = await fetch(`https://developer.world.org/api/v2/minikit/userop/${userOpHash}`);
    return res.ok ? (await res.json()).transaction_hash : null;
  },
  async receipt(hash) {
    try {
      return await client(env).getTransactionReceipt({ hash });
    } catch (err) {
      if (err.name === "TransactionReceiptNotFoundError") return null;
      throw err;
    }
  },
  order: () => purchaseOrder(env),
});

// Tiket hanya diberikan jika di blockchain benar ada kiriman VOS dari pemain ini ke dompet hadiah.
export async function confirmPurchase(env, address, userOpHash, chain) {
  const hash = await chain.txHash(userOpHash);
  const receipt = hash && (await chain.receipt(hash));
  if (!receipt) return { pending: true };

  const { amount } = await chain.order();
  const paid = receipt.status === "success" && parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
    .some((log) =>
      log.address.toLowerCase() === env.TOKEN_ADDRESS.toLowerCase() &&
      log.args.from.toLowerCase() === address &&
      log.args.to.toLowerCase() === env.TICKET_WALLET.toLowerCase() &&
      log.args.value === BigInt(amount));
  if (!paid) return { error: "payment_not_found" };

  await env.DB.prepare("INSERT OR IGNORE INTO purchases (tx_hash, address, plays, created_at) VALUES (?, ?, ?, ?)")
    .bind(hash.toLowerCase(), address, Number(env.TICKET_PLAYS), now()).run();
  return quota(env, address);
}
