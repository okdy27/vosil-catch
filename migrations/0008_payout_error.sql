-- Alasan terakhir sebuah klaim belum terkirim, ditampilkan di halaman admin.
ALTER TABLE payouts ADD COLUMN error TEXT;
