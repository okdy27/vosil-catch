import { MiniKit } from "@worldcoin/minikit-js";
import { spawnInterval, ROUND_SECONDS, MAX_ROUNDS, COINS_PER_VOS_POINT } from "../shared/rules.js";
import { t, lang, locale } from "./i18n.js";
import { unlockAudio, toggleSound, playTone, jingle, playBoom, musicTick, stopMusic, resetMusic, playZap } from "./audio.js";

const $ = (id) => document.getElementById(id);
const canvas = $("gameCanvas");
const ctx = canvas.getContext("2d");
const BEST_KEY = "vosil_catch_best_v1";

function loadBest() {
  try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
}
function saveBest(value) {
  try { localStorage.setItem(BEST_KEY, String(value)); } catch {}
}

const state = {
  running: false,
  paused: false,
  coins: 0,
  best: loadBest(),
  hp: 100,
  maxHp: 100,
  elapsed: 0,
  level: 1,
  spawnTimer: 0,
  shake: 0,
  flashAlpha: 0,
  flashColor: "239, 68, 68",
  basket: {
    x: canvas.width / 2,
    y: canvas.height - 58,
    w: 104,
    h: 34,
    targetX: canvas.width / 2,
    bounce: 0
  },
  items: [],
  fx: [],
  particles: [],
  popups: [],
  keys: { left: false, right: false }
};

// ---------- Tampilan ----------
let signedIn = false;
let runId = null;
let starting = false;
let restoring = Promise.resolve();
let rewards = false;
let balanceCoins = 0;
let ticketSales = false;

function setBalance(coins) {
  balanceCoins = coins;
  $("totalHud").textContent = coins.toLocaleString(locale);
  $("exCoins").textContent = coins.toLocaleString(locale);
  $("exVos").textContent = Math.floor(coins / COINS_PER_VOS_POINT);
  $("exProgress").value = coins % COINS_PER_VOS_POINT;
  $("exNeed").textContent = t("need", { coins: (COINS_PER_VOS_POINT - (coins % COINS_PER_VOS_POINT)).toLocaleString(locale) });
  for (const btn of document.querySelectorAll(".claim")) {
    btn.hidden = !(signedIn && rewards);
    btn.disabled = balanceCoins < COINS_PER_VOS_POINT;
    btn.textContent = t("claim", { amount: Math.floor(balanceCoins / COINS_PER_VOS_POINT) });
  }
}

async function refreshBalance() {
  const box = $("walletBox");
  box.hidden = false;
  $("walletBalance").textContent = "…";
  try {
    const { vos } = await api("/api/balance");
    $("walletBalance").textContent = `${Number(vos).toLocaleString(locale, { maximumFractionDigits: 4 })} VOS`;
  } catch {
    $("walletBalance").textContent = t("balanceFailed");
  }
}

async function claim() {
  const buttons = document.querySelectorAll(".claim");
  buttons.forEach((b) => (b.disabled = true));
  const show = (text) => { $("saveStatus").textContent = $("loginStatus").textContent = $("exStatus").textContent = text; };
  try {
    const res = await fetch("/api/claim", { method: "POST" });
    const data = await res.json();
    if (res.ok) {
      setBalance(data.points);
      show(t("claimed", { amount: data.coins / COINS_PER_VOS_POINT }));
      loadExchange(true);
      return;
    }
    show(t(data.error === "not_verified" ? "notVerified" : "claimFailed"));
  } catch {
    show(t("claimFailed"));
  }
  setBalance(balanceCoins);
}

function updateHud() {
  $("coinHud").textContent = state.coins;
  $("totalHud").textContent = balanceCoins.toLocaleString(locale);
  $("lvHud").textContent = state.level;
  $("bestHud").textContent = state.best;
  $("hpFill").style.width = `${Math.max(0, Math.min(100, (state.hp / state.maxHp) * 100))}%`;
  $("hpText").textContent = `${Math.max(0, Math.round(state.hp))} / ${state.maxHp}`;
}

async function api(path, body) {
  const res = await fetch(path, body && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error([res.status, data.error, data.detail].filter(Boolean).join(" "));
  }
  return res.json();
}

async function resetGame() {
  unlockAudio(); // harus langsung dari sentuhan pemain
  if (starting) return;
  starting = true;
  await restoring; // tunggu login tersimpan agar permainan ikut tercatat
  runId = null;
  resetMusic();
  if (signedIn) {
    try {
      ({ runId } = await api("/api/run/start", {}));
    } catch (err) {
      if (err.message.includes("no_tickets")) {
        starting = false;
        await loadTickets();
        if (ticketSales) {
          showTab("exchange");
          $("ticketStatus").textContent = t("noTickets");
        } else {
          $("loginStatus").textContent = $("saveStatus").textContent = t("noFree");
        }
        return;
      }
    }
    loadTickets();
  }
  Object.assign(state, {
    running: true, paused: false, coins: 0, hp: 100, elapsed: 0, level: 1,
    spawnTimer: 0, twin: 0, shrink: 0, shield: 0, freeze: 0, safe: 0, zap: 0, banked: 0, countdown: COUNTDOWN, timeLeft: ROUND_SECONDS, shake: 0, flashAlpha: 0, items: [], fx: [], particles: [], popups: [],
  });
  state.basket.x = state.basket.targetX = canvas.width / 2;
  $("pauseBtn").textContent = t("pause");
  $("startOverlay").classList.add("hidden");
  document.querySelector(".app").classList.remove("home");
  setPlaying(true);
  $("gameOverOverlay").classList.add("hidden");
  reports = Promise.resolve();
  recorded = 0;
  updateHud();
  starting = false;
}

// ---------- Ronde ----------
const COUNTDOWN = 3;
let reports = Promise.resolve(); // hasil ronde dikirim berurutan
let recorded = 0; // coin permainan ini yang sudah masuk saldo
let lastRoundCoins = 0;

// Kirim hasil satu ronde. Dicoba 3 kali bila sinyal putus.
function sendRound(final) {
  if (!runId) return Promise.resolve(false);
  const body = {
    runId, round: state.level, coins: state.coins, final,
    seconds: final ? ROUND_SECONDS - Math.max(0, state.timeLeft) : ROUND_SECONDS,
  };
  reports = reports.then(async () => {
    for (let i = 0; i < 3; i++) {
      try {
        const result = await api("/api/run/round", body);
        recorded += result.added;
        setBalance(result.points);
        return true;
      } catch (err) {
        if (err.message.startsWith("4")) break;
        await new Promise((done) => setTimeout(done, 1500));
      }
    }
    return false;
  });
  return reports;
}

