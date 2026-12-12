import type { WebUser } from '../api';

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
      <section className="card">
        <strong>Pasang di layar utama HP</strong>
        <p className="muted">
          iPhone: buka di Safari, ketuk tombol Bagikan, lalu <b>Tambahkan ke Layar Utama</b>. Android: buka di Chrome,
          ketuk menu titik tiga, lalu <b>Tambahkan ke layar utama</b>.
        </p>
      </section>
      <section className="card">
        <strong>Segera hadir</strong>
        <p className="muted">Isi dan ubah harga, persetujuan harga, stok perlu dibeli, dan notifikasi HP.</p>
      </section>
      <button type="button" className="btn btn-grey" onClick={onSignOut}>
        Keluar
      </button>
    </div>
  );
}
