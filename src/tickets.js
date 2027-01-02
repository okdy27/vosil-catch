// Jatah gratis harian dan tiket berbayar (dibayar VOS ke dompet hadiah).
import { createPublicClient, encodeFunctionData, erc20Abi, http, isAddress, parseAbiItem, parseEventLogs, parseUnits } from "viem";
import { worldchain } from "viem/chains";
import { isHuman } from "./rewards.js";

const now = () => Math.floor(Date.now() / 1000);
const dayStart = () => now() - (now() % 86400); // ganti hari pukul 00.00 UTC (07.00 WIB)
const client = (env) => createPublicClient({ chain: worldchain, transport: http(env.RPC_URL || undefined) });

export const ticketsEnabled = (env) => env.TICKETS_ENABLED === "true" && isAddress(env.TICKET_WALLET ?? "");

// Jatah gratis tetap berlaku walaupun penjualan tiket dimatikan.
export const limitEnabled = (env) => Boolean(env.FREE_PLAYS);

const VERIFIED_CACHE = 86400; // terverifikasi: cek ulang sehari sekali
const UNVERIFIED_CACHE = 600; // belum: cek ulang tiap 10 menit, agar cepat terbaca setelah verifikasi

export async function freePlays(env, address, check = isHuman) {
  const player = await env.DB.prepare("SELECT verified, verified_at FROM players WHERE address = ?").bind(address).first();
  let verified = Boolean(player?.verified);
  if (!player || now() - player.verified_at > (verified ? VERIFIED_CACHE : UNVERIFIED_CACHE)) {
    try {
      verified = Boolean(await check(env, address));
      await env.DB.prepare("UPDATE players SET verified = ?, verified_at = ? WHERE address = ?")
        .bind(verified ? 1 : 0, now(), address).run();
    } catch (err) {
      console.warn("cek verifikasi", err.shortMessage ?? err.message); // pakai status terakhir
    }
  }
  return { verified, free: Number(verified ? env.FREE_PLAYS : env.FREE_PLAYS_UNVERIFIED || 1) };
}

export async function quota(env, address, check) {
  const { verified, free } = await freePlays(env, address, check);
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM runs WHERE address = ?1 AND paid = 0 AND started_at >= ?2) AS used,
            (SELECT COALESCE(SUM(plays), 0) FROM purchases WHERE address = ?1)
          - (SELECT COUNT(*) FROM runs WHERE address = ?1 AND paid = 1) AS tickets`,
  ).bind(address, dayStart()).first();
  return { freeLeft: Math.max(0, free - row.used), tickets: row.tickets, verified };
}

// Mencatat permainan baru. Jatah gratis dipakai dulu, lalu tiket. Satu SQL agar tidak bisa ditembus.
export async function startRun(env, runId, address, check) {
  const limit = limitEnabled(env) ? (await freePlays(env, address, check)).free : Number.MAX_SAFE_INTEGER;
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
  cachedDecimals ??= await client(env).readContract({ address: env.TOKEN_ADDRESS, abi: erc20Abi, functionName: "decimals" });
  const decimals = cachedDecimals;
  const amount = parseUnits(env.TICKET_PRICE_VOS, decimals);
  return {
    token: env.TOKEN_ADDRESS,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [env.TICKET_WALLET, amount] }),
    amount: amount.toString(),
  };
}

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const LOOKBACK = 43200n; // sekitar 24 jam (blok 2 detik)
const RECENT = 150n; // sekitar 5 menit, cukup kecil untuk diterima RPC publik
const USER_OP = parseAbiItem(
  "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)",
);
const EXPLORER = "https://worldchain-mainnet.explorer.alchemy.com/api/v2";

// Ambil jawaban pertama yang berhasil dari beberapa sumber.
const firstOf = (tasks) => Promise.any(tasks.map(async (task) => {
  const value = await task;
  if (!value || value.length === 0) throw new Error("kosong");
  return value;
})).catch(() => null);

let cachedDecimals; // decimals token tidak berubah, cukup dibaca sekali

export const chainLookup = (env) => ({
  // Hash transaksi dari userOpHash: tanya World dan blockchain sekaligus, pakai yang lebih cepat.
  txHash(userOpHash) {
    const world = fetch(`https://developer.world.org/api/v2/minikit/userop/${userOpHash}`, { signal: AbortSignal.timeout(4000) })
      .then(async (res) => (res.ok ? (await res.json()).transaction_hash : null));
    const onchain = (async () => {
      const rpc = client(env);
      const latest = await rpc.getBlockNumber();
      const logs = await rpc.getLogs({ event: USER_OP, args: { userOpHash }, fromBlock: latest - RECENT, toBlock: latest });
      return logs[0]?.transactionHash;
    })();
    return firstOf([world, onchain]);
  },
  // Kiriman VOS yang baru saja terjadi (penjelajah blok atau RPC).
  async recentTransfers(from) {
    const explorer = fetch(`${EXPLORER}/addresses/${from}/token-transfers?type=ERC-20&filter=from`, { signal: AbortSignal.timeout(4000) })
      .then(async (res) => (await res.json()).items
        .filter((item) => Date.now() - Date.parse(item.timestamp) < 86400_000 &&
          item.to.hash.toLowerCase() === env.TICKET_WALLET.toLowerCase())
        .map((item) => item.transaction_hash ?? item.tx_hash));
    const rpcLogs = (async () => {
      const rpc = client(env);
      const latest = await rpc.getBlockNumber();
      const logs = await rpc.getLogs({
        address: env.TOKEN_ADDRESS, event: TRANSFER, args: { from, to: env.TICKET_WALLET }, fromBlock: latest - RECENT, toBlock: latest,
      });
      return logs.map((log) => log.transactionHash);
    })();
    return (await firstOf([explorer, rpcLogs])) ?? [];
  },
  async receipt(hash) {
    try {
      return await client(env).getTransactionReceipt({ hash });
    } catch (err) {
      if (err.name === "TransactionReceiptNotFoundError") return null;
      throw err;
    }
  },
  // Cari kiriman VOS pemain ke dompet tiket. RPC publik membatasi rentang blok, jadi dipecah bila ditolak.
  async transfers(from) {
    const rpc = client(env);
    const latest = await rpc.getBlockNumber();
    const query = (fromBlock, toBlock) => rpc.getLogs({
      address: env.TOKEN_ADDRESS, event: TRANSFER, args: { from, to: env.TICKET_WALLET }, fromBlock, toBlock,
    });
    try {
      return await query(latest - LOOKBACK, latest);
    } catch (err) {
      console.warn("getLogs rentang besar ditolak", err.shortMessage ?? err.message);
    }
    const found = [];
    for (const [size, count] of [[2000n, 22], [500n, 12]]) {
      try {
        for (let i = 0n; i < BigInt(count); i++) {
          found.push(...await query(latest - (i + 1n) * size + 1n, latest - i * size));
        }
        return found;
      } catch (err) {
        console.warn("getLogs ditolak", String(size), err.shortMessage ?? err.message);
        found.length = 0;
      }
    }
    throw new Error("getLogs gagal");
  },
  order: () => purchaseOrder(env),
});