function endRound() {
  sendRound(false);
  lastRoundCoins = state.coins;
  state.banked += state.coins;
  state.coins = 0;
  state.level = Math.min(MAX_ROUNDS, state.level + 1);
  state.timeLeft = ROUND_SECONDS;
  state.countdown = COUNTDOWN + 2; // 2 detik ucapan selamat, lalu 3, 2, 1
  state.items = [];
  state.twin = state.shrink = state.shield = state.freeze = state.safe = 0;
  jingle([523, 659, 784, 1047, 1319]);
  updateHud();
}

async function finishGame() {
  setPlaying(false);
  state.keys.left = state.keys.right = false;
  const total = state.banked + state.coins;
  $("finalCoins").textContent = total;
  $("finalRound").textContent = state.level;
  $("finalVos").textContent = (total / COINS_PER_VOS_POINT).toFixed(3);
  $("gameOverOverlay").classList.remove("hidden");
  const status = $("saveStatus");
  if (!runId) {
    status.textContent = signedIn ? t("failed") : t("guestNote");
    return;
  }
  status.textContent = t("saving");
  if (!(await sendRound(true))) {
    status.textContent = t("failed");
    return;
  }
  status.textContent = t("saved", { awarded: recorded, points: balanceCoins.toLocaleString(locale) });
  if (recorded < total) status.textContent += " " + t("capped");
}

// Angka waktu, hitung mundur, dan ucapan selamat digambar di layar.
function drawRound() {
  if (!state.running) return;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (state.countdown <= 0) {
    const seconds = Math.ceil(state.timeLeft);
    ctx.fillStyle = seconds <= 10 ? "#F87171" : "#E2E8F0";
    ctx.font = "800 26px system-ui, sans-serif";
    ctx.fillText(`⏱ ${seconds}`, canvas.width / 2, 28);
    if (state.timeLeft > ROUND_SECONDS - 0.8) {
      ctx.fillStyle = "#4ADE80";
      ctx.font = "900 56px system-ui, sans-serif";
      ctx.fillText(t("go"), canvas.width / 2, canvas.height * 0.4);
    }
  } else if (state.countdown > COUNTDOWN) {
    ctx.fillStyle = "#FDE047";
    ctx.font = "900 34px system-ui, sans-serif";
    ctx.fillText(t("roundDone", { round: state.level - 1 }), canvas.width / 2, canvas.height * 0.36);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 24px system-ui, sans-serif";
    ctx.fillText(t("plusCoins", { coins: lastRoundCoins }), canvas.width / 2, canvas.height * 0.36 + 44);
  } else {
    ctx.fillStyle = "#A5F3FC";
    ctx.font = "800 28px system-ui, sans-serif";
    ctx.fillText(`${t("level")} ${state.level}`, canvas.width / 2, canvas.height * 0.3);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "900 110px system-ui, sans-serif";
    ctx.fillText(Math.ceil(state.countdown), canvas.width / 2, canvas.height * 0.45);
  }
}

// ---------- Peringkat ----------
async function loadBoard() {
  const list = $("boardList");
  list.textContent = "…";
  $("myRank").textContent = "";
  try {
    const data = await api("/api/leaderboard");
    $("totalPlayers").textContent = data.players.toLocaleString(locale);
    $("totalGames").textContent = data.games.toLocaleString(locale);
    list.textContent = data.top.length ? "" : t("noPlayers");
    for (const row of data.top) {
      const li = document.createElement("li");
      li.classList.toggle("me", row.me);
      for (const text of [["🥇", "🥈", "🥉"][row.rank - 1] ?? row.rank, row.name, row.score.toLocaleString(locale)]) {
        const span = document.createElement("span");
        span.textContent = text;
        li.append(span);
      }
      list.append(li);
    }
    if (data.mine) $("myRank").textContent = t("myRank", { rank: data.mine.rank, score: data.mine.score.toLocaleString(locale) });
  } catch {
    list.textContent = t("boardFailed");
  }
}

// ---------- Tiket ----------
const PENDING_KEY = "vosil_pending_ticket";
const store = (value) => { try { value ? localStorage.setItem(PENDING_KEY, value) : localStorage.removeItem(PENDING_KEY); } catch {} };

// Saat masuk app, pembayaran yang belum tercatat dicari otomatis.
async function recoverTicket() {
  let pending = null;
  try { pending = localStorage.getItem(PENDING_KEY); } catch {}
  try {
    if (!(await api("/api/tickets")).sales) return;
    await confirmTicket(pending ? { userOpHash: pending, deep: true } : {}, { silent: true, tries: 1 });
  } catch {}
}

async function loadTickets() {
  try {
    const data = await api("/api/tickets");
    // Sisa permainan (gratis + tiket) selalu tampil di sebelah tombol suara.
    $("ticketChip").hidden = !data.enabled;
    if (data.enabled) $("ticketCount").textContent = data.freeLeft + data.tickets;
    ticketSales = Boolean(data.sales);
    $("ticketBox").hidden = !ticketSales;
    $("quota").textContent = data.enabled ? t("quota", { free: data.freeLeft, tickets: data.tickets }) : "";
    if (ticketSales) $("buyBtn").textContent = t("buy", { plays: data.plays, price: data.price });
  } catch {}
}

// Animasi transfer: dompet pemain -> blockchain -> dompet game.
function showPay(stage, text) {
  const box = $("payOverlay");
  box.hidden = false;
  box.dataset.stage = stage; // send | chain | done | wait
  $("payText").textContent = text;
  $("payClose").hidden = stage === "send";
}

