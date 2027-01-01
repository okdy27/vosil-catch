// Total pemain dan peringkat. Alamat wallet tidak pernah dikirim ke browser.
const LIMIT = 50;

// Username diambil server dari World, jadi tidak bisa dipalsukan pemain.
export async function worldUsername(address) {
  try {
    const res = await fetch("https://usernames.worldcoin.org/api/v1/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ addresses: [address] }),
      signal: AbortSignal.timeout(3000),
    });
    return (await res.json())?.[0]?.username ?? null;
  } catch {
    return null;
  }
}

async function label(row) {
  if (row.nickname || row.username) return row.nickname || row.username;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(row.address));
  return "Player-" + [...new Uint8Array(hash, 0, 3)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function leaderboard(env, me) {
  // Peringkat = coin yang dimiliki: terkumpul dikurangi yang sudah ditukar menjadi VOS.
  const ranked = `
    SELECT address, nickname, username, score, RANK() OVER (ORDER BY score DESC) AS rank
    FROM (
      SELECT r.address, p.nickname, p.username,
             SUM(r.awarded) - (SELECT COALESCE(SUM(coins), 0) FROM payouts x
                               WHERE x.address = r.address AND x.status != 'failed') AS score
      FROM runs r LEFT JOIN players p ON p.address = r.address
      WHERE (r.finished_at IS NOT NULL OR r.rounds > 0)
      GROUP BY r.address
    )
    WHERE score > 0`;
  const totals = await env.DB.prepare(
    "SELECT COUNT(DISTINCT address) AS players, COUNT(*) AS games FROM runs WHERE finished_at IS NOT NULL OR rounds > 0",
  ).first();
  const { results } = await env.DB.prepare(`SELECT * FROM (${ranked}) ORDER BY rank, address LIMIT ${LIMIT}`).all();
  const mine = me && (await env.DB.prepare(`SELECT * FROM (${ranked}) WHERE address = ?`).bind(me).first());
  const view = async (row) => ({ rank: row.rank, name: await label(row), score: row.score, me: row.address === me });
  return {
    players: totals.players,
    games: totals.games,
    top: await Promise.all(results.map(view)),
    mine: mine ? await view(mine) : null,
  };
}
