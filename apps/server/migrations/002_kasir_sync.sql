-- Data dari PC kasir: akun dibuat di PC (id dari PC), shift dan kas keluar
-- dikirim lengkap dengan aturan yang sudah ditegakkan di PC.

ALTER TABLE shifts
  ADD COLUMN opening_expected BIGINT,
  ADD COLUMN opening_reason TEXT,
  ADD COLUMN approved_by UUID REFERENCES users (id),
  ADD COLUMN left_in_drawer BIGINT,
  ADD COLUMN received_at TIMESTAMPTZ NOT NULL DEFAULT now();

COMMENT ON COLUMN shifts.difference_reason IS 'Alasan selisih saat tutup shift.';

ALTER TABLE cash_movements
  ADD COLUMN received_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE users
  ADD COLUMN synced_at TIMESTAMPTZ;