// Sama seperti pustaka resmi World: tanya status transaksi langsung dari aplikasi.
async function lookupTxHash(userOpHash) {
  try {
    const res = await fetch(`https://developer.world.org/api/v2/minikit/userop/${userOpHash}`, { signal: AbortSignal.timeout(3000) });
    return (await res.json()).transaction_hash || undefined;
  } catch {
    return undefined;
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let checking = false;

// Memeriksa pembayaran sampai tiket masuk. Disimpan dulu, agar tidak hilang bila app ditutup.
async function confirmTicket(body, { silent = false, tries = 40 } = {}) {
  if (checking) return;
  checking = true;
  if (!silent) showPay("chain", t("paying"));
  const started = Date.now();
  let reason = "";
  for (let i = 0; i < tries; i++) {
    try {
      const txHash = body.txHash || (body.userOpHash && (await lookupTxHash(body.userOpHash)));
      const data = await api("/api/tickets/confirm", { ...body, txHash });
      if (data.confirmed) {
        store(null);
        if (!silent) await sleep(Math.max(0, 1200 - (Date.now() - started))); // animasi sempat terlihat
        if (data.added || !silent) {
          showPay("done", data.added ? t("bought", { plays: data.added, tickets: data.tickets }) : t("already", { tickets: data.tickets }));
          setTimeout(() => { if ($("payOverlay").dataset.stage === "done") $("payOverlay").hidden = true; }, 3000);
        }
        loadTickets();
        refreshBalance();
        checking = false;
        return;
      }
      reason = data.reason || "";
    } catch (err) {
      reason = String(err.message);
      if (reason.startsWith("422")) break;
    }
    if (i < tries - 1) await sleep(1000);
  }
  checking = false;
  if (!silent) showPay("wait", `${t("payPending")}${reason ? ` [${reason.slice(0, 100)}]` : ""}`);
}

async function buyTickets() {
  const button = $("buyBtn");
  button.disabled = true;
  const status = $("ticketStatus");
  try {
    const order = await api("/api/tickets/order");
    status.textContent = t("approve"); // animasi baru muncul setelah pemain menyetujui
    const result = await MiniKit.sendTransaction({ chainId: 480, transactions: [{ to: order.token, data: order.data }] });
    const userOpHash = result.data?.userOpHash;
    store(userOpHash);
    status.textContent = "";
    await confirmTicket(userOpHash ? { userOpHash } : {});
  } catch (err) {
    status.textContent = `${t("payFailed")} [${String(err?.code || err?.message || err).slice(0, 120)}]`;
  }
  button.disabled = false;
}

function checkPayment() {
  const txHash = $("txInput").value.trim().match(/0x[0-9a-fA-F]{64}/)?.[0]; // boleh tempel tautan Worldscan
  confirmTicket(txHash ? { txHash } : { deep: true }, { tries: 2 });
}

// ---------- Penukaran ----------
async function loadExchange(keepStatus) {
  const status = $("exStatus");
  if (!keepStatus) status.textContent = $("ticketStatus").textContent = "";
  $("exContent").hidden = !signedIn;
  if (!signedIn) {
    status.textContent = t("connectFirst");
    return;
  }
  loadTickets();
  try {
    const data = await api("/api/exchange");
    rewards = data.rewards;
    setBalance(data.coins);
    if (!rewards) status.textContent = t("exchangeClosed");
    const list = $("exHistory");
    list.textContent = data.history.length ? "" : t("noHistory");
    for (const p of data.history) {
      const li = document.createElement("li");
      const info = document.createElement("span");
      info.textContent = `${p.coins / COINS_PER_VOS_POINT} VOS · ${new Date(p.created_at * 1000).toLocaleDateString(locale)}`;
      const state_ = document.createElement(p.tx_hash ? "a" : "span");
      state_.textContent = t(`status_${p.status}`);
      if (p.tx_hash) state_.href = `https://worldscan.org/tx/${p.tx_hash}`;
      li.append(info, state_);
      list.append(li);
    }
  } catch {
    status.textContent = t("claimFailed");
  }
}

async function saveNickname() {
  const status = $("nickStatus");
  try {
    const res = await fetch("/api/nickname", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname: $("nickInput").value }),
    });
    const data = await res.json();
    if (res.ok) $("nickInput").value = data.nickname;
    status.textContent = t(res.ok ? "nickSaved" : data.error === "nickname_taken" ? "nickTaken" : "nickInvalid");
  } catch {
    status.textContent = t("nickInvalid");
  }
}

function showTab(name) {
  document.querySelector(".app").dataset.page = name; // latar berbeda tiap halaman
  if (name !== "play") setPaused(true);
  $("board").hidden = name !== "board";
  $("exchange").hidden = name !== "exchange";
  for (const el of document.querySelectorAll(".play-view")) el.hidden = name !== "play";
  if (name === "exchange") loadExchange();
  for (const b of document.querySelectorAll("[data-tab]")) b.classList.toggle("active", b.dataset.tab === name);
  if (name === "board") loadBoard();
}

// ---------- World App ----------
function applyLogin(login) {
  signedIn = true;
  rewards = login.rewards;
  setBalance(login.points);
  refreshBalance();
  $("nickBox").hidden = false;
  $("nickInput").value = login.nickname || "";
  $("loginStatus").textContent = t("loggedIn", {
    name: login.nickname || login.username || "player",
    points: login.points.toLocaleString(locale),
  });
  $("loginBtn").hidden = true;
  $("profileBtn").hidden = false;
  $("startBtn").textContent = t("play");
  loadTickets();
  recoverTicket();
}

// Login tersimpan 30 hari, jadi tidak perlu menghubungkan wallet setiap masuk.
async function restoreLogin() {
  try {
    applyLogin(await api("/api/me"));
    return true;
  } catch {
    return false;
  }
}

async function signIn() {
  $("loginBtn").disabled = true;
  let step = "nonce"; // ditampilkan jika gagal, untuk mencari penyebab
  try {
    const { nonce } = await api("/api/nonce");
    step = "wallet";
    const result = await MiniKit.walletAuth({ nonce, statement: "Sign in to VOSIL Catch" });
    step = "verify";
    const login = await api("/api/login", { payload: result.data, nonce });
    const { points } = login;
    applyLogin(login);
  } catch (err) {
    const reason = String(err?.code || err?.message || err).slice(0, 160);
    $("loginStatus").textContent = `${t("loginFailed")} [${step}: ${reason}]`;
    $("loginBtn").disabled = false;
  }
}

async function initWorld() {
  try {
    const { appId } = await api("/api/config");
    MiniKit.install(appId || undefined);
  } catch {}
  restoring = restoreLogin();
  if (await restoring) return;
  if (MiniKit.isInstalled()) $("loginBtn").hidden = false;
  else $("loginStatus").textContent = t("openInWorld");
}

// ---------- Gameplay ----------
function spawnPopup(text, x, y, color = "#F3F4F6") {
  state.popups.push({ text, x, y, color, life: 1.0 });
}

function spawnParticles(x, y, color, count = 12, speed = 180) {
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
    const spd = speed * (0.4 + Math.random() * 0.8);
    state.particles.push({
      x, y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - 40,
      size: 3 + Math.random() * 4,
      color,
      life: 0.55 + Math.random() * 0.35
    });
  }
}

function spawnItem() {
  const speedScale = 1 + (state.level - 1) * 0.22;
  const baseSpeed = (115 + Math.random() * 65) * speedScale;
  const roll = Math.random();

  // Benda tambahan diundi lebih dulu; ranjau es mulai level 4, meteor mulai level 5.
  const extra = Math.random();
  let type = "coin";
  if (extra < 0.03) type = "shield";
  else if (extra < 0.1 && state.level >= 4) type = "ice";
  else if (extra >= 0.1 && extra < 0.16 && state.level >= 5) type = "meteor";
  else if (roll < 0.03) type = "bolt";
  else if (roll < 0.06) type = "twin";
  else if (roll < 0.1) type = "shrink";
  else if (roll < 0.125) type = "clear";
  else if (roll > 0.94) type = "heal";
  else if (roll > 0.78) type = "bomb";
  else if (roll > 0.62) type = "rock";
  else if (roll > 0.50) type = "gold";

  const radius = type === "meteor" ? 24 : type === "bomb" ? 22 : type === "rock" ? 20 : 21;
  const x = radius + 16 + Math.random() * (canvas.width - (radius + 16) * 2);

  state.items.push({
    type,
    x,
    baseX: x,
    age: 0,
    zig: type === "bomb" && state.level >= 2 ? Math.min(130, 25 + state.level * 18) * (Math.random() < 0.5 ? -1 : 1) : 0,
    y: -radius - 10,
    vy: type === "meteor" ? baseSpeed * 2 : baseSpeed,
    warn: type === "meteor" ? METEOR_WARNING : 0, // meteor menunggu di atas selama garis peringatan tampil
    radius,
    rot: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 3.5
  });
}

