# Review kesiapan World App: VOSIL Catch

Acuan: https://docs.world.org/mini-apps/guidelines/app-guidelines (diperiksa 1 Januari 2027). Aturan bisa berubah, cek lagi sebelum submit.

## Temuan pada kode rangka dan perbaikannya
| Temuan | Perbaikan |
|---|---|
| Coin hanya dihitung di browser, mudah dimanipulasi | Skor dicatat server: sesi sekali pakai, cek kewajaran per ronde (tanpa batas harian per pemain) |
| "Klaim $VOS (Demo)" dan "Earn $VOS" menjanjikan token yang belum ada | Diganti "Poin VOS" tanpa nilai uang (penilaian saya, bukan aturan tertulis) |
| Footer di bawah game (pedoman menyarankan tanpa footer) | Dihapus, layout layar penuh `100dvh` |
| Canvas gepeng pada layar pendek | Rasio dijaga, posisi sentuh disesuaikan |
| Hanya bahasa Indonesia | Indonesia, Inggris, Thai, Spanyol (Argentina) |
| Efek membeku saat Game Over | Efek tetap berjalan |
| Tidak jeda saat app diminimalkan | Jeda otomatis |

## Checklist pedoman
- [x] Tampilan mobile-first, tanpa footer, sidebar, atau hamburger menu
- [x] Nama tidak memakai "official" dan tidak memakai logo World
- [x] Ikon persegi dengan latar bukan putih
- [x] Content card 345x240 (3x), tanpa teks, 94 px bawah bebas detail penting
- [x] Login Wallet Auth, diverifikasi di backend; tampil username, bukan alamat wallet
- [x] Tidak ada pre-sale token atau membership penambah hasil
- [x] Hadiah bergantung pada keterampilan. Benda jatuh secara acak, jadi jelaskan ke reviewer bahwa skor ditentukan gerakan pemain
- [ ] Diuji di World App asli (Android dan iOS): login, suara, sentuhan
- [ ] Waktu muat awal maksimal 2-3 detik di jaringan HP
- [x] Spanyol dan Thai
- [ ] Bahasa prioritas lain: Jepang, Korea, Portugis
- [ ] Isi nama pengelola dan email di `public/legal.js` (teks Privasi dan Ketentuan sudah ada)
- [ ] App ID dan database D1 diisi

## Risiko yang masih ada
- Tiket berbayar (10 VOS) bersama hadiah VOS bisa dinilai "akses berbayar yang menaikkan hasil finansial", yang dilarang. Untuk submit, set `TICKETS_ENABLED` ke `"false"`.
- Anti-curang hanya dasar. Bot atau request palsu yang "wajar" tetap bisa lolos; pembatasnya hanya anggaran dan saldo dompet hadiah.
- Satu orang bisa memakai banyak wallet. Sebelum ada hadiah bernilai, tambahkan verifikasi World ID (IDKit).
- Jika Poin VOS nanti dijadikan token atau hadiah bernilai, minta nasihat hukum dan cek ulang pedoman.
