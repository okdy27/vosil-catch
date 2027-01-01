// Menambah pengaturan hadiah ke wrangler.jsonc tanpa mengubah ID database atau APP_ID.
import { readFileSync, writeFileSync } from "node:fs";

let text = readFileSync("wrangler.jsonc", "utf8");
if (text.includes("REWARDS_ENABLED")) {
  console.log("Pengaturan hadiah sudah ada.");
} else {
  const added = text.replace(/"vars"\s*:\s*\{\s*("APP_ID"\s*:\s*"[^"]*")\s*\},/, (_, appId) =>
    `"vars": {
    ${appId},
    "REWARDS_ENABLED": "false", // ubah ke "true" setelah hot wallet siap
    "TOKEN_ADDRESS": "0x37187dbEBC6778EA23ba9d37eB0Aac8990504544",
    "DAILY_BUDGET_VOS": "5000",
    "TOTAL_BUDGET_VOS": "1000000"
  },
  "triggers": { "crons": ["* * * * *"] },`);
  if (added === text) throw new Error("Baris \"vars\" tidak dikenali, wrangler.jsonc tidak diubah.");
  writeFileSync("wrangler.jsonc", added);
  console.log("wrangler.jsonc diperbarui.");
}