// ---------- Bola spesial ----------
const TWIN_SECONDS = 10;
const TWIN_GAP = 62; // jarak pusat tiap keranjang dari tengah

const SHRINK_SECONDS = 8;
const SHRINK_SIZE = 0.6;
const basketSize = () => (state.shrink > 0 ? SHRINK_SIZE : 1);
const OBSTACLES = ["bomb", "rock", "shrink", "ice", "meteor"];

const SHIELD_SECONDS = 5;
const SHIELD_BLOCKS = ["bomb", "ice", "meteor"]; // batu tidak ditangkis
const FREEZE_SECONDS = 2;
const FREEZE_SPEED = 0.4; // 60% lebih lambat
const FREEZE_MAX_SPEED = 200; // piksel per detik saat beku
const METEOR_WARNING = 0.7;
const METEOR_SAFE_SECONDS = 0.5;
const HARMFUL = ["bomb", "rock", "ice", "meteor"];

const basketCenters = () => {
  const { x } = state.basket;
  return state.twin > 0 ? [x - TWIN_GAP, x + TWIN_GAP] : [x];
};
const basketHalfWidth = () => (state.basket.w * basketSize()) / 2 + (state.twin > 0 ? TWIN_GAP : 0) + 6;

// ---------- Gambar ----------
const logo = new Image();
logo.src = "/coin.png";

function circle(x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function glow(x, y, r, color) {
  const g = ctx.createRadialGradient(x, y, r * 0.5, x, y, r * 1.8);
  g.addColorStop(0, `rgba(${color}, 0.55)`);
  g.addColorStop(1, `rgba(${color}, 0)`);
  circle(x, y, r * 1.8, g);
}

// Koin: logo VOSIL dengan bingkai terang agar jelas di latar gelap.
function drawCoin(r, gold) {
  glow(0, 0, r, gold ? "251, 191, 36" : "125, 211, 252");
  const rim = ctx.createLinearGradient(-r, -r, r, r);
  rim.addColorStop(0, gold ? "#FEF3C7" : "#FFFFFF");
  rim.addColorStop(0.5, gold ? "#F59E0B" : "#94A3B8");
  rim.addColorStop(1, gold ? "#FDE68A" : "#E2E8F0");
  circle(0, 0, r + 3, rim);
  circle(0, 0, r, "#101A18");
  if (logo.complete && logo.naturalWidth) ctx.drawImage(logo, -r, -r, r * 2, r * 2);
  if (gold) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    circle(0, 0, r, "#FBBF24");
    ctx.restore();
  }
}

function drawBomb(r, time) {
  glow(0, 0, r, "239, 68, 68");
  const body = ctx.createRadialGradient(-r * 0.35, -r * 0.35, 2, 0, 0, r);
  body.addColorStop(0, "#6B7280");
  body.addColorStop(0.45, "#1F2937");
  body.addColorStop(1, "#030712");
  circle(0, 0, r, body);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#F87171";
  ctx.stroke();
  circle(-r * 0.4, -r * 0.42, r * 0.16, "rgba(255,255,255,0.75)");
  // tutup logam dan sumbu
  ctx.fillStyle = "#9CA3AF";
  ctx.fillRect(-6, -r - 5, 12, 8);
  ctx.beginPath();
  ctx.moveTo(0, -r - 5);
  ctx.quadraticCurveTo(2, -r - 17, 13, -r - 13);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#D6A15A";
  ctx.stroke();
  // percikan api berkedip
  const spark = 4 + Math.sin(time * 30) * 2;
  ctx.save();
  ctx.translate(13, -r - 13);
  ctx.rotate(time * 9);
  ctx.fillStyle = "#FDE047";
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const d = i % 2 ? spark * 0.45 : spark * 1.7;
    ctx.lineTo(Math.cos((i * Math.PI) / 6) * d, Math.sin((i * Math.PI) / 6) * d);
  }
  ctx.fill();
  circle(0, 0, spark * 0.6, "#FFFFFF");
  ctx.restore();
  ctx.fillStyle = "#FCA5A5";
  ctx.font = "800 11px system-ui, sans-serif";
  ctx.fillText("-50%", 0, 3);
}

function drawRock(r) {
  const shape = [1, 0.78, 0.98, 0.84, 1.02, 0.8, 0.95, 0.88];
  ctx.beginPath();
  shape.forEach((k, i) => {
    const a = (i / shape.length) * Math.PI * 2;
    ctx.lineTo(Math.cos(a) * r * k, Math.sin(a) * r * k);
  });
  ctx.closePath();
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, "#D6D3D1");
  g.addColorStop(0.5, "#78716C");
  g.addColorStop(1, "#44403C");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#292524";
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-r * 0.2, -r * 0.7);
  ctx.lineTo(r * 0.05, -r * 0.15);
  ctx.lineTo(-r * 0.25, r * 0.25);
  ctx.moveTo(r * 0.05, -r * 0.15);
  ctx.lineTo(r * 0.5, r * 0.15);
  ctx.stroke();
}

function drawHeart(r) {
  glow(0, 0, r, "34, 197, 94");
  ctx.beginPath();
  ctx.moveTo(0, r * 0.85);
  ctx.bezierCurveTo(-r * 1.5, -r * 0.2, -r * 0.65, -r * 1.25, 0, -r * 0.45);
  ctx.bezierCurveTo(r * 0.65, -r * 1.25, r * 1.5, -r * 0.2, 0, r * 0.85);
  ctx.fillStyle = "#22C55E";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#DCFCE7";
  ctx.stroke();
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(-2.5, -9, 5, 16);
  ctx.fillRect(-8, -3.5, 16, 5);
}

function drawOrb(r, time, colors, glowColor) {
  glow(0, 0, r, glowColor);
  const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 2, 0, 0, r);
  colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
  circle(0, 0, r, g);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();
}

function drawBoltBall(r, time) {
  drawOrb(r, time, ["#FFFFFF", "#67E8F9", "#1D4ED8"], "103, 232, 249");
  ctx.beginPath();
  for (const [x, y] of [[3, -15], [-9, 3], [-1, 3], [-4, 15], [9, -4], [1, -4]]) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = "#FDE047";
  ctx.fill();
  ctx.strokeStyle = "#713F12";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  for (let i = 0; i < 3; i++) {
    const a = time * 5 + (i * Math.PI * 2) / 3;
    lightning(Math.cos(a) * r, Math.sin(a) * r, Math.cos(a) * (r + 13), Math.sin(a) * (r + 13), 1.5);
  }
}

