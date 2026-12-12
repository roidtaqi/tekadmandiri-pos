import { useEffect, useState } from 'react';
import type { KasirBackend, StaffUser } from '../backend';
import { testConnection } from '../sync';
import { Modal } from '../ui/Modal';
import { ErrorText, PinInput, errorMessage } from './fields';

interface ServerSettingsDialogProps {
  backend: KasirBackend;
  users: StaffUser[];
  onSaved: () => void;
  onClose: () => void;
}

/**
 * Admin mengisi alamat server dan kunci perangkat sekali saja. Setelah itu
 * transaksi, shift, dan kas keluar terkirim otomatis ke server.
 */
export function ServerSettingsDialog({ backend, users, onSaved, onClose }: ServerSettingsDialogProps) {
  const admins = users.filter((u) => u.role === 'ADMIN');
  const [serverUrl, setServerUrl] = useState('');
  const [deviceKey, setDeviceKey] = useState('');
  const [adminId, setAdminId] = useState(admins[0]?.id ?? '');
  const [adminPin, setAdminPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    backend.syncSettings().then((s) => {
      setServerUrl(s.serverUrl);
      setDeviceKey(s.deviceKey);
    }, () => undefined);
  }, [backend]);

  const check = async () => {
    setError(null);
    setInfo(null);
    if (!serverUrl.trim()) return setError('Isi alamat server dulu.');
    setBusy(true);
    const problem = await testConnection({ serverUrl, deviceKey });
    setBusy(false);
    if (problem) setError(problem);
    else setInfo('Tersambung. Tekan Simpan.');
  };

  const save = async () => {
    setError(null);
    if (!adminPin) return setError('Admin perlu mengetik PIN-nya.');
    setBusy(true);
    try {
      await backend.saveSyncSettings({ serverUrl, deviceKey, adminId, adminPin });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setAdminPin('');
      setBusy(false);
    }
  };

  return (
    <Modal title="Pengaturan Server" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p className="hint">Diisi sekali oleh admin. Alamat dan kunci didapat saat server dipasang.</p>
        <label className="field-label">
          Alamat server
          <input
            className="input-big"
            autoFocus
            aria-label="Alamat server"
            placeholder="https://pos.tokoanda.com"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
          />
        </label>
        <label className="field-label">
          Kunci perangkat
          <input
            className="input-big"
            aria-label="Kunci perangkat"
            autoComplete="off"
            value={deviceKey}
            onChange={(e) => setDeviceKey(e.target.value)}
          />
        </label>
        <hr className="divider" />
        {admins.length > 1 && (
          <label className="field-label">
            Admin
            <select className="input-big" value={adminId} onChange={(e) => setAdminId(e.target.value)}>
              {admins.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field-label">
          PIN admin{admins.length === 1 ? ` (${admins[0]!.name})` : ''}
          <PinInput value={adminPin} onChange={setAdminPin} aria-label="PIN admin" />
        </label>
        <ErrorText text={error} />
        {info && (
          <p className="notice notice-info" role="status">
            {info}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="btn btn-grey" disabled={busy} onClick={() => void check()}>
            Tes Koneksi
          </button>
          <button type="submit" className="btn btn-green" disabled={busy}>
            <kbd>Enter</kbd> Simpan
          </button>
        </div>
      </form>
    </Modal>
  );
}
