import { isValidPin } from '@tm/core';
import { useState, type KeyboardEvent } from 'react';
import type { KasirBackend } from '../backend';
import { DEFAULT_SERVER_URL, pairWithCode } from '../sync';
import { ErrorText, PinInput, errorMessage } from './fields';

interface SetupAdminScreenProps {
  backend: KasirBackend;
  onDone: () => void;
  /** PC tersambung ke toko lewat kode: akun dan pengaturan server sudah terisi. */
  onPaired?: () => void;
}

/** Panah atas/bawah pindah antar kolom dan tombol, supaya tidak perlu mouse. */
function moveFocus(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, button:not(:disabled)'));
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at === -1) return;
  event.preventDefault();
  const step = event.key === 'ArrowDown' ? 1 : -1;
  items[Math.min(items.length - 1, Math.max(0, at + step))]?.focus();
}

/**
 * Hanya muncul saat aplikasi pertama kali dibuka di PC ini. Pilihan utama:
 * sambungkan ke toko dengan kode 6 angka dari web pemilik (akun kasir, PIN,
 * dan pengaturan server ikut turun). Untuk PC pertama: buat akun admin baru.
 */
export function SetupAdminScreen({ backend, onDone, onPaired = onDone }: SetupAdminScreenProps) {
  const [mode, setMode] = useState<'pasang' | 'baru'>('pasang');
  return mode === 'pasang' ? (
    <PairForm backend={backend} onPaired={onPaired} onNew={() => setMode('baru')} />
  ) : (
    <NewAdminForm backend={backend} onDone={onDone} onBack={() => setMode('pasang')} />
  );
}

function PairForm({ backend, onPaired, onNew }: { backend: KasirBackend; onPaired: () => void; onNew: () => void }) {
  const [code, setCode] = useState('');
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [editUrl, setEditUrl] = useState(DEFAULT_SERVER_URL === '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    if (!serverUrl.trim()) return setError('Isi alamat server dulu.');
    if (code.length !== 6) return setError('Kode harus 6 angka.');
    setBusy(true);
    setError(null);
    const problem = await pairWithCode(backend, serverUrl, code);
    if (problem) {
      setError(problem);
      setBusy(false);
      return;
    }
    onPaired();
  };

  return (
    <div className="staff-screen">
      <form
        className="staff-card staff-card-narrow"
        onKeyDown={moveFocus}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1>Selamat datang</h1>
        <p className="hint">
          Sambungkan PC ini ke toko. Buka web pemilik, menu <strong>Lainnya</strong>, tekan{' '}
          <strong>Sambungkan PC Kasir</strong>, lalu ketik kodenya di sini. Nama dan PIN semua kasir ikut terpasang.
        </p>
        <label className="field-label">
          Kode dari web pemilik (6 angka)
          <input
            className="input-big input-pin"
            autoFocus
            inputMode="numeric"
            autoComplete="off"
            aria-label="Kode sambung"
            placeholder="000000"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
              setError(null);
            }}
          />
        </label>
        {editUrl ? (
          <label className="field-label">
            Alamat server
            <input
              className="input-big"
              aria-label="Alamat server"
              placeholder="https://pos.tokoanda.com"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
            />
          </label>
        ) : (
          <p className="hint">
            Server: {serverUrl}{' '}
            <button type="button" className="btn btn-topbar" onClick={() => setEditUrl(true)}>
              Ubah alamat
            </button>
          </p>
        )}
        <ErrorText text={error} />
        <button type="submit" className="btn btn-green btn-block btn-big" disabled={busy}>
          <kbd>Enter</kbd> {busy ? 'Menyambungkan...' : 'Sambungkan'}
        </button>
        <button type="button" className="btn btn-grey btn-block" onClick={onNew}>
          Ini PC kasir pertama toko: buat admin baru
        </button>
      </form>
    </div>
  );
}

function NewAdminForm({ backend, onDone, onBack }: { backend: KasirBackend; onDone: () => void; onBack: () => void }) {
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
        onKeyDown={moveFocus}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1>Buat admin baru</h1>
        <p className="hint">
          Hanya untuk PC kasir pertama toko. Admin nanti menambahkan nama dan PIN tiap kasir.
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
        <button type="button" className="btn btn-grey btn-block" onClick={onBack}>
          Kembali: sambungkan dengan kode
        </button>
      </form>
    </div>
  );
}