function drawTwinBall(r, time) {
  drawOrb(r, time, ["#FFFFFF", "#F0ABFC", "#7E22CE"], "232, 121, 249");
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "900 16px system-ui, sans-serif";
  ctx.fillText("x2", 0, 1);
}

// Garis halilintar bergerigi yang berubah tiap frame.
function lightning(x1, y1, x2, y2, width) {
  const steps = 7;
  const points = [[x1, y1]];
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = -(y2 - y1) / length;
  const ny = (x2 - x1) / length;
  for (let i = 1; i < steps; i++) {
    const jitter = (Math.random() - 0.5) * Math.min(34, length * 0.25);
    points.push([x1 + ((x2 - x1) * i) / steps + nx * jitter, y1 + ((y2 - y1) * i) / steps + ny * jitter]);
  }
  points.push([x2, y2]);
  for (const [w, color] of [[width * 3, "rgba(56, 189, 248, 0.35)"], [width, "#F0F9FF"]]) {
    ctx.beginPath();
    points.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.lineWidth = w;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

function drawZaps() {
  const centers = basketCenters();
  for (const item of state.items) {
    if (!item.pulled) continue;
    const bx = centers.reduce((a, b) => (Math.abs(b - item.x) < Math.abs(a - item.x) ? b : a));
    lightning(bx, state.basket.y - 16, item.x, item.y, 2.5);
  }
}

function drawShrinkBall(r, time) {
  drawOrb(r, time, ["#FED7AA", "#F97316", "#7C2D12"], "249, 115, 22");
  // dua panah yang mengarah ke dalam
  ctx.fillStyle = "#FFFFFF";
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 3, 0);
    ctx.lineTo(side * 14, -8);
    ctx.lineTo(side * 14, 8);
    ctx.fill();
  }
}

function drawClearBall(r, time) {
  drawOrb(r, time, ["#FFFFFF", "#FDE047", "#CA8A04"], "253, 224, 71");
  ctx.fillStyle = "#7C2D12";
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 + time * 2;
    const d = i % 2 ? r * 0.3 : r * 0.75;
    ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  ctx.fill();
}

function drawShieldBall(r, time) {
  drawOrb(r, time, ["#FFFFFF", "#6EE7B7", "#047857"], "52, 211, 153");
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(10, -7);
  ctx.quadraticCurveTo(9, 7, 0, 13);
  ctx.quadraticCurveTo(-9, 7, -10, -7);
  ctx.closePath();
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
}

// Ranjau es: bola biru pucat berduri.
function drawIceMine(r, time) {
  glow(0, 0, r, "186, 230, 253");
  ctx.strokeStyle = "#E0F2FE";
  ctx.lineWidth = 4;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + time;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6);
    ctx.lineTo(Math.cos(a) * r * 1.35, Math.sin(a) * r * 1.35);
    ctx.stroke();
  }
  drawOrb(r * 0.85, time, ["#FFFFFF", "#7DD3FC", "#0369A1"], "125, 211, 252");
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "900 17px system-ui, sans-serif";
  ctx.fillText("❄", 0, 1);
}

function drawMeteor(r, time) {
  // ekor api di atas batu
  for (let i = 5; i >= 1; i--) {
    const wobble = Math.sin(time * 22 + i) * 4;
    circle(wobble, -r * 0.55 * i, r * (1 - i * 0.14), `rgba(249, ${90 + i * 25}, 22, ${0.65 - i * 0.1})`);
  }
  glow(0, 0, r, "249, 115, 22");
  drawRock(r * 0.85);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#FB923C";
  ctx.stroke();
}

function drawMeteorWarning(item) {
  const blink = Math.floor(item.warn * 10) % 2;
  ctx.save();
  ctx.setLineDash([12, 9]);
  ctx.lineWidth = 3;
  ctx.strokeStyle = blink ? "rgba(248, 113, 113, 0.9)" : "rgba(248, 113, 113, 0.45)";
  ctx.beginPath();
  ctx.moveTo(item.x, 50);
  ctx.lineTo(item.x, canvas.height);
  ctx.stroke();
  ctx.fillStyle = blink ? "#FDE047" : "#F87171";
  ctx.font = "900 30px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("⚠", item.x, 56);
  ctx.restore();
}

// Gelembung pelindung dan lapisan beku di sekitar keranjang.
function drawBasketStatus(x) {
  const { y, w } = state.basket;
  const radius = (w * basketSize()) / 2 + 12;
  if (state.freeze > 0) {
    circle(x, y, radius * 0.8, "rgba(186, 230, 253, 0.35)");
    ctx.fillStyle = "#E0F2FE";
    ctx.font = "900 20px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("❄", x - radius * 0.7, y - 20);
    ctx.fillText("❄", x + radius * 0.7, y - 20);
  }
  if (state.shield > 0 && (state.shield > 1 || Math.floor(state.shield * 8) % 2)) { // berkedip saat hampir habis
    circle(x, y - 4, radius, "rgba(52, 211, 153, 0.18)");
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#6EE7B7";
    ctx.stroke();
  }
}

// Bola penghancur: ledakkan semua rintangan yang ada di layar.
function clearObstacles() {
  for (let i = state.items.length - 1; i >= 0; i--) {
    const other = state.items[i];
    if (!OBSTACLES.includes(other.type)) continue;
    state.fx.push({ kind: "fire", x: other.x, y: other.y, age: 0, max: 0.4 });
    state.fx.push({ kind: "ring", x: other.x, y: other.y, age: 0, max: 0.4 });
    spawnParticles(other.x, other.y, "#FDE047", 14, 220);
    other.destroyed = true;
  }
  state.flashColor = "253, 224, 71";
  state.flashAlpha = 0.35;
  state.shake = 0.25;
}

function drawItem(item) {
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const time = state.elapsed + item.x;
  if (item.warn > 0) {
    ctx.restore();
    drawMeteorWarning(item);
    return;
  }
  const sway = Math.sin(time * 4) * 0.18;
  if (item.type === "coin" || item.type === "gold") {
    ctx.scale(0.82 + 0.18 * Math.abs(Math.cos(time * 3)), 1); // efek koin berputar
    drawCoin(item.type === "gold" ? item.radius + 2 : item.radius, item.type === "gold");
  } else if (item.type === "bomb") {
    ctx.rotate(sway);
    drawBomb(item.radius, time);
  } else if (item.type === "rock") {
    ctx.rotate(item.rot);
    drawRock(item.radius);
  } else if (item.type === "shield") {
    drawShieldBall(item.radius, time);
  } else if (item.type === "ice") {
    drawIceMine(item.radius, time);
  } else if (item.type === "meteor") {
    drawMeteor(item.radius, time);
  } else if (item.type === "bolt") {
    drawBoltBall(item.radius, time);
  } else if (item.type === "shrink") {
    drawShrinkBall(item.radius, time);
  } else if (item.type === "clear") {
    drawClearBall(item.radius, time);
  } else if (item.type === "twin") {
    ctx.rotate(sway);
    drawTwinBall(item.radius, time);
  } else {
    const pulse = 1 + Math.sin(time * 8) * 0.08;
    ctx.scale(pulse, pulse);
    drawHeart(item.radius);
  }
  ctx.restore();
}

