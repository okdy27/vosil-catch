// Semua suara dibuat dengan Web Audio, tanpa file dan tanpa lisensi musik.
let ctx = null;
let enabled = true;
let sfx = null; // jalur efek suara
let music = null; // jalur musik, volumenya diturunkan sesaat saat ada efek

const MUSIC_VOLUME = 1; // naikkan atau turunkan musik latar di sini
const MUSIC_TARGET = 0.22; // kekerasan rata-rata yang dituju untuk file musik apa pun
const SFX_VOLUME = 2.2;
const TENSE_LEVEL = 15;

// Musik latar milik sendiri, ditaruh di public/audio/.
const tracks = {
  calm: { url: "/audio/musik.mp3", buffer: null, offset: 0 },
  tense: { url: "/audio/musik-tegang.mp3", buffer: null, offset: 0 }, // opsional
};
let current = null; // lagu yang sedang berbunyi
let loading = false;
let master = null;

// File musik yang direkam pelan otomatis dikeraskan (maksimal 8x).
function loudnessGain(buffer) {
  const data = buffer.getChannelData(0);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 50) {
    sum += data[i] * data[i];
    count++;
  }
  const rms = Math.sqrt(sum / count);
  return rms > 0 ? Math.min(8, Math.max(0.5, MUSIC_TARGET / rms)) : 1;
}

async function loadTracks() {
  if (loading || !ctx) return;
  loading = true;
  for (const track of Object.values(tracks)) {
    if (track.buffer) continue;
    try {
      const res = await fetch(track.url);
      if (res.ok) {
        track.buffer = await ctx.decodeAudioData(await res.arrayBuffer());
        track.gain = loudnessGain(track.buffer);
      }
      else console.warn("musik tidak ditemukan", track.url, res.status);
    } catch (err) {
      console.warn("musik gagal dimuat", track.url, err);
    }
  }
  loading = false; // yang gagal dicoba lagi pada sentuhan berikutnya
}

// Browser HP hanya mengizinkan suara setelah layar disentuh, jadi panggil dari tombol.
export function unlockAudio() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      // Kompresor menjaga campuran suara tetap jelas dan tidak pecah.
      master = ctx.createDynamicsCompressor();
      master.threshold.value = -12;
      master.ratio.value = 4;
      master.attack.value = 0.003;
      master.release.value = 0.2;
      master.connect(ctx.destination);
      sfx = ctx.createGain();
      sfx.gain.value = SFX_VOLUME;
      sfx.connect(master);
      music = ctx.createGain();
      music.gain.value = MUSIC_VOLUME;
      music.connect(master);
    }
    if (ctx.state !== "running") ctx.resume();
    loadTracks();
  } catch {}
}

const ready = () => enabled && ctx && ctx.state === "running";

// Kecilkan musik sebentar supaya efek suara terdengar jelas.
function duck(level, seconds) {
  const t = ctx.currentTime;
  music.gain.cancelScheduledValues(t);
  music.gain.setTargetAtTime(MUSIC_VOLUME * level, t, 0.02);
  music.gain.setTargetAtTime(MUSIC_VOLUME, t + seconds, 0.25);
}

export function toggleSound() {
  enabled = !enabled;
  if (enabled) unlockAudio();
  else stopMusic();
  return enabled;
}

export function playTone(freq, duration, type = "sine", volume = 0.08, delay = 0) {
  if (!ready()) return;
  duck(0.75, 0.1);
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
  osc.connect(gain).connect(sfx);
  osc.start(start);
  osc.stop(start + duration);
}

export function jingle(notes, type = "triangle", volume = 0.09) {
  // Saat lagu latar berbunyi, nada melodi akan berbenturan dengannya: pakai bunyi "klik" tanpa nada.
  if (current) {
    if (!ready()) return;
    duck(0.75, 0.1);
    noise(0.09, "bandpass", notes[notes.length - 1] * 2, volume * 7);
    return;
  }
  notes.forEach((n, i) => playTone(n, 0.16, type, volume, i * 0.09));
}

// Derau acak yang disaring, dipakai untuk ledakan dan listrik.
function noise(seconds, filterType, frequency, volume, crackle) {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let on = 1;
  for (let i = 0; i < data.length; i++) {
    if (crackle && i % 500 === 0) on = Math.random() > 0.45 ? 1 : 0.1; // putus-putus seperti percikan
    data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2 * on;
  }
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  filter.type = filterType;
  filter.frequency.value = frequency;
  gain.gain.value = volume;
  source.buffer = buffer;
  source.connect(filter).connect(gain).connect(sfx);
  source.start();
}

export function playBoom() {
  if (!ready()) return;
  playTone(70, 0.6, "sine", 0.35);
  noise(0.6, "lowpass", 900, 0.9);
  duck(0.4, 0.7);
}

// Suara listrik: dengung bergetar ditambah percikan.
export function playZap() {
  if (!ready()) return;
  noise(0.9, "highpass", 2200, 0.5, true);
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sawtooth";
  for (let i = 0; i < 18; i++) osc.frequency.setValueAtTime(90 + Math.random() * 900, t + i * 0.045);
  gain.gain.setValueAtTime(0.1, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.85);
  osc.connect(gain).connect(sfx);
  osc.start(t);
  osc.stop(t + 0.85);
  duck(0.45, 0.8);
}

// ---------- Musik latar ----------
function fadeOut(playing, seconds) {
  const t = ctx.currentTime;
  const { source, gain, track } = playing;
  track.offset = (playing.offset + (t - playing.startedAt) * source.playbackRate.value) % track.buffer.duration;
  gain.gain.cancelScheduledValues(t);
  gain.gain.setValueAtTime(gain.gain.value, t);
  gain.gain.linearRampToValueAtTime(0, t + seconds);
  source.stop(t + seconds);
}

function fadeIn(track, seconds) {
  const t = ctx.currentTime;
  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  source.buffer = track.buffer;
  source.loop = true; // loop tanpa jeda
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(track.gain ?? 1, t + seconds);
  source.connect(gain).connect(music);
  source.start(t, track.offset);
  return { source, gain, track, startedAt: t, offset: track.offset, fast: false };
}

export function stopMusic() {
  if (!current) return;
  fadeOut(current, 0.4);
  current = null;
}

// Permainan baru: lagu mulai dari awal.
export function resetMusic() {
  stopMusic();
  tracks.calm.offset = tracks.tense.offset = 0;
}

// Dipanggil tiap frame selama bermain.
export function musicTick(level) {
  if (!ready()) return;
  const isTense = level >= TENSE_LEVEL;
  const track = isTense && tracks.tense.buffer ? tracks.tense : tracks.calm;
  if (!track.buffer) return;
  if (current?.track !== track) {
    const switching = Boolean(current);
    if (switching) fadeOut(current, 2.5); // transisi silang yang halus
    current = fadeIn(track, switching ? 2.5 : 0.8);
  }
  // Tanpa file tegang, lagu utama dipercepat perlahan mulai level 15.
  if (isTense && track === tracks.calm && !current.fast) {
    current.fast = true;
    current.source.playbackRate.setTargetAtTime(1.12, ctx.currentTime, 1);
  }
}
