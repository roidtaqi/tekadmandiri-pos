-- Stok masuk (barang datang), hitung stok (opname), dan daftar barang yang perlu dibeli.

-- Satu kali barang datang dari pemasok, berisi beberapa barang.
CREATE TABLE stock_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier TEXT,
  note TEXT,
  -- Jumlah harga beli yang diisi (rupiah); barang tanpa harga beli tidak ikut.
  total_cost BIGINT NOT NULL DEFAULT 0,
  user_id UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_receipts_created_at ON stock_receipts (created_at);

CREATE TABLE stock_receipt_items (
  id BIGSERIAL PRIMARY KEY,
  receipt_id UUID NOT NULL REFERENCES stock_receipts (id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products (id),
  product_name TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  unit_contents INTEGER NOT NULL CHECK (unit_contents > 0),
  qty INTEGER NOT NULL CHECK (qty > 0),
  base_qty BIGINT NOT NULL,
  -- Harga beli per satuan yang dicatat; NULL = tidak diisi, modal tidak berubah.
  unit_cost BIGINT CHECK (unit_cost >= 0)
);
CREATE INDEX stock_receipt_items_receipt ON stock_receipt_items (receipt_id);

-- Kapan stok barang terakhir dihitung (opname). NULL = angka stok belum pernah dicek.
ALTER TABLE products ADD COLUMN counted_at TIMESTAMPTZ;