async function addPurchase(env, address, hash) {
  const result = await env.DB.prepare("INSERT OR IGNORE INTO purchases (tx_hash, address, plays, created_at) VALUES (?, ?, ?, ?)")
    .bind(hash.toLowerCase(), address, Number(env.TICKET_PLAYS), now()).run();
  return result.meta?.changes ?? result.changes ?? 0;
}

// Tiket hanya diberikan jika di blockchain benar ada kiriman VOS dari pemain ini ke dompet tiket.
export async function confirmPurchase(env, address, { userOpHash, txHash, deep }, chain) {
  const { amount } = await chain.order();
  const matches = (log) =>
    log.address.toLowerCase() === env.TOKEN_ADDRESS.toLowerCase() &&
    log.args.from.toLowerCase() === address &&
    log.args.to.toLowerCase() === env.TICKET_WALLET.toLowerCase() &&
    log.args.value === BigInt(amount);
  const done = async (added) => ({ confirmed: true, added: added * Number(env.TICKET_PLAYS), ...(await quota(env, address)) });
  // Setiap hash diperiksa lewat receipt di blockchain sebelum tiket diberikan.
  const paid = async (hash) => {
    const receipt = await chain.receipt(hash);
    if (!receipt) return null;
    return receipt.status === "success" &&
      parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs }).some(matches);
  };
  const reasons = [];
  const attempt = async (name, task) => {
    try {
      return await task();
    } catch (err) {
      console.error(name, err);
      reasons.push(`${name}_gagal`);
    }
  };

  // 1. Transaksi yang sedang dibeli (paling cepat).
  const hash = txHash || (userOpHash && (await attempt("cek_userop", () => chain.txHash(userOpHash))));
  if (hash) {
    const ok = await attempt("cek_receipt", () => paid(hash));
    if (ok) return done(await addPurchase(env, address, hash));
    if (ok === false && txHash) return { error: "payment_not_found" };
  }

  // 2. Cadangan: kiriman VOS terbaru ke dompet tiket.
  let added = 0;
  await attempt("cek_terbaru", async () => {
    for (const recent of await chain.recentTransfers(address)) {
      if (await paid(recent)) added += await addPurchase(env, address, recent);
    }
  });
  // 3. Pencarian 24 jam, lambat, hanya saat diminta.
  if (!added && deep) {
    await attempt("cek_riwayat", async () => {
      for (const log of await chain.transfers(address)) {
        if (matches(log)) added += await addPurchase(env, address, log.transactionHash);
      }
    });
  }
  if (added) return done(added);
  return { pending: true, reason: reasons.join(",") || "belum_ada_di_blockchain" };
}
