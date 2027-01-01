// Semua suara dibuat dengan Web Audio, tanpa file dan tanpa lisensi musik.
let ctx = null;
let enabled = true;
// Musik latar milik sendiri, ditaruh di public/audio/.
const calm = new Audio("/audio/musik.mp3");
const tense = new Audio("/audio/musik-tegang.mp3"); // opsional, dipakai mulai level 3
let tenseMissing = false;
let primed = false;
tense.addEventListener("error", () => { tenseMissing = true; });
for (const track of [calm, tense]) {
  track.loop = true;
  track.volume = 0.45;
}

// Browser HP hanya mengizinkan suara setelah layar disentuh, jadi panggil dari tombol.
export function unlockAudio() {
  if (!primed) {
    primed = true;
    for (const track of [calm, tense]) {
      track.muted = true;
      track.play().then(() => { track.pause(); track.muted = false; })
        .catch(() => { track.muted = false; primed = false; });
    }
  }
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== "running") ctx.resume();
  } catch {}
}

export function toggleSound() {
  enabled = !enabled;
  if (enabled) unlockAudio();
  else stopMusic();
  return enabled;
}

export function playTone(freq, duration, type = "sine", volume = 0.08, delay = 0) {
  if (!enabled || !ctx || ctx.state !== "running") return;
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration);
}

export const jingle = (notes, type = "triangle", volume = 0.09) =>
  notes.forEach((n, i) => playTone(n, 0.16, type, volume, i * 0.09));

// Ledakan dari derau acak.
export function playBoom() {
  playTone(70, 0.5, "sine", 0.3);
  if (!enabled || !ctx || ctx.state !== "running") return;
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.45), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 900;
  source.buffer = buffer;
  source.connect(filter).connect(ctx.destination);
  source.start();
}

export function stopMusic() {
  calm.pause();
  tense.pause();
}

// Dipanggil tiap frame selama bermain.
export function musicTick(level) {
  if (!enabled) return;
  const track = level >= 3 && !tenseMissing ? tense : calm;
  (track === calm ? tense : calm).pause();
  // Tanpa file tegang, musik utama dipercepat sedikit tiap level.
  track.playbackRate = track === calm ? Math.min(1.25, 1 + Math.max(0, level - 2) * 0.06) : 1;
  if (track.paused && !track.muted) track.play().catch(() => {});
}
