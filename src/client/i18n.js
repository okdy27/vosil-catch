const dict = {
  id: {
    tagline: "Tangkap koin VOSIL yang berjatuhan, makin lama makin kencang.",
    rate: "100 Coin = 1.00 Poin VOS", coins: "Coin", points: "Poin VOS", level: "Level", best: "Rekor",
    hp: "HP Keranjang", gold: "Gold", bomb: "Bom", rock: "Batu", heal: "Pulih",
    play: "Mulai Bermain", guest: "Main sebagai tamu", login: "Masuk dengan World App", again: "Main Lagi",
    pause: "Jeda", resume: "Lanjut", over: "Game Over", overSub: "Keranjang kehabisan HP.",
    saving: "Menyimpan skor…", saved: "+{awarded} coin tercatat. Total: {points} Poin VOS.",
    failed: "Skor gagal disimpan.", guestNote: "Mode tamu: skor tidak disimpan di server.",
    loggedIn: "Halo, {name}! Total: {points} Poin VOS.", loginFailed: "Gagal masuk. Coba lagi.",
    notice: "Poin VOS hanya poin dalam game, belum merupakan token dan tidak punya nilai uang.",
    spilled: "TUMPAH", privacy: "Privasi", terms: "Ketentuan",
  },
  en: {
    tagline: "Catch the falling VOSIL coins. They get faster over time.",
    rate: "100 Coins = 1.00 VOS Point", coins: "Coins", points: "VOS Points", level: "Level", best: "Best",
    hp: "Basket HP", gold: "Gold", bomb: "Bomb", rock: "Rock", heal: "Heal",
    play: "Play", guest: "Play as guest", login: "Sign in with World App", again: "Play again",
    pause: "Pause", resume: "Resume", over: "Game Over", overSub: "Your basket ran out of HP.",
    saving: "Saving score…", saved: "+{awarded} coins recorded. Total: {points} VOS Points.",
    failed: "Could not save your score.", guestNote: "Guest mode: scores are not saved.",
    loggedIn: "Hi, {name}! Total: {points} VOS Points.", loginFailed: "Sign-in failed. Try again.",
    notice: "VOS Points are in-game points only. They are not a token and have no monetary value.",
    spilled: "SPILLED", privacy: "Privacy", terms: "Terms",
  },
};

export const lang = (navigator.languages?.[0] || navigator.language || "en").startsWith("id") ? "id" : "en";
export const t = (key, vars = {}) =>
  dict[lang][key].replace(/\{(\w+)\}/g, (_, name) => vars[name]);
