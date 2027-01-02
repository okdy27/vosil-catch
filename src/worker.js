import { verifySiweMessage } from "@worldcoin/minikit-js/siwe";
import { claimReport, isAdmin } from "./admin.js";
import { leaderboard, worldUsername } from "./leaderboard.js";
import { cleanNickname } from "./shared/rules.js";
import { chainLookup, confirmPurchase, limitEnabled, purchaseOrder, quota, startRun, ticketsEnabled } from "./tickets.js";
import { saveRound } from "./rounds.js";
import { availableCoins, isHuman, processPayouts, queuePayout, rewardsEnabled, vosBalance, worldChain } from "./rewards.js";

const SESSION_SECONDS = 30 * 24 * 60 * 60;
const NONCE_SECONDS = 5 * 60;

const sessionCookie = (token) =>
  `session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=${SESSION_SECONDS}`;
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
    } catch (err) {
      console.error("login", err);
      return json({ error: "invalid_signature", detail: String(err.message).slice(0, 120) }, 401);
    }
    // Tolak tanda tangan yang dibuat untuk domain lain.
    if (!result.isValid) return json({ error: "invalid_signature" }, 401);
    const host = new URL(req.url).host;
    // World App menulis domain lengkap dengan "https://".
    if (result.siweMessageData.domain.replace(/^https:\/\//, "") !== host) {
      return json({ error: "domain_mismatch", detail: `${result.siweMessageData.domain} != ${host}` }, 401);
    }

    const address = (result.siweMessageData.address || payload.address).toLowerCase();
    const username = await worldUsername(payload.address);
    await env.DB.prepare(
      `INSERT INTO players (address, username, joined_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(address) DO UPDATE SET username = COALESCE(?2, username)`,
    ).bind(address, username, now()).run();

    const token = randomId() + randomId();
    await env.DB.prepare("INSERT INTO sessions (token_hash, address, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256(token), address, now() + SESSION_SECONDS)
      .run();
    const player = await env.DB.prepare("SELECT nickname FROM players WHERE address = ?").bind(address).first();
    return json({ points: await availableCoins(env, address), rewards: rewardsEnabled(env), nickname: player?.nickname }, 200, {
      "Set-Cookie": sessionCookie(token),
    });
  },

  "POST /api/run/start": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    const runId = randomId();
    if (!(await startRun(env, runId, address))) return json({ error: "no_tickets" }, 402);
    return json({ runId });
  },

  "POST /api/run/round": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    const result = await saveRound(env, address, await req.json());
    if (result.error) return json({ error: result.error }, result.status);
    return json({ added: result.added, points: await availableCoins(env, address) });
  },

  "GET /api/me": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    const token = getCookie(req, "session");
    await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
      .bind(now() + SESSION_SECONDS, await sha256(token)).run();
    const player = await env.DB.prepare("SELECT nickname, username FROM players WHERE address = ?").bind(address).first();
    return json(
      { points: await availableCoins(env, address), rewards: rewardsEnabled(env), nickname: player?.nickname, username: player?.username },
      200,
      { "Set-Cookie": sessionCookie(token) },
    );
  },

  "GET /api/leaderboard": async (req, env) => json(await leaderboard(env, await currentUser(req, env))),

  "GET /api/tickets": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    if (!limitEnabled(env)) return json({ enabled: false, sales: false });
    return json({ enabled: true, sales: ticketsEnabled(env), price: env.TICKET_PRICE_VOS, plays: env.TICKET_PLAYS, ...(await quota(env, address)) });
  },

  "GET /api/tickets/order": async (req, env) => {
    if (!(await currentUser(req, env))) return json({ error: "unauthorized" }, 401);
    if (!ticketsEnabled(env)) return json({ error: "tickets_disabled" }, 403);
    return json(await purchaseOrder(env));
  },

  "POST /api/tickets/confirm": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    if (!ticketsEnabled(env)) return json({ error: "tickets_disabled" }, 403);
    const { userOpHash, txHash, deep } = await req.json();
    const isHash = (h) => h === undefined || /^0x[0-9a-fA-F]{64}$/.test(h);
    if (!isHash(userOpHash) || !isHash(txHash)) return json({ error: "bad_hash" }, 400);
    const result = await confirmPurchase(env, address, { userOpHash, txHash, deep: deep === true }, chainLookup(env));
    return json(result, result.error ? 422 : 200);
  },

  "POST /api/nickname": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    const nickname = cleanNickname((await req.json()).nickname);
    if (!nickname) return json({ error: "nickname_invalid" }, 400);
    try {
      await env.DB.prepare("UPDATE players SET nickname = ? WHERE address = ?").bind(nickname, address).run();
    } catch (err) {
      if (String(err.message).includes("UNIQUE")) return json({ error: "nickname_taken" }, 409);
      throw err;
    }
    return json({ nickname });
  },

  "GET /api/exchange": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    const { results } = await env.DB.prepare(
      "SELECT coins, status, tx_hash, created_at FROM payouts WHERE address = ? ORDER BY id DESC LIMIT 20",
    ).bind(address).all();
    return json({ coins: await availableCoins(env, address), rewards: rewardsEnabled(env), history: results });
  },

  "GET /api/balance": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    return json({ vos: await vosBalance(env, address) });
  },

  "GET /api/admin/claims": async (req, env) =>
    (await isAdmin(req, env)) ? json(await claimReport(env)) : json({ error: "unauthorized" }, 401),

  "POST /api/claim": async (req, env) => {
    const address = await currentUser(req, env);
    if (!address) return json({ error: "unauthorized" }, 401);
    if (!rewardsEnabled(env)) return json({ error: "rewards_disabled" }, 403);
    // Hanya wallet yang terverifikasi Orb (satu orang, satu wallet).
    if (!(await isHuman(env, address))) return json({ error: "not_verified" }, 403);
    const payout = await queuePayout(env, address);
    if (!payout) return json({ error: "nothing_or_budget" }, 409);
    return json({ coins: payout.coins, points: await availableCoins(env, address) });
  },
};

export default {
  async scheduled(event, env) {
    if (rewardsEnabled(env)) await processPayouts(env, worldChain(env));
  },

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
