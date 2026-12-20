import { useEffect, useState } from 'react';
import { api, SessionExpired } from '../api';
import { stampLabel } from '../format';
import { useBackCloses } from '../useBackCloses';

interface KasirAccount {
  id: string;
  name: string;
  lastShift: string | null;
  shiftOpen: boolean;
}

/**
 * Halaman Karyawan Kasir (dibuka dari Lainnya, hanya pemilik): daftar kasir dan tombol hapus.
 * Kasir baru tetap ditambahkan admin di aplikasi kasir (nama + PIN).
 */
export function KasirStaffPage({ onExpired }: { onExpired: () => void }) {
  const [kasir, setKasir] = useState<KasirAccount[] | null>(null);
  const [confirm, setConfirm] = useState<KasirAccount | null>(null);
  useBackCloses(confirm !== null, () => setConfirm(null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const fail = (err: unknown) => {
    if (err instanceof SessionExpired) onExpired();
    else setError(err instanceof Error ? err.message : String(err));
  };
  const load = () => api<{ kasir: KasirAccount[] }>('karyawan-kasir').then((r) => setKasir(r.kasir), fail);
  useEffect(() => {
    void load();
  }, []);

  const remove = async (target: KasirAccount) => {
    setBusy(true);
    setError(null);
    try {
      await api(`karyawan-kasir/${target.id}/hapus`, { method: 'POST' });
      setDone(`${target.name} sudah dihapus. PIN-nya tidak bisa dipakai lagi di PC kasir (paling lama 5 menit).`);
      setConfirm(null);
      await load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head sticky">
        <a href="#lainnya" className="back-link" data-back="ya">
          ‹ Lainnya
        </a>
        <h1>Karyawan Kasir</h1>
      </header>
      {done && (
        <p className="note-green" role="status">
          {done}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <p className="muted small">
        Kasir baru ditambahkan admin di aplikasi kasir (nama dan PIN). Ketuk kasir untuk menghapusnya. Riwayat penjualan
        dan shift-nya tetap tersimpan dengan namanya.
      </p>

      {confirm && (
        <section
          className="card confirm-card"
          role="alertdialog"
          aria-label={`Hapus ${confirm.name}?`}
          ref={(el) => el?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
        >
          <strong>Hapus {confirm.name}?</strong>
          {confirm.shiftOpen ? (
            <p>{confirm.name} masih memegang shift. Tutup shift-nya dulu di PC kasir, baru hapus.</p>
          ) : (
            <p>
              {confirm.name} tidak bisa masuk lagi ke aplikasi kasir. Riwayat penjualan dan shift tetap tersimpan dengan
              namanya.
            </p>
          )}
          <div className="price-actions">
            <button type="button" className="btn btn-grey" disabled={busy} onClick={() => setConfirm(null)}>
              Batal
            </button>
            {!confirm.shiftOpen && (
              <button type="button" className="btn btn-red" disabled={busy} onClick={() => void remove(confirm)}>
                {busy ? 'Menghapus...' : 'Ya, hapus'}
              </button>
            )}
          </div>
        </section>
      )}

      <section className="card list">
        {kasir === null && !error && <p className="muted">Memuat...</p>}
        {kasir?.length === 0 && <p className="muted">Belum ada kasir.</p>}
        {kasir?.map((k) => (
          <button
            key={k.id}
            type="button"
            className="row row-button admin-row"
            onClick={() => {
              setDone(null);
              setConfirm(k);
            }}
          >
            <span className="avatar" aria-hidden="true">
              {k.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="admin-main">
              <b>{k.name}</b>
              <span className="small muted">
                {k.shiftOpen ? 'Sedang memegang shift' : k.lastShift ? `Shift terakhir ${stampLabel(k.lastShift)}` : 'Belum pernah buka shift'}
              </span>
            </span>
            <span className="pill pill-grey">Hapus</span>
          </button>
        ))}
      </section>
    </div>
  );
}
