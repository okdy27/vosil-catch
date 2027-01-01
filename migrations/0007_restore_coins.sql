-- Kembalikan coin yang sebelumnya terpotong batas harian 500.
UPDATE runs SET awarded = coins WHERE coins > awarded;
