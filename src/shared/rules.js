// Aturan yang dipakai bersama oleh game (browser) dan server (Worker).
export const ROUND_SECONDS = 60; // satu level = bertahan satu ronde
export const MAX_ROUNDS = 60;
export const DAILY_POINT_CAP = 5000; // coin per pemain per hari (= 5 VOS)
export const COINS_PER_VOS_POINT = 1000;

export const spawnInterval = (level) => Math.max(0.28, 0.85 - (level - 1) * 0.09);

// Batas atas koin yang masuk akal dalam satu ronde (anti-curang dasar).
export const maxRoundCoins = (level, seconds) => Math.ceil((seconds / spawnInterval(level) + 1) * 2.5) + 15;

// Nama pemain: 3-16 huruf, angka, spasi, atau garis bawah. Nama yang terkesan resmi ditolak.
export function cleanNickname(input) {
  const name = String(input ?? "").trim().replace(/\s+/g, " ");
  if (!/^[A-Za-z0-9_ ]{3,16}$/.test(name)) return null;
  if (/admin|official|moderator|support|^player/i.test(name)) return null;
  return name;
}
