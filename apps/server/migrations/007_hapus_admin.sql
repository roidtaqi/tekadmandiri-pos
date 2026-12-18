-- Akun admin yang dihapus pemilik. Baris tetap ada supaya riwayat (shift, ajuan harga, log) tetap bernama;
-- is_active = FALSE membuatnya tidak bisa masuk web maupun kasir. Kiriman lama dari PC kasir tidak boleh
-- menghidupkannya lagi.
ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ;
