// Menyimpan hasil tiap ronde. Coin langsung masuk saldo pemain saat ronde selesai.
import { MAX_ROUNDS, ROUND_SECONDS, maxRoundCoins } from "./shared/rules.js";

const now = () => Math.floor(Date.now() / 1000);

export async function saveRound(env, address, { runId, round, coins, seconds, final }) {
  const run = await env.DB.prepare("SELECT started_at, rounds, finished_at FROM runs WHERE id = ? AND address = ?")
    .bind(String(runId), address).first();
  if (!run) return { error: "run_not_found", status: 404 };
  // Kiriman ulang ronde yang sudah tersimpan (misalnya sinyal putus) tidak menambah coin lagi.
  if (Number.isInteger(round) && round >= 1 && round <= run.rounds) return { added: 0 };

  const valid =
    run.finished_at === null &&
    round === run.rounds + 1 && round <= MAX_ROUNDS &&
    Number.isInteger(coins) && coins >= 0 &&
    Number.isFinite(seconds) && seconds >= 0 && seconds <= ROUND_SECONDS + 1 &&
    (final === true || seconds >= ROUND_SECONDS - 1) &&
    (round - 1) * ROUND_SECONDS + seconds <= now() - run.started_at + 5 &&
    coins <= maxRoundCoins(round, seconds);
  if (!valid) return { error: "rejected", status: 422 };

  const before = await env.DB.prepare("SELECT awarded FROM runs WHERE id = ?").bind(String(runId)).first();
  // Satu pernyataan SQL agar batas harian tidak bisa ditembus lewat request bersamaan.
  const dayStart = now() - (now() % 86400);
  const row = await env.DB.prepare(
    `UPDATE runs SET
       coins = COALESCE(coins, 0) + ?1,
       rounds = ?2,
       finished_at = CASE WHEN ?3 = 1 THEN ?4 END,
       awarded = MAX(awarded, MIN(COALESCE(coins, 0) + ?1,
         MAX(0, ?5 - (SELECT COALESCE(SUM(awarded), 0) FROM runs WHERE address = ?6 AND id != ?7 AND started_at >= ?8))))
     WHERE id = ?7 AND finished_at IS NULL AND rounds = ?2 - 1
     RETURNING awarded`,
  ).bind(coins, round, final ? 1 : 0, now(), Number(env.DAILY_COIN_CAP || Number.MAX_SAFE_INTEGER) /* tanpa batas, kecuali diatur */, address, String(runId), dayStart).first();
  return { added: row ? row.awarded - before.awarded : 0 };
}
