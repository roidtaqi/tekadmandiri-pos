import { isValidPin } from '@tm/core';
import { useState } from 'react';
import type { KasirBackend, Role, StaffUser } from '../backend';
import { Modal } from '../ui/Modal';
import { ErrorText, PinInput, errorMessage } from './fields';

interface AddUserDialogProps {
  backend: KasirBackend;
  users: StaffUser[];
  onAdded: (user: StaffUser) => void;
  onClose: () => void;
}

/** Admin menambah kasir baru. Butuh PIN admin. */
export function AddUserDialog({ backend, users, onAdded, onClose }: AddUserDialogProps) {
  const admins = users.filter((u) => u.role === 'ADMIN');
  const [adminId, setAdminId] = useState(admins[0]?.id ?? '');
  const [adminPin, setAdminPin] = useState('');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [role, setRole] = useState<Role>('KASIR');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) return setError('Isi nama kasir baru.');
    if (!isValidPin(pin)) return setError('PIN kasir harus 4 sampai 6 angka.');
    if (pin !== pin2) return setError('PIN yang diulang tidak sama.');
    if (!adminPin) return setError('Admin perlu mengetik PIN-nya.');
    setBusy(true);
    try {
      onAdded(await backend.addUser({ adminId, adminPin, name, pin, role }));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Tambah Kasir" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field-label">
          Nama kasir baru
          <input
            className="input-big"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={30}
          />
        </label>
        <div className="two-col">
          <label className="field-label">
            PIN kasir
            <PinInput value={pin} onChange={setPin} aria-label="PIN kasir baru" />
          </label>
          <label className="field-label">
            Ulangi PIN
            <PinInput value={pin2} onChange={setPin2} aria-label="Ulangi PIN kasir baru" />
          </label>
        </div>
        <div className="pay-methods" role="group" aria-label="Jenis akun">
          {(
            [
              ['KASIR', 'Kasir'],
              ['ADMIN', 'Admin'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`btn btn-method ${role === value ? 'selected' : ''}`}
              aria-pressed={role === value}
              onClick={() => setRole(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <hr className="divider" />
        {admins.length > 1 && (
          <label className="field-label">
            Admin yang menyetujui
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
        <button type="submit" className="btn btn-green btn-block" disabled={busy}>
          <kbd>Enter</kbd> Simpan
        </button>
      </form>
    </Modal>
  );
}
