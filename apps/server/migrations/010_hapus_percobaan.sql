-- Tanda kapan data percobaan terakhir dihapus (tmpos-hapus-percobaan di VPS).
-- PC kasir membaca tanda ini dan ikut menghapus penjualan, shift, dan kas
-- percobaan yang dibuat sebelum waktu itu. Kiriman lama dari sebelum waktu itu
-- diabaikan server supaya data percobaan tidak masuk lagi.
CREATE TABLE data_reset (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  reset_id UUID NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);
