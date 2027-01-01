# VOSIL Catch

Game tangkap koin untuk World App (Mini App). Server: Cloudflare Workers + D1.

## Struktur
| Lokasi | Isi |
|---|---|
| `src/client/` | Game dan integrasi MiniKit (`public/app.js` dibuat otomatis dari sini) |
| `src/worker.js` | API: login wallet, sesi permainan, penyimpanan skor |
| `src/shared/rules.js` | Aturan game dan batas anti-curang |
| `public/` | HTML, CSS, ikon, draft Privasi dan Ketentuan |
| `migrations/` | Skema database D1 |
| `REVIEW.md` | Review kesiapan World App |

## 1. Jalankan di VS Code
Pasang Node.js 22 atau lebih baru, buka folder ini, lalu di terminal:

    npm install
    npm run dev

Buka http://localhost:8787. Di browser biasa game berjalan sebagai tamu. Login hanya muncul di World App.

## 2. GitHub
Buat repository kosong bernama `vosil-catch` di github.com, lalu:

    git init -b main        # lewati jika folder .git sudah ada
    git add .
    git commit -m "Versi awal VOSIL Catch"
    git remote add origin https://github.com/USERNAME/vosil-catch.git
    git push -u origin main

Untuk setiap perbaikan:

    git switch -c fix/nama-perbaikan
    # ubah kode, lalu: npm test
    git commit -am "Jelaskan perbaikannya"
    git push -u origin HEAD    # buka Pull Request, lalu merge

## 3. Cloudflare
    npx wrangler login
    npx wrangler d1 create vosil-catch

Salin `database_id` yang muncul ke `wrangler.jsonc`, lalu:

    npm run deploy

Hasilnya alamat `https://vosil-catch.<akun>.workers.dev`.

## 4. World App
1. Daftarkan app di https://developer.world.org dengan URL hasil deploy.
2. Salin App ID ke `APP_ID` di `wrangler.jsonc`, lalu `npm run deploy` lagi.
3. Uji di HP dengan World App (QR code dari Developer Portal).
4. Unggah `public/icon.png` dan `assets/content-card.png`.
