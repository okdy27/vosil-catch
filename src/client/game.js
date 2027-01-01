import { MiniKit } from "@worldcoin/minikit-js";
import { levelAt, spawnInterval, COINS_PER_VOS_POINT } from "../shared/rules.js";
import { t, lang } from "./i18n.js";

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

let audioCtx = null;
let soundEnabled = true;

function playTone(freq, duration, type = "sine", gainVal = 0.08) {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = gainVal;
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch (_) {}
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
    targetX: canvas.width / 2
  },
  items: [],
  particles: [],
  popups: [],
  keys: { left: false, right: false }
};

// ---------- Tampilan ----------
let signedIn = false;
let runId = null;
let starting = false;

function updateHud() {
  $("coinHud").textContent = state.coins;
  $("vosHud").textContent = (state.coins / COINS_PER_VOS_POINT).toFixed(2);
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
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return res.json();
}

async function resetGame() {
  if (starting) return;
  starting = true;
  runId = null;
  if (signedIn) {
    try { ({ runId } = await api("/api/run/start", {})); } catch {}
  }
  Object.assign(state, {
    running: true, paused: false, coins: 0, hp: 100, elapsed: 0, level: 1,
    spawnTimer: 0, shake: 0, flashAlpha: 0, items: [], particles: [], popups: [],
  });
  state.basket.x = state.basket.targetX = canvas.width / 2;
  $("pauseBtn").textContent = t("pause");
  $("startOverlay").classList.add("hidden");
  $("gameOverOverlay").classList.add("hidden");
  updateHud();
  starting = false;
}

async function finishGame() {
  state.keys.left = state.keys.right = false;
  $("finalCoins").textContent = state.coins;
  $("finalVos").textContent = (state.coins / COINS_PER_VOS_POINT).toFixed(2);
  $("gameOverOverlay").classList.remove("hidden");
  const status = $("saveStatus");
  if (!runId) {
    status.textContent = signedIn ? t("failed") : t("guestNote");
    return;
  }
  status.textContent = t("saving");
  try {
    const result = await api("/api/run/finish", { runId, coins: state.coins, playSeconds: state.elapsed });
    status.textContent = t("saved", { awarded: result.awarded, points: (result.points / COINS_PER_VOS_POINT).toFixed(2) });
  } catch {
    status.textContent = t("failed");
  }
}

// ---------- World App ----------
async function signIn() {
  $("loginBtn").disabled = true;
  try {
    const { nonce } = await api("/api/nonce");
    const result = await MiniKit.walletAuth({ nonce, statement: "Sign in to VOSIL Catch" });
    const { points } = await api("/api/login", { payload: result.data, nonce });
    signedIn = true;
    $("loginStatus").textContent = t("loggedIn", {
      name: MiniKit.user?.username || "player",
      points: (points / COINS_PER_VOS_POINT).toFixed(2),
    });
    $("loginBtn").hidden = true;
    $("startBtn").textContent = t("play");
  } catch {
    $("loginStatus").textContent = t("loginFailed");
    $("loginBtn").disabled = false;
  }
}

async function initWorld() {
  try {
    const { appId } = await api("/api/config");
    MiniKit.install(appId || undefined);
  } catch {}
  if (MiniKit.isInstalled()) $("loginBtn").hidden = false;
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
  const speedScale = 1 + (state.level - 1) * 0.16;
  const baseSpeed = (115 + Math.random() * 65) * speedScale;
  const roll = Math.random();

  let type = "coin";
  if (roll > 0.94) type = "heal";
  else if (roll > 0.78) type = "bomb";
  else if (roll > 0.62) type = "rock";
  else if (roll > 0.50) type = "gold";

  const radius = type === "bomb" ? 22 : type === "rock" ? 20 : 21;
  const x = radius + 16 + Math.random() * (canvas.width - (radius + 16) * 2);

  state.items.push({
    type,
    x,
    y: -radius - 10,
    vy: baseSpeed,
    radius,
    rot: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 3.5
  });
}

function drawVosilLogo(cx, cy, r, strokeColor = "#111827", fillCoin = "#FFFFFF") {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = fillCoin;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = strokeColor;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.45, r * 0.74, 0, 0, Math.PI * 2);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(1.8, r * 0.11);
  ctx.stroke();

  const h = r * 0.68;
  const w = r * 0.34;
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.lineTo(w, -h * 0.55);
  ctx.lineTo(-w, -h * 0.15);
  ctx.lineTo(w, h * 0.25);
  ctx.lineTo(-w, h * 0.65);
  ctx.lineTo(0, h);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(2.2, r * 0.16);
  ctx.lineJoin = "miter";
  ctx.stroke();
  ctx.restore();
}

function drawBasket() {
  const { x, y, w, h } = state.basket;
  ctx.save();
  ctx.translate(x, y);

  const grad = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  grad.addColorStop(0, "#38BDF8");
  grad.addColorStop(1, "#0284C7");

  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, [8, 8, 18, 18]);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#E0F2FE";
  ctx.stroke();

  ctx.fillStyle = "#081018";
  ctx.font = "700 12px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("VOSIL", 0, 1);
  ctx.restore();
}