function drawBasket(x) {
  const { y, w, h, targetX, bounce } = state.basket;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(basketSize(), 1);
  ctx.rotate(Math.max(-0.14, Math.min(0.14, (targetX - state.basket.x) * 0.004))); // miring saat bergerak
  ctx.scale(1 + bounce * 0.5, 1 - bounce * 0.6); // membal saat menangkap

  const top = -h / 2;
  const bottom = h / 2 + 14;
  const body = () => {
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 4, top);
    ctx.lineTo(w / 2 - 4, top);
    ctx.quadraticCurveTo(w / 2 - 10, bottom, w / 2 - 26, bottom);
    ctx.lineTo(-w / 2 + 26, bottom);
    ctx.quadraticCurveTo(-w / 2 + 10, bottom, -w / 2 + 4, top);
    ctx.closePath();
  };
  const wood = ctx.createLinearGradient(0, top, 0, bottom);
  wood.addColorStop(0, "#F2B766");
  wood.addColorStop(1, "#8A4B1F");
  body();
  ctx.fillStyle = wood;
  ctx.fill();

  ctx.save();
  body();
  ctx.clip();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(88, 44, 12, 0.55)";
  for (let i = -w; i < w; i += 14) {
    ctx.beginPath();
    ctx.moveTo(i, top);
    ctx.lineTo(i + 34, bottom);
    ctx.moveTo(i + 34, top);
    ctx.lineTo(i, bottom);
    ctx.stroke();
  }
  ctx.restore();

  ctx.beginPath();
  ctx.roundRect(-w / 2, top - 5, w, 11, 6);
  const rim = ctx.createLinearGradient(0, top - 5, 0, top + 6);
  rim.addColorStop(0, "#FDE68A");
  rim.addColorStop(1, "#B45309");
  ctx.fillStyle = rim;
  ctx.fill();

  ctx.translate(0, 9);
  drawCoin(15, false);
  ctx.restore();
}

// Efek ledakan bom: bola api, gelombang kejut, asap, dan koin tumpah.
function explode(x, y, spilled) {
  state.fx.push({ kind: "fire", x, y, age: 0, max: 0.4 });
  state.fx.push({ kind: "ring", x, y, age: 0, max: 0.55 });
  for (let i = 0; i < 9; i++) {
    state.fx.push({ kind: "smoke", x: x + (Math.random() - 0.5) * 50, y: y + (Math.random() - 0.5) * 30, age: 0, max: 0.6 + Math.random() * 0.5 });
  }
  spawnParticles(x, y, "#F97316", 22, 280);
  spawnParticles(x, y, "#FDE047", 14, 200);
  for (let i = 0; i < Math.min(spilled, 12); i++) {
    state.fx.push({ kind: "coin", x, y, vx: (Math.random() - 0.5) * 360, vy: -200 - Math.random() * 220, age: 0, max: 1.1 });
  }
}

function drawFx(f) {
  const p = f.age / f.max;
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.globalAlpha = Math.max(0, 1 - p);
  if (f.kind === "fire") {
    const r = 20 + p * 60;
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, "#FFFFFF");
    g.addColorStop(0.3, "#FDE047");
    g.addColorStop(0.65, "#F97316");
    g.addColorStop(1, "rgba(220, 38, 38, 0)");
    circle(0, 0, r, g);
  } else if (f.kind === "ring") {
    ctx.beginPath();
    ctx.arc(0, 0, 20 + p * 130, 0, Math.PI * 2);
    ctx.lineWidth = 8 * (1 - p) + 1;
    ctx.strokeStyle = "#FED7AA";
    ctx.stroke();
  } else if (f.kind === "smoke") {
    ctx.globalAlpha *= 0.55;
    circle(0, -p * 40, 10 + p * 22, "#9CA3AF");
  } else {
    drawCoin(9, false);
  }
  ctx.restore();
}

const stars = Array.from({ length: 45 }, () => ({
  x: Math.random() * 480, y: Math.random() * 640, r: 0.6 + Math.random() * 1.4, v: 8 + Math.random() * 22,
}));

function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
  g.addColorStop(0, "#0B1330");
  g.addColorStop(0.6, "#172554");
  g.addColorStop(1, "#1E3A5F");
  ctx.fillStyle = g;
  ctx.fillRect(-20, -20, canvas.width + 40, canvas.height + 40);
  const time = performance.now() / 1000;
  for (const s of stars) {
    circle(s.x, (s.y + time * s.v) % canvas.height, s.r, "rgba(191, 219, 254, 0.45)");
  }
}

function gameOverSound() {
  stopMusic();
  jingle([392, 330, 262, 196], "sawtooth", 0.07);
}

function updateEffects(dt) {
  state.basket.bounce = Math.max(0, state.basket.bounce - dt * 1.2);
  for (let i = state.fx.length - 1; i >= 0; i--) {
    const f = state.fx[i];
    f.age += dt;
    if (f.kind === "coin") {
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vy += 700 * dt;
    }
    if (f.age >= f.max) state.fx.splice(i, 1);
  }
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 320 * dt;
    p.life -= dt;
    if (p.life <= 0) state.particles.splice(i, 1);
  }

  for (let i = state.popups.length - 1; i >= 0; i--) {
    const pop = state.popups[i];
    pop.y -= 48 * dt;
    pop.life -= dt;
    if (pop.life <= 0) state.popups.splice(i, 1);
  }

  state.shake = Math.max(0, state.shake - dt);
  state.flashAlpha = Math.max(0, state.flashAlpha - dt * 1.1);
}

