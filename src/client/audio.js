// Semua suara dibuat dengan Web Audio, tanpa file dan tanpa lisensi musik.
let ctx = null;
let enabled = true;
let step = 0;
let nextTime = 0;

// Browser HP hanya mengizinkan suara setelah layar disentuh, jadi panggil dari tombol.
export function unlockAudio() {
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== "running") ctx.resume();
  } catch {}
}

export function toggleSound() {
  enabled = !enabled;
  if (enabled) unlockAudio();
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

// Musik latar: ceria di level 1-2, tegang mulai level 3, makin cepat tiap level.
const HAPPY = { lead: [523, 659, 784, 659, 880, 784, 659, 587, 523, 659, 784, 1047, 880, 784, 659, 587], bass: [131, 175, 196, 131] };
const TENSE = { lead: [440, 523, 440, 659, 440, 523, 622, 587, 440, 523, 440, 698, 659, 622, 587, 523], bass: [110, 110, 104, 98] };

// Dipanggil tiap frame selama bermain. Saat jeda atau selesai, musik otomatis berhenti.
export function musicTick(level) {
  if (!enabled || !ctx || ctx.state !== "running") return;
  const song = level >= 3 ? TENSE : HAPPY;
  const length = 60 / Math.min(176, 112 + (level - 1) * 10) / 2; // not 1/8
  if (nextTime < ctx.currentTime) nextTime = ctx.currentTime;
  while (nextTime < ctx.currentTime + 0.1) {
    const delay = nextTime - ctx.currentTime;
    const i = step % 16;
    playTone(song.lead[i], length * 0.9, level >= 3 ? "square" : "triangle", level >= 3 ? 0.022 : 0.04, delay);
    if (i % 2 === 0) playTone(song.bass[Math.floor(i / 4)], length * 1.6, "triangle", 0.07, delay);
    if (level >= 5) playTone(55, 0.08, "sine", 0.1, delay); // detak jantung
    nextTime += length;
    step++;
  }
}
