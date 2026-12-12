import { isValidPin } from '@tm/core';
import { useState } from 'react';
import type { KasirBackend } from '../backend';
import { ErrorText, PinInput, errorMessage } from './fields';

interface SetupAdminScreenProps {
  backend: KasirBackend;
  onDone: () => void;
}

/** Hanya muncul sekali, saat aplikasi pertama kali dibuka: membuat akun admin. */
export function SetupAdminScreen({ backend, onDone }: SetupAdminScreenProps) {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) return setError('Isi nama admin dulu.');
    if (!isValidPin(pin)) return setError('PIN harus 4 sampai 6 angka.');
    if (pin !== pin2) return setError('PIN yang diulang tidak sama. Ketik lagi.');
    setBusy(true);
    try {
      await backend.createFirstAdmin(name, pin);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="staff-screen">
      <form
        className="staff-card staff-card-narrow"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1>Selamat datang</h1>
        <p className="hint">
          Aplikasi baru pertama kali dibuka. Buat akun admin dulu. Admin nanti menambahkan nama dan PIN tiap kasir.
        </p>
        <label className="field-label">
          Nama admin
          <input
            className="input-big"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={30}
          />
        </label>
        <label className="field-label">
          PIN admin (4 sampai 6 angka)
          <PinInput value={pin} onChange={setPin} aria-label="PIN admin" />
        </label>
        <label className="field-label">
          Ulangi PIN
          <PinInput value={pin2} onChange={setPin2} aria-label="Ulangi PIN" />
        </label>
        <ErrorText text={error} />
        <button type="submit" className="btn btn-green btn-block btn-big" disabled={busy}>
          <kbd>Enter</kbd> Buat Admin
        </button>
      </form>
    </div>
  );
}
