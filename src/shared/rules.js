// Aturan yang dipakai bersama oleh game (browser) dan server (Worker).
export const LEVEL_SECONDS = 15;
export const DAILY_POINT_CAP = 500;
export const COINS_PER_VOS_POINT = 1000;

export const levelAt = (seconds) => 1 + Math.floor(seconds / LEVEL_SECONDS);
export const spawnInterval = (level) => Math.max(0.28, 0.85 - (level - 1) * 0.06);

// Batas atas koin yang masuk akal untuk lama bermain tertentu (anti-curang dasar).
export function maxPlausibleCoins(seconds) {
  let t = 0;
  let spawns = 0;
  while (t <= seconds) {
    spawns++;
    t += spawnInterval(levelAt(t));
  }
  return Math.ceil(spawns * 2.5) + 15;
}

// Nama pemain: 3-16 huruf, angka, spasi, atau garis bawah. Nama yang terkesan resmi ditolak.
export function cleanNickname(input) {
  const name = String(input ?? "").trim().replace(/\s+/g, " ");
  if (!/^[A-Za-z0-9_ ]{3,16}$/.test(name)) return null;
  if (/admin|official|moderator|support|^player/i.test(name)) return null;
  return name;
}
