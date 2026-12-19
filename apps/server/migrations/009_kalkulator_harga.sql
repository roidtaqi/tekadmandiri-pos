-- Kalkulator harga jual dari faktur pemasok, dan harga dari admin langsung berlaku.

-- Mulai sekarang harga dari admin langsung dipakai kasir; pemilik dikabari dan bisa
-- mengembalikan harga lama. Ajuan lama yang masih menunggu belum pernah diterapkan
-- (applied = false), jadi tetap diterapkan baru saat pemilik menekan Oke.
ALTER TABLE price_change_requests ADD COLUMN applied BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE price_change_requests ALTER COLUMN applied SET DEFAULT TRUE;

-- Persen untung (dari harga jual) yang disarankan kalkulator.
-- Urutan pakai: barang > pemasok > kategori > umum toko.
CREATE TABLE profit_rules (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('DEFAULT', 'CATEGORY', 'SUPPLIER', 'PRODUCT')),
  -- DEFAULT: ''. CATEGORY: id kategori. SUPPLIER: nama pemasok huruf kecil. PRODUCT: id barang.
  ref TEXT NOT NULL DEFAULT '',
  -- Nama pemasok seperti diketik (untuk ditampilkan).
  label TEXT,
  percent NUMERIC(5, 2) NOT NULL CHECK (percent > 0 AND percent < 100),
  updated_by UUID REFERENCES users (id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (kind, ref)
);

-- Pengaturan kalkulator (satu baris).
CREATE TABLE pricing_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  -- Harga jual dibulatkan ke kelipatan ini (sisa setengah ke atas naik, kurang turun).
  rounding INTEGER NOT NULL DEFAULT 500 CHECK (rounding IN (100, 500, 1000)),
  -- PPN faktur: 12% x DPP 11/12 = 11% dari harga.
  ppn_percent NUMERIC(5, 2) NOT NULL DEFAULT 11 CHECK (ppn_percent >= 0 AND ppn_percent < 100)
);
INSERT INTO pricing_settings DEFAULT VALUES;

-- Rincian hitungan faktur per baris barang datang: harga faktur, diskon, potongan, PPN.
ALTER TABLE stock_receipt_items ADD COLUMN calc JSONB;
