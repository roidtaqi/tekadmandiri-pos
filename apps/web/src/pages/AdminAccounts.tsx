import { useEffect, useState } from 'react';
import { api, SessionExpired } from '../api';

interface AdminAccount {
  id: string;
  name: string;
  email: string | null;
  hasPin: boolean;
  isActive: boolean;
}

/**
 * Pemilik memberi admin akses ke web ini (email + password). Admin bisa mengubah barang dan harga,
 * tetapi harga jual baru menunggu persetujuan pemilik.
 */
export function AdminAccountsCard({ onExpired }: { onExpired: () => void }) {
  const [admins, setAdmins] = useState<AdminAccount[] | null>(null);
  // null = tertutup, '' = admin baru khusus web, selain itu id admin kasir.
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (err: unknown) => {
    if (err instanceof SessionExpired) onExpired();
    else setError(err instanceof Error ? err.message : String(err));
  };

  const load = () => api<{ admins: AdminAccount[] }>('akun-admin').then((r) => setAdmins(r.admins), fail);
  useEffect(() => {
    void load();
  }, []);

  const open = (admin: AdminAccount | null) => {
    setEditing(admin?.id ?? '');
    setName(admin?.name ?? '');
    setEmail(admin?.email ?? '');
    setPassword('');
    setError(null);
    setDone(null);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await api<AdminAccount>('akun-admin', {
        method: 'POST',
        body: JSON.stringify({ ...(editing ? { userId: editing } : { name }), email, password }),
      });
      setDone(`${saved.name} sekarang bisa masuk ke web ini dengan ${saved.email}.`);
      setEditing(null);
      await load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (admin: AdminAccount) => {
    setBusy(true);
    setError(null);
    try {
      await api(`akun-admin/${admin.id}/cabut`, { method: 'POST' });
      setDone(`Akses web ${admin.name} dicabut.`);
      setEditing(null);
      await load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const active = admins?.filter((a) => a.isActive) ?? [];
  const current = active.find((a) => a.id === editing);

  return (
    <section className="card">
      <strong>Akun admin di web</strong>
      <p className="muted small">
        Admin bisa mengubah barang dan harga dari HP atau laptop. Harga jual yang diubah admin menunggu persetujuan Anda
        dulu.
      </p>
      {admins === null && !error && <p className="muted">Memuat...</p>}
      {active.map((admin) => (
        <button key={admin.id} type="button" className="row row-button" onClick={() => open(admin)}>
          <div>
            <b>{admin.name}</b>
            <div className="small muted">
              {admin.email ?? 'Belum bisa masuk web'}
              {admin.hasPin ? ' · admin kasir' : ''}
            </div>
          </div>
          <span className={`pill ${admin.email ? 'pill-green' : 'pill-grey'}`}>{admin.email ? 'Bisa masuk' : 'Atur'}</span>
        </button>
      ))}
      {editing !== null && (
        <form
          className="form-card admin-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {editing === '' ? (
            <label className="field">
              Nama admin
              <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            </label>
          ) : (
            <strong>{current?.name}</strong>
          )}
          <label className="field">
            Email untuk masuk
            <input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </label>
          <label className="field">
            Password baru (minimal 8 huruf)
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </label>
          <div className="price-actions">
            <button type="button" className="btn btn-grey" onClick={() => setEditing(null)}>
              Batal
            </button>
            <button type="submit" className="btn btn-green" disabled={busy || password.length < 8 || !email}>
              {busy ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
          {current?.email && (
            <button type="button" className="link-button danger left" disabled={busy} onClick={() => void revoke(current)}>
              Cabut akses web {current.name}
            </button>
          )}
        </form>
      )}
      {error && <p className="error">{error}</p>}
      {done && <p className="good small">{done}</p>}
      {editing === null && (
        <button type="button" className="btn btn-grey" onClick={() => open(null)}>
          Tambah admin web
        </button>
      )}
    </section>
  );
}
