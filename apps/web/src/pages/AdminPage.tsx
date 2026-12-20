import { useEffect, useState } from 'react';
import { api, SessionExpired } from '../api';
import { stampLabel } from '../format';
import { useBackCloses } from '../useBackCloses';

interface AdminAccount {
  id: string;
  name: string;
  email: string | null;
  hasPin: boolean;
  isActive: boolean;
  lastLogin: string | null;
  pendingRequests: number;
}

/** null = daftar, 'baru' = tambah admin, selain itu id admin yang dibuka. */
type View = null | 'baru' | string;

/**
 * Halaman Akun Admin (dibuka dari Lainnya, hanya pemilik): daftar admin, buka satu admin untuk
 * mengatur email/password web, mencabut akses web, atau menghapus admin.
 */
export function AdminPage({ onExpired }: { onExpired: () => void }) {
  const [admins, setAdmins] = useState<AdminAccount[] | null>(null);
  const [view, setView] = useState<View>(null);
  useBackCloses(view !== null, () => setView(null));
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const fail = (err: unknown) => {
    if (err instanceof SessionExpired) onExpired();
    else setError(err instanceof Error ? err.message : String(err));
  };

  const load = () => api<{ admins: AdminAccount[] }>('akun-admin').then((r) => setAdmins(r.admins), fail);
  useEffect(() => {
    void load();
  }, []);

  const finish = async (message: string) => {
    setDone(message);
    setView(null);
    await load();
  };

  const open = admins?.find((a) => a.id === view);

  if (view === 'baru') {
    return (
      <AdminForm
        title="Tambah admin"
        onBack={() => setView(null)}
        onExpired={onExpired}
        onSaved={(saved) => void finish(`${saved.name} sudah bisa masuk ke web dengan ${saved.email}.`)}
      />
    );
  }
  if (open) {
    return <AdminDetail admin={open} onBack={() => setView(null)} onExpired={onExpired} onChanged={(m) => void finish(m)} />;
  }

  return (
    <div className="page">
      <header className="page-head sticky">
        <a href="#lainnya" className="back-link" data-back="ya">
          ‹ Lainnya
        </a>
        <h1>Akun Admin</h1>
      </header>
      {done && (
        <p className="note-green" role="status">
          {done}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <p className="muted small">
        Admin bisa mengubah barang dan harga dari HP atau laptop. Harga jual dari admin langsung dipakai kasir; Anda
        dikabari dan bisa mengembalikan harga lama di menu Harga dari Admin. Ketuk admin untuk mengatur atau menghapusnya.
      </p>
      <section className="card list">
        {admins === null && !error && <p className="muted">Memuat...</p>}
        {admins?.length === 0 && <p className="muted">Belum ada admin.</p>}
        {admins?.map((admin) => (
          <button key={admin.id} type="button" className="row row-button admin-row" onClick={() => setView(admin.id)}>
            <span className="avatar" aria-hidden="true">
              {admin.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="admin-main">
              <b>{admin.name}</b>
              <span className="small muted">
                {admin.email ?? 'Belum bisa masuk web'}
                {admin.hasPin ? ' · admin kasir' : ''}
              </span>
            </span>
            <span className={`pill ${admin.email ? 'pill-green' : 'pill-grey'}`}>{admin.email ? 'Bisa masuk' : 'Atur'}</span>
            <span className="chevron" aria-hidden="true">
              ›
            </span>
          </button>
        ))}
      </section>
      <button type="button" className="btn btn-green" onClick={() => setView('baru')}>
        + Tambah admin
      </button>
    </div>
  );
}

function AdminDetail({
  admin,
  onBack,
  onExpired,
  onChanged,
}: {
  admin: AdminAccount;
  onBack: () => void;
  onExpired: () => void;
  onChanged: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useBackCloses(editing, () => setEditing(false));
  useBackCloses(confirmDelete, () => setConfirmDelete(false));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (path: string, message: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(`akun-admin/${admin.id}/${path}`, { method: 'POST' });
      onChanged(message);
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <AdminForm
        title={admin.email ? 'Ganti email atau password' : 'Beri akses web'}
        admin={admin}
        onBack={() => setEditing(false)}
        onExpired={onExpired}
        onSaved={(saved) => onChanged(`${saved.name} sekarang masuk web dengan ${saved.email}.`)}
      />
    );
  }

  return (
    <div className="page">
      <header className="page-head sticky">
        <button type="button" className="back-link" onClick={onBack}>
          ‹ Akun Admin
        </button>
        <div className="admin-title">
          <span className="avatar avatar-big" aria-hidden="true">
            {admin.name.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <h1>{admin.name}</h1>
            <span className={`pill ${admin.email ? 'pill-green' : 'pill-grey'}`}>
              {admin.email ? 'Bisa masuk web' : 'Belum bisa masuk web'}
            </span>
          </div>
        </div>
      </header>

      <section className="card list">
        <div className="row">
          <span className="muted">Email</span>
          <b>{admin.email ?? '-'}</b>
        </div>
        <div className="row">
          <span className="muted">PIN aplikasi kasir</span>
          <b>{admin.hasPin ? 'Ada' : 'Tidak ada'}</b>
        </div>
        <div className="row">
          <span className="muted">Terakhir masuk web</span>
          <b>{admin.lastLogin ? stampLabel(admin.lastLogin) : 'Belum pernah'}</b>
        </div>
        <div className="row">
          <span className="muted">Perubahan harga belum dicek</span>
          <b>{admin.pendingRequests}</b>
        </div>
      </section>

      {error && <p className="error">{error}</p>}

      <button type="button" className="btn btn-green" disabled={busy} onClick={() => setEditing(true)}>
        {admin.email ? 'Ganti email atau password' : 'Beri akses web'}
      </button>
      {admin.email && (
        <button
          type="button"
          className="btn btn-grey"
          disabled={busy}
          onClick={() => void act('cabut', `Akses web ${admin.name} dicabut. PIN kasirnya tetap.`)}
        >
          Cabut akses web saja
        </button>
      )}

      {!confirmDelete ? (
        <button type="button" className="btn btn-red-outline" disabled={busy} onClick={() => setConfirmDelete(true)}>
          Hapus admin
        </button>
      ) : (
        <section
          className="card confirm-card"
          role="alertdialog"
          aria-label={`Hapus ${admin.name}?`}
          ref={(el) => el?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
        >
          <strong>Hapus {admin.name}?</strong>
          <p>
            {admin.name} tidak bisa masuk lagi ke web{admin.hasPin ? ' maupun ke aplikasi kasir' : ''}. Riwayat shift,
            ajuan harga, dan catatan lain tetap tersimpan dengan namanya.
            {admin.pendingRequests > 0
              ? ` ${admin.pendingRequests} ajuan harganya masih bisa Anda setujui atau tolak.`
              : ''}
          </p>
          <div className="price-actions">
            <button type="button" className="btn btn-grey" disabled={busy} onClick={() => setConfirmDelete(false)}>
              Batal
            </button>
            <button
              type="button"
              className="btn btn-red"
              disabled={busy}
              onClick={() => void act('hapus', `${admin.name} sudah dihapus.`)}
            >
              {busy ? 'Menghapus...' : 'Ya, hapus'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

function AdminForm({
  title,
  admin,
  onBack,
  onExpired,
  onSaved,
}: {
  title: string;
  admin?: AdminAccount;
  onBack: () => void;
  onExpired: () => void;
  onSaved: (saved: AdminAccount) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState(admin?.email ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await api<AdminAccount>('akun-admin', {
          method: 'POST',
          body: JSON.stringify({ ...(admin ? { userId: admin.id } : { name }), email, password }),
        }),
      );
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <form
      className="page"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <header className="page-head sticky">
        <button type="button" className="back-link" onClick={onBack}>
          ‹ Kembali
        </button>
        <h1>{title}</h1>
        {admin && <div className="muted">{admin.name}</div>}
      </header>
      <section className="card form-card">
        {!admin && (
          <label className="field">
            Nama admin
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoFocus />
          </label>
        )}
        <label className="field">
          Email untuk masuk
          <input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </label>
        <label className="field">
          Password {admin?.email ? 'baru ' : ''}(minimal 8 huruf)
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </label>
        {!admin && (
          <p className="muted small">
            Admin ini hanya untuk web. Admin yang juga memakai aplikasi kasir dibuat di aplikasi kasir, lalu muncul di sini.
          </p>
        )}
      </section>
      {error && <p className="error">{error}</p>}
      <button
        type="submit"
        className="btn btn-green"
        disabled={busy || password.length < 8 || !email || (!admin && !name.trim())}
      >
        {busy ? 'Menyimpan...' : 'Simpan'}
      </button>
    </form>
  );
}
