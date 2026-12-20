import { useEffect, useState } from 'react';
import { api, type WebUser } from '../api';

/**
 * Kode 6 angka untuk memasang aplikasi kasir di PC baru. Diketik di PC baru
 * sekali saja; alamat server, kunci, nama dan PIN kasir ikut terpasang.
 */
function PairKasirCard() {
  const [made, setMade] = useState<{ code: string; expiresAt: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!made) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [made]);

  const left = made ? Math.max(0, Math.round((new Date(made.expiresAt).getTime() - now) / 1000)) : 0;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      setMade(await api<{ code: string; expiresAt: string }>('pc-kasir/kode', { method: 'POST' }));
      setNow(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <strong>Sambungkan PC Kasir</strong>
      {made && left > 0 ? (
        <>
          <p className="pair-code" aria-label="Kode sambung">
            {made.code.slice(0, 3)} {made.code.slice(3)}
          </p>
          <p className="muted">
            Berlaku {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} lagi, sekali pakai.
          </p>
        </>
      ) : (
        made && <p className="muted">Kode sudah tidak berlaku. Buat kode baru.</p>
      )}
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn btn-green" onClick={() => void create()} disabled={busy}>
        {made ? 'Buat kode baru' : 'Buat kode'}
      </button>
    </section>
  );
}

export function MorePage({ user, onSignOut }: { user: WebUser; onSignOut: () => void }) {
  return (
    <div className="page">
      <header className="page-head">
        <h1>Lainnya</h1>
      </header>
      <section className="card">
        <span className="k">Masuk sebagai</span>
        <strong>{user.name}</strong>
      </section>
      <PairKasirCard />
      <a href="#untung" className="card link-card">
        <span className="link-card-text">
          <strong>Persen untung</strong>
          <span className="muted small">Untuk saran harga jual: per pemasok, kategori, barang</span>
        </span>
        <span className="chevron" aria-hidden="true">
          ›
        </span>
      </a>
      {user.role === 'PEMILIK' && (
        <a href="#admin" className="card link-card">
          <span className="link-card-text">
            <strong>Akun Admin</strong>
            <span className="muted small">Tambah, atur, atau hapus admin</span>
          </span>
          <span className="chevron" aria-hidden="true">
            ›
          </span>
        </a>
      )}
      {user.role === 'PEMILIK' && (
        <a href="#kasir" className="card link-card">
          <span className="link-card-text">
            <strong>Karyawan Kasir</strong>
            <span className="muted small">Lihat atau hapus kasir</span>
          </span>
          <span className="chevron" aria-hidden="true">
            ›
          </span>
        </a>
      )}
      <section className="card">
        <strong>Pasang di layar utama HP</strong>
        <p className="muted">
          iPhone: buka di Safari, ketuk tombol Bagikan, lalu <b>Tambahkan ke Layar Utama</b>. Android: buka di Chrome,
          ketuk menu titik tiga, lalu <b>Tambahkan ke layar utama</b>.
        </p>
      </section>
      <button type="button" className="btn btn-grey" onClick={onSignOut}>
        Keluar
      </button>
    </div>
  );
}