function update(dt) {
  if (state.paused) return;
  updateEffects(dt);
  if (!state.running) return;

  musicTick(state.level);
  // Hitung mundur 3, 2, 1 sebelum tiap ronde. Keranjang sudah bisa digeser.
  const counting = state.countdown > 0;
  if (counting) {
    const before = Math.ceil(state.countdown);
    state.countdown -= dt;
    const after = Math.ceil(state.countdown);
    if (after !== before && before <= 3) playTone(after > 0 ? 660 : 1320, after > 0 ? 0.12 : 0.3, "square", 0.09);
  } else {
    state.elapsed += dt;
    state.timeLeft -= dt;
    if (state.timeLeft <= 0 && state.hp > 0) endRound();
  }

  state.shield = Math.max(0, state.shield - dt);
  state.freeze = Math.max(0, state.freeze - dt);
  state.safe = Math.max(0, state.safe - dt);

  const moveSpeed = state.freeze > 0 ? 460 * FREEZE_SPEED : 460;
  if (state.keys.left) state.basket.targetX -= moveSpeed * dt;
  if (state.keys.right) state.basket.targetX += moveSpeed * dt;

  state.twin = Math.max(0, state.twin - dt);
  state.shrink = Math.max(0, state.shrink - dt);
  const halfW = basketHalfWidth();
  state.basket.targetX = Math.max(halfW, Math.min(canvas.width - halfW, state.basket.targetX));
  let step = (state.basket.targetX - state.basket.x) * Math.min(1, dt * 18);
  if (state.freeze > 0) step = Math.max(-FREEZE_MAX_SPEED * dt, Math.min(FREEZE_MAX_SPEED * dt, step * FREEZE_SPEED));
  state.basket.x += step;

  if (state.countdown <= 0) state.spawnTimer -= dt;
  if (state.countdown <= 0 && state.spawnTimer <= 0) {
    spawnItem();
    state.spawnTimer = spawnInterval(state.level);
  }

  const b = state.basket;
  for (let i = state.items.length - 1; i >= 0; i--) {
    const item = state.items[i];
    if (item.pulled) {
      // Ditarik listrik menuju keranjang terdekat.
      const bx = basketCenters().reduce((a, c) => (Math.abs(c - item.x) < Math.abs(a - item.x) ? c : a));
      const dx = bx - item.x;
      const dy = b.y - item.y;
      const distance = Math.hypot(dx, dy);
      item.pullTime += dt;
      const move = Math.min(distance, (250 + item.pullTime * 1800) * dt);
      if (distance > 0) {
        item.x += (dx / distance) * move;
        item.y += (dy / distance) * move;
      }
    } else if (item.warn > 0) {
      item.warn -= dt;
      continue; // belum jatuh, belum bisa mengenai
    } else item.y += item.vy * dt;
    item.rot += item.vRot * dt;
    // Mulai level 2 bom bergerak zig-zag, makin lebar tiap level.
    if (item.type === "bomb" && item.zig) {
      item.age += dt;
      const wave = (2 / Math.PI) * Math.asin(Math.sin(item.age * 3.2));
      const margin = item.radius + 4;
      item.x = Math.max(margin, Math.min(canvas.width - margin, item.baseX + wave * item.zig));
    }

    const hitX = basketCenters().some((cx) => Math.abs(item.x - cx) < (b.w * basketSize()) / 2 + item.radius * 0.65);
    const hitY = Math.abs(item.y - b.y) < b.h / 2 + item.radius * 0.65;

    if (hitX && hitY && !(state.safe > 0 && HARMFUL.includes(item.type))) {
      if (state.shield > 0 && SHIELD_BLOCKS.includes(item.type)) {
        state.shield = 0; // sekali tahan
        state.fx.push({ kind: "ring", x: item.x, y: item.y, age: 0, max: 0.45 });
        spawnParticles(item.x, item.y, "#6EE7B7", 20, 220);
        spawnPopup(t("blocked"), item.x, item.y - 18, "#A7F3D0");
        playTone(520, 0.25, "triangle", 0.16);
      } else if (item.type === "shield") {
        state.shield = SHIELD_SECONDS;
        jingle([523, 784, 1047], "triangle", 0.1);
        spawnParticles(item.x, item.y, "#6EE7B7", 16, 180);
        spawnPopup(t("shield"), item.x, item.y - 18, "#A7F3D0");
      } else if (item.type === "ice") {
        state.hp -= 10;
        state.freeze = FREEZE_SECONDS;
        state.flashColor = "125, 211, 252";
        state.flashAlpha = 0.35;
        jingle([988, 740, 494], "sine", 0.12);
        spawnParticles(item.x, item.y, "#BAE6FD", 20, 200);
        spawnPopup(`${t("frozen")} -10 HP`, item.x, item.y - 18, "#BAE6FD");
      } else if (item.type === "meteor") {
        const spilled = Math.ceil(state.coins * 0.25);
        state.coins -= spilled;
        state.hp -= 35;
        state.safe = METEOR_SAFE_SECONDS;
        state.shake = 0.45;
        state.flashColor = "249, 115, 22";
        state.flashAlpha = 0.45;
        explode(item.x, item.y, spilled);
        playBoom();
        spawnPopup(spilled > 0 ? `${t("spilled")} -${spilled}!` : "-35 HP!", item.x, item.y - 20, "#FDBA74");
      } else if (item.type === "coin") {
        state.coins += 1;
        state.basket.bounce = 0.18;
        jingle([880, 1319], "triangle", 0.1);
        spawnParticles(item.x, item.y, "#38BDF8", 8, 120);
        spawnPopup("+1", item.x, item.y - 16, "#38BDF8");
      } else if (item.type === "gold") {
        state.coins += 5;
        state.basket.bounce = 0.28;
        state.fx.push({ kind: "ring", x: item.x, y: item.y, age: 0, max: 0.35 });
        jingle([784, 988, 1175, 1568], "sine", 0.12);
        spawnParticles(item.x, item.y, "#FBBF24", 14, 170);
        spawnPopup("+5 GOLD", item.x, item.y - 18, "#FBBF24");
      } else if (item.type === "bolt") {
        for (const other of state.items) {
          const visible = other.y > 0 && other.y < canvas.height;
          if (visible && (other.type === "coin" || other.type === "gold") && !other.pulled) {
            other.pulled = true;
            other.pullTime = 0;
          }
        }
        playZap();
        spawnParticles(item.x, item.y, "#67E8F9", 22, 240);
        spawnPopup(t("magnet"), item.x, item.y - 18, "#A5F3FC");
      } else if (item.type === "shrink") {
        state.shrink = SHRINK_SECONDS;
        jingle([660, 440, 294, 196], "square", 0.07);
        spawnParticles(item.x, item.y, "#FB923C", 18, 180);
        spawnPopup(t("shrink"), item.x, item.y - 18, "#FDBA74");
      } else if (item.type === "clear") {
        clearObstacles();
        playBoom();
        jingle([784, 1047, 1319, 1568], "sine", 0.1);
        spawnPopup(t("clear"), item.x, item.y - 18, "#FDE047");
      } else if (item.type === "twin") {
        state.twin = TWIN_SECONDS;
        jingle([659, 880, 1109, 1319], "square", 0.06);
        spawnParticles(item.x, item.y, "#F0ABFC", 20, 200);
        spawnPopup(t("twin"), item.x, item.y - 18, "#F5D0FE");
      } else if (item.type === "heal") {
        state.hp = Math.min(state.maxHp, state.hp + 20);
        jingle([523, 784], "sine", 0.11);
        spawnParticles(item.x, item.y, "#22C55E", 10, 130);
        spawnPopup("+20 HP", item.x, item.y - 16, "#4ADE80");
      } else if (item.type === "rock") {
        state.hp -= 20;
        state.shake = 0.25;
        state.flashColor = "239, 68, 68";
        state.flashAlpha = 0.28;
        playTone(190, 0.18, "sawtooth", 0.09);
        spawnParticles(item.x, item.y, "#F87171", 12, 160);
        spawnPopup("-20 HP", item.x, item.y - 16, "#F87171");
      } else if (item.type === "bomb") {
        const spilled = Math.ceil(state.coins * 0.5);
        state.coins = Math.max(0, state.coins - spilled);
        state.hp -= 35;
        state.shake = 0.45;
        state.flashColor = "239, 68, 68";
        state.flashAlpha = 0.45;
                explode(item.x, item.y, spilled);
        playBoom();
        spawnPopup(spilled > 0 ? `${t("spilled")} -${spilled}!` : "-35 HP!", item.x, item.y - 20, "#FCA5A5");
      }

      if (state.banked + state.coins > state.best) {
        state.best = state.banked + state.coins;
        saveBest(state.best);
      }
      updateHud();
      state.items.splice(i, 1);
      continue;
    }

    if (item.y - item.radius > canvas.height + 20) {
      state.items.splice(i, 1);
    }
  }

  state.items = state.items.filter((item) => !item.destroyed);

  if (state.hp <= 0) {
    state.running = false;
    gameOverSound();
    finishGame();
  }
}

