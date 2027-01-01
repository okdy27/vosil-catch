// Menambah pengaturan tiket ke wrangler.jsonc tanpa mengubah pengaturan lain.
import { readFileSync, writeFileSync } from "node:fs";

const text = readFileSync("wrangler.jsonc", "utf8");
if (text.includes("TICKETS_ENABLED")) {
  console.log("Pengaturan tiket sudah ada.");
} else {
  const added = text.replace(/"TOTAL_BUDGET_VOS"\s*:\s*"[^"]*"/, (line) => `${line},
    "TICKETS_ENABLED": "false", // ubah ke "true" setelah siap
    "TICKET_WALLET": "",        // ALAMAT dompet hadiah (bukan private key)
    "TICKET_PRICE_VOS": "10",
    "TICKET_PLAYS": "5",
    "FREE_PLAYS": "3"`);
  if (added === text) throw new Error("Jalankan dulu scripts/pasang-hadiah.mjs");
  writeFileSync("wrangler.jsonc", added);
  console.log("wrangler.jsonc diperbarui.");
}
