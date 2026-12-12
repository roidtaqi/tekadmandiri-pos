-- Sesi masuk web pemilik/admin. Token disimpan sebagai hash, bukan polos.
CREATE TABLE web_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX web_sessions_user ON web_sessions (user_id);
CREATE INDEX IF NOT EXISTS shifts_opened_at ON shifts (opened_at);
