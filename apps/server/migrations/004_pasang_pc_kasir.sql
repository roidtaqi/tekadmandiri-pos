-- Memasang PC kasir baru dengan kode 6 angka dari web pemilik, tanpa
-- mengetik alamat server dan kunci perangkat.

-- Kode sambung disimpan sebagai hash. Berlaku 10 menit, sekali pakai.
-- Setiap tebakan salah menambah failed_attempts semua kode yang masih
-- berlaku; 5 kali salah membuat kode tidak berlaku lagi.
CREATE TABLE kasir_pairing_codes (
  code_hash TEXT PRIMARY KEY,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  failed_attempts INT NOT NULL DEFAULT 0,
  used_at TIMESTAMPTZ,
  pc_number INT
);

-- Nomor PC kasir. PC pertama (dipasang manual) dianggap nomor 1, jadi PC
-- yang dipasang lewat kode mulai dari nomor 2. Nomor dipakai di nomor struk
-- supaya struk dua PC tidak pernah sama.
CREATE TABLE kasir_pcs (
  number INT PRIMARY KEY,
  paired_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
