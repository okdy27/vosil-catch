import { verifySiweMessage } from "@worldcoin/minikit-js/siwe";
import { DAILY_POINT_CAP, maxPlausibleCoins } from "./shared/rules.js";

const SESSION_SECONDS = 24 * 60 * 60;
const NONCE_SECONDS = 5 * 60;
const MAX_RUN_SECONDS = 30 * 60;

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
const now = () => Math.floor(Date.now() / 1000);
const randomId = () => crypto.randomUUID().replaceAll("-", ""); // nonce harus alfanumerik

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const getCookie = (req, name) =>
  (req.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1];

async function currentUser(req, env) {
  const token = getCookie(req, "session");
  if (!token) return null;
  const row = await env.DB.prepare("SELECT address FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await sha256(token), now())
    .first();
  return row?.address ?? null;
}

async function balance(env, address) {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(awarded), 0) AS total FROM runs WHERE address = ?")
    .bind(address)
    .first();
  return row.total;
}

const routes = {
  "GET /api/config": (req, env) => json({ appId: env.APP_ID || "" }),

  "GET /api/nonce": async (req, env) => {
    const nonce = randomId();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM nonces WHERE expires_at <= ?").bind(now()),
      env.DB.prepare("INSERT INTO nonces (nonce, expires_at) VALUES (?, ?)").bind(nonce, now() + NONCE_SECONDS),
    ]);
    return json({ nonce });
  },

  "POST /api/login": async (req, env) => {
    const { payload, nonce } = await req.json();
    // Nonce hanya bisa dipakai satu kali.
    const used = await env.DB.prepare("DELETE FROM nonces WHERE nonce = ? AND expires_at > ? RETURNING nonce")
      .bind(String(nonce), now())
      .first();
    if (!used) return json({ error: "invalid_nonce" }, 400);

    let result;
    try {
      result = await verifySiweMessage(payload, nonce);
    } catch {
      return json({ error: "invalid_signature" }, 401);
    }
    // Tolak tanda tangan yang dibuat untuk domain lain.
    if (!result.isValid || result.siweMessageData.domain !== new URL(req.url).host) {
      return json({ error: "invalid_signature" }, 401);
    }

    const address = (result.siweMessageData.address || payload.address).toLowerCase();
    const token = randomId() + randomId();
    await env.DB.prepare("INSERT INTO sessions (token_hash, address, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256(token), address, now() + SESSION_SECONDS)
      .run();
    return json({ points: await balance(env, address) }, 200, {
      "Set-Cookie": `session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=${SESSION_SECONDS}`,
    });
  },

  "POST /api/run/start": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    const runId = randomId();
    await env.DB.prepare("INSERT INTO runs (id, address, started_at) VALUES (?, ?, ?)")
      .bind(runId, address, now())
      .run();
    return json({ runId });
  },

  "POST /api/run/finish": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);

    const { runId, coins, playSeconds } = await req.json();
    const run = await env.DB.prepare("SELECT started_at FROM runs WHERE id = ? AND address = ? AND finished_at IS NULL")
      .bind(String(runId), address)
      .first();
    if (!run) return json({ error: "run_not_found" }, 404);

    const wallSeconds = now() - run.started_at;
    const valid =
      Number.isInteger(coins) && coins >= 0 &&
      Number.isFinite(playSeconds) && playSeconds >= 0 &&
      playSeconds <= Math.min(wallSeconds + 3, MAX_RUN_SECONDS) &&
      coins <= maxPlausibleCoins(playSeconds);
    if (!valid) return json({ error: "rejected" }, 422);

    // Satu pernyataan SQL agar batas harian tidak bisa ditembus lewat request bersamaan.
    const dayStart = now() - (now() % 86400);
    const row = await env.DB.prepare(
      `UPDATE runs SET coins = ?1, finished_at = ?2,
         awarded = MIN(?1, MAX(0, ?3 - (SELECT COALESCE(SUM(awarded), 0) FROM runs
                                        WHERE address = ?4 AND finished_at >= ?5)))
       WHERE id = ?6 AND finished_at IS NULL
       RETURNING awarded`,
    )
      .bind(coins, now(), DAILY_POINT_CAP, address, dayStart, String(runId))
      .first();
    if (!row) return json({ error: "run_not_found" }, 404);
    return json({ awarded: row.awarded, points: await balance(env, address) });
  },
};

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const handler = routes[`${request.method} ${pathname}`];
    if (!handler) {
      return pathname.startsWith("/api/") ? json({ error: "not_found" }, 404) : env.ASSETS.fetch(request);
    }
    try {
      return await handler(request, env);
    } catch (err) {
      console.error(err);
      return json({ error: "server_error" }, 500);
    }
  },
};
