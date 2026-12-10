-- Skema awal POS Tekad Mandiri (tahap 1).
-- Semua uang dalam rupiah bulat (BIGINT). Stok dalam satuan terkecil.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('KASIR', 'ADMIN', 'PEMILIK')),
  -- Kasir masuk dengan PIN 4-6 angka; admin/pemilik di web dengan email + password.
  pin_hash TEXT,
  email TEXT UNIQUE,
  password_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Kode Stok dari data lama, sama dengan barcode kemasan satuan terkecil.
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id UUID REFERENCES categories (id),
  brand TEXT,
  stock BIGINT NOT NULL DEFAULT 0,
  min_stock BIGINT NOT NULL DEFAULT 0,
  -- Modal rata-rata tertimbang per satuan terkecil, untuk laporan laba.
  avg_cost BIGINT NOT NULL DEFAULT 0 CHECK (avg_cost >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE product_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  contents INTEGER NOT NULL CHECK (contents > 0),
  barcode TEXT UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE (product_id, name)
);

-- Harga bertingkat per satuan. Tingkat dengan min_qty 1 adalah harga eceran.
-- Promo (tahap 3) akan masuk sebagai tabel terpisah yang dibaca sebelum tingkat ini.
CREATE TABLE price_tiers (
  unit_id UUID NOT NULL REFERENCES product_units (id) ON DELETE CASCADE,
  min_qty INTEGER NOT NULL CHECK (min_qty >= 1),
  price BIGINT NOT NULL CHECK (price > 0),
  PRIMARY KEY (unit_id, min_qty)
);

-- Perubahan harga oleh admin menunggu persetujuan pemilik.
-- Selama PENDING, kasir tetap memakai harga lama di price_tiers.
CREATE TABLE price_change_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products (id),
  requested_by UUID NOT NULL REFERENCES users (id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  -- [{ "unit": "PCS", "tiers": [{ "minQty": 1, "price": 3500 }] }]
  new_prices JSONB NOT NULL,
  old_prices JSONB NOT NULL,
  note TEXT,
  decided_by UUID REFERENCES users (id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cashier_id UUID NOT NULL REFERENCES users (id),
  opened_at TIMESTAMPTZ NOT NULL,
  opening_cash BIGINT NOT NULL CHECK (opening_cash >= 0),
  closed_at TIMESTAMPTZ,
  -- Hitungan per pecahan saat tutup: { "100000": 3, "50000": 2, ... }
  counted_notes JSONB,
  counted_cash BIGINT,
  expected_cash BIGINT,
  difference_reason TEXT
);

CREATE TABLE cash_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id UUID NOT NULL REFERENCES shifts (id),
  direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

-- id dibuat oleh aplikasi kasir, sehingga kiriman ulang saat sinkronisasi aman (idempoten).
CREATE TABLE sales (
  id UUID PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  shift_id UUID REFERENCES shifts (id),
  cashier_id UUID REFERENCES users (id),
  cashier_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  total BIGINT NOT NULL CHECK (total >= 0),
  cash_received BIGINT NOT NULL DEFAULT 0,
  change BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PAID' CHECK (status IN ('PAID', 'VOID')),
  void_reason TEXT,
  voided_by UUID REFERENCES users (id),
  voided_at TIMESTAMPTZ
);
CREATE INDEX sales_created_at ON sales (created_at);

CREATE TABLE sale_items (
  id BIGSERIAL PRIMARY KEY,
  sale_id UUID NOT NULL REFERENCES sales (id) ON DELETE CASCADE,
  product_id UUID REFERENCES products (id),
  product_name TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  unit_contents INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  base_qty BIGINT NOT NULL,
  unit_price BIGINT NOT NULL,
  subtotal BIGINT NOT NULL,
  is_wholesale BOOLEAN NOT NULL DEFAULT FALSE,
  -- Modal saat terjual (avg_cost x base_qty), untuk laba kotor.
  cost BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX sale_items_sale ON sale_items (sale_id);
CREATE INDEX sale_items_product ON sale_items (product_id);

CREATE TABLE sale_payments (
  sale_id UUID NOT NULL REFERENCES sales (id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('CASH', 'QRIS', 'TRANSFER')),
  amount BIGINT NOT NULL CHECK (amount > 0)
);
CREATE INDEX sale_payments_sale ON sale_payments (sale_id);

CREATE TABLE stock_movements (
  id BIGSERIAL PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products (id),
  qty_change BIGINT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('SALE', 'VOID', 'RETURN', 'RECEIVE', 'OPNAME', 'ADJUST', 'IMPORT')),
  ref_id TEXT,
  note TEXT,
  user_id UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product ON stock_movements (product_id, created_at);

CREATE TABLE store_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  name TEXT NOT NULL DEFAULT 'Toko Tekad Mandiri',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  receipt_footer TEXT NOT NULL DEFAULT 'Terima kasih, selamat belanja kembali',
  logo_png BYTEA,
  ppn_rate_percent NUMERIC(5, 2) NOT NULL DEFAULT 11
);
INSERT INTO store_settings DEFAULT VALUES;

-- Log audit tidak bisa diubah atau dihapus (PRD: keamanan).
CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id UUID REFERENCES users (id),
  approved_by UUID REFERENCES users (id),
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  before JSONB,
  after JSONB
);

CREATE FUNCTION audit_log_is_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Log audit tidak boleh diubah atau dihapus';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
