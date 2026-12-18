-- Persetujuan harga: ajuan admin yang tergantikan ajuan baru (atau harga dari pemilik) ditandai REPLACED.
ALTER TABLE price_change_requests DROP CONSTRAINT IF EXISTS price_change_requests_status_check;
ALTER TABLE price_change_requests ADD CONSTRAINT price_change_requests_status_check
  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REPLACED'));
-- Paling banyak satu ajuan yang menunggu per barang.
CREATE UNIQUE INDEX price_change_requests_one_pending ON price_change_requests (product_id) WHERE status = 'PENDING';
CREATE INDEX price_change_requests_created ON price_change_requests (created_at DESC);

-- Notifikasi HP (web push). Satu baris per HP/browser yang menyalakan notifikasi.
CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);

-- Kunci VAPID dibuat otomatis saat pertama dipakai, jadi tidak perlu diatur di VPS.
CREATE TABLE push_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  public_key TEXT NOT NULL,
  private_key TEXT NOT NULL,
  -- Alamat web pemilik (https://...), dipakai sebagai identitas pengirim ke Apple/Google.
  subject TEXT NOT NULL
);