function render() {
  ctx.save();
  if (state.shake > 0) {
    const mag = state.shake * 30;
    ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
  }
  drawBackground();

  state.items.forEach(drawItem);
  drawZaps();
  // Keranjang berkedip selama kebal.
  if (state.safe > 0 && Math.floor(state.safe * 16) % 2) ctx.globalAlpha = 0.35;
  basketCenters().forEach(drawBasket);
  ctx.globalAlpha = 1;
  basketCenters().forEach(drawBasketStatus);
  if (state.twin > 0) {
    ctx.fillStyle = "#F5D0FE";
    ctx.font = "800 14px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`x2  ${Math.ceil(state.twin)}s`, state.basket.x, state.basket.y - 34);
  }
  state.fx.forEach(drawFx);

  for (const p of state.particles) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;

  for (const pop of state.popups) {
    ctx.globalAlpha = Math.max(0, pop.life);
    ctx.fillStyle = pop.color;
    ctx.font = "800 15px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(pop.text, pop.x, pop.y);
  }
  ctx.globalAlpha = 1;

  drawRound();

  if (state.flashAlpha > 0) {
    ctx.fillStyle = `rgba(${state.flashColor}, ${state.flashAlpha})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  ctx.restore();
}

// ---------- Input ----------
let lastTime = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  update(dt);
  render();
  requestAnimationFrame(loop);
}

// Canvas memakai object-fit: contain, jadi sisi kosong harus diperhitungkan.
function pointerToCanvasX(clientX) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
  const offset = (rect.width - canvas.width * scale) / 2;
  return (clientX - rect.left - offset) / scale;
}

// Sentuhan: geser relatif. Tempel jempol di mana saja, keranjang bergerak sejauh geseran jempol.
const DRAG_SPEED = 1.4;
let drag = null;
// Bisa digeser di area permainan maupun di area jempol di bawahnya.
for (const surface of [canvas, $("thumbPad")]) {
  surface.addEventListener("pointerdown", (e) => {
    if (!state.running || state.paused || drag) return;
    drag = { id: e.pointerId, lastX: pointerToCanvasX(e.clientX) };
    surface.setPointerCapture(e.pointerId);
  });
  surface.addEventListener("pointermove", (e) => {
    if (!state.running || state.paused || drag?.id !== e.pointerId) return;
    const x = pointerToCanvasX(e.clientX);
    const half = basketHalfWidth();
    // Dihitung dari gerakan terakhir, jadi di tepi layar tidak ada jeda saat berbalik arah.
    state.basket.targetX = Math.max(half, Math.min(canvas.width - half, state.basket.targetX + (x - drag.lastX) * DRAG_SPEED));
    drag.lastX = x;
  });
  const endDrag = (e) => { if (drag?.id === e.pointerId) drag = null; };
  surface.addEventListener("pointerup", endDrag);
  surface.addEventListener("pointercancel", endDrag);
  surface.addEventListener("lostpointercapture", endDrag);
}

function onKey(e, pressed) {
  const key = e.key.toLowerCase();
  if (key === "arrowleft" || key === "a") state.keys.left = pressed;
  if (key === "arrowright" || key === "d") state.keys.right = pressed;
}
window.addEventListener("keydown", (e) => onKey(e, true));
window.addEventListener("keyup", (e) => onKey(e, false));

// Selama bermain, menu bawah diganti area geser jempol.
const setPlaying = (on) => document.querySelector(".app").classList.toggle("playing", on);

function setPaused(paused) {
  if (!state.running) return;
  if (!paused) unlockAudio();
  state.paused = paused;
  if (paused) stopMusic();
  else showTab("play");
  setPlaying(!paused);
  $("pauseBtn").textContent = t(paused ? "resume" : "pause");
}
// Jeda otomatis saat aplikasi diminimalkan.
document.addEventListener("visibilitychange", () => { if (document.hidden) setPaused(true); });

$("pauseBtn").addEventListener("click", () => setPaused(!state.paused));
$("soundBtn").addEventListener("click", () => {
  $("soundBtn").textContent = toggleSound() ? "🔊" : "🔇";
});
$("startBtn").addEventListener("click", resetGame);
$("restartBtn").addEventListener("click", resetGame);
// Kembali ke halaman utama.
$("menuBtn").addEventListener("click", () => {
  $("gameOverOverlay").classList.add("hidden");
  $("startOverlay").classList.remove("hidden");
  document.querySelector(".app").classList.add("home");
  state.items = [];
});
for (const button of document.querySelectorAll("[data-panel]")) {
  button.addEventListener("click", () => { $(button.dataset.panel).hidden = false; });
}
for (const button of document.querySelectorAll(".sheet .close")) {
  button.addEventListener("click", () => { button.closest(".sheet").hidden = true; });
}
$("loginBtn").addEventListener("click", signIn);
$("refreshBtn").addEventListener("click", refreshBalance);
document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
$("ticketChip").addEventListener("click", () => showTab("exchange"));
$("buyBtn").addEventListener("click", buyTickets);
$("checkBtn").addEventListener("click", checkPayment);
$("payClose").addEventListener("click", () => { $("payOverlay").hidden = true; });
$("nickBtn").addEventListener("click", saveNickname);
document.querySelectorAll(".claim").forEach((b) => b.addEventListener("click", claim));

document.documentElement.lang = lang;
for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
$("nickInput").placeholder = t("nickPlaceholder");
$("txInput").placeholder = t("txPlaceholder");
updateHud();
requestAnimationFrame(loop);
initWorld();