function drawItem(item) {
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(item.rot);

  if (item.type === "coin") {
    drawVosilLogo(0, 0, item.radius, "#0F172A", "#F8FAFC");
  } else if (item.type === "gold") {
    drawVosilLogo(0, 0, item.radius + 2, "#78350F", "#FBBF24");
  } else if (item.type === "heal") {
    ctx.beginPath();
    ctx.arc(0, 0, item.radius * 0.85, 0, Math.PI * 2);
    ctx.fillStyle = "#16A34A";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 16px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("+", 0, 1);
  } else if (item.type === "rock") {
    ctx.beginPath();
    ctx.arc(0, 0, item.radius * 0.9, 0, Math.PI * 2);
    ctx.fillStyle = "#7F1D1D";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#F87171";
    ctx.stroke();
    ctx.fillStyle = "#FECACA";
    ctx.font = "700 13px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("-HP", 0, 1);
  } else if (item.type === "bomb") {
    ctx.beginPath();
    ctx.arc(0, 0, item.radius, 0, Math.PI * 2);
    ctx.fillStyle = "#111827";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#EF4444";
    ctx.stroke();

    // Sumbu bom
    ctx.beginPath();
    ctx.moveTo(0, -item.radius);
    ctx.lineTo(8, -item.radius - 9);
    ctx.strokeStyle = "#F59E0B";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = "#FCA5A5";
    ctx.font = "800 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("50%", 0, 1);
  }
  ctx.restore();
}

function updateEffects(dt) {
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

  state.elapsed += dt;
  state.level = levelAt(state.elapsed);

  const moveSpeed = 460;
  if (state.keys.left) state.basket.targetX -= moveSpeed * dt;
  if (state.keys.right) state.basket.targetX += moveSpeed * dt;

  const halfW = state.basket.w / 2 + 6;
  state.basket.targetX = Math.max(halfW, Math.min(canvas.width - halfW, state.basket.targetX));
  state.basket.x += (state.basket.targetX - state.basket.x) * Math.min(1, dt * 18);

  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0) {
    spawnItem();
    state.spawnTimer = spawnInterval(state.level);
  }

  const b = state.basket;
  for (let i = state.items.length - 1; i >= 0; i--) {
    const item = state.items[i];
    item.y += item.vy * dt;
    item.rot += item.vRot * dt;

    const hitX = Math.abs(item.x - b.x) < b.w / 2 + item.radius * 0.65;
    const hitY = Math.abs(item.y - b.y) < b.h / 2 + item.radius * 0.65;

    if (hitX && hitY) {
      if (item.type === "coin") {
        state.coins += 1;
        playTone(720, 0.09, "triangle", 0.07);
        spawnParticles(item.x, item.y, "#38BDF8", 8, 120);
        spawnPopup("+1", item.x, item.y - 16, "#38BDF8");
      } else if (item.type === "gold") {
        state.coins += 5;
        playTone(980, 0.14, "sine", 0.09);
        spawnParticles(item.x, item.y, "#FBBF24", 14, 170);
        spawnPopup("+5 GOLD", item.x, item.y - 18, "#FBBF24");
      } else if (item.type === "heal") {
        state.hp = Math.min(state.maxHp, state.hp + 20);
        playTone(540, 0.14, "sine", 0.08);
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
        playTone(110, 0.32, "sawtooth", 0.14);
        spawnParticles(item.x, item.y, "#EF4444", 24, 240);
        spawnPopup(spilled > 0 ? `${t("spilled")} -${spilled}!` : "-35 HP!", item.x, item.y - 20, "#FCA5A5");
      }

      if (state.coins > state.best) {
        state.best = state.coins;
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

  if (state.hp <= 0) {
    state.running = false;
    finishGame();
  }
}

function render() {
  ctx.save();
  if (state.shake > 0) {
    const mag = state.shake * 22;
    ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
  }

  ctx.fillStyle = "#14161C";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Grid halus
  ctx.strokeStyle = "rgba(255,255,255,0.03)";
  ctx.lineWidth = 1;
  for (let x = 0; x < canvas.width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }

  state.items.forEach(drawItem);
  drawBasket();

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

function onPointer(e) {
  if (!state.running || state.paused) return;
  state.basket.targetX = pointerToCanvasX(e.clientX);
}
canvas.addEventListener("pointermove", onPointer);
canvas.addEventListener("pointerdown", onPointer);

function onKey(e, pressed) {
  const key = e.key.toLowerCase();
  if (key === "arrowleft" || key === "a") state.keys.left = pressed;
  if (key === "arrowright" || key === "d") state.keys.right = pressed;
}
window.addEventListener("keydown", (e) => onKey(e, true));
window.addEventListener("keyup", (e) => onKey(e, false));

function setPaused(paused) {
  if (!state.running) return;
  state.paused = paused;
  $("pauseBtn").textContent = t(paused ? "resume" : "pause");
}
// Jeda otomatis saat aplikasi diminimalkan.
document.addEventListener("visibilitychange", () => { if (document.hidden) setPaused(true); });

$("pauseBtn").addEventListener("click", () => setPaused(!state.paused));
$("soundBtn").addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  $("soundBtn").textContent = soundEnabled ? "🔊" : "🔇";
});
$("startBtn").addEventListener("click", resetGame);
$("restartBtn").addEventListener("click", resetGame);
$("loginBtn").addEventListener("click", signIn);

document.documentElement.lang = lang;
for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
updateHud();
requestAnimationFrame(loop);
initWorld();
