import { checkOpening, formatRupiah, parseRupiah, type ReceiptStore } from '@tm/core';
import { useRef, useState } from 'react';
import type { KasirBackend, Shift, StaffStatus, StaffUser } from '../backend';
import { AddUserDialog } from './AddUserDialog';
import { DeviceSettingsDialog } from './DeviceSettingsDialog';
import { ServerSettingsDialog } from './ServerSettingsDialog';
import { ErrorText, MoneyInput, PinInput, errorMessage } from './fields';

interface LoginScreenProps {
  backend: KasirBackend;
  status: StaffStatus;
  storeName: string;
  /** Petunjuk PIN contoh, hanya di mode demo. */
  demoHint?: string;
  onReady: (shift: Shift) => void;
  onStatusChange: () => void;
  /** Dipanggil setelah admin mengubah alamat server. */
  onServerChange?: () => void;
  /** Dipanggil setelah admin mengubah Pengaturan Alat (lebar dan isi struk ikut berubah). */
  onStoreChange?: (store: ReceiptStore) => void;
}

/**
 * Masuk kasir: 1. pilih nama, 2. ketik PIN, 3. ketik uang di laci, lalu Buka Shift.
 * Bila shift sebelumnya belum ditutup (misalnya PC mati), hanya kasir shift itu
 * yang bisa melanjutkan.
 */
export function LoginScreen({
  backend,
  status,
  storeName,
  demoHint,
  onReady,
  onStatusChange,
  onServerChange,
  onStoreChange,
}: LoginScreenProps) {
  const open = status.currentShift;
  const choices = open ? status.users.filter((u) => u.id === open.cashierId) : status.users;
  const [userId, setUserId] = useState<string | null>(choices.length === 1 ? choices[0]!.id : null);
  const [pin, setPin] = useState('');
  const [cash, setCash] = useState('');
  const [reason, setReason] = useState('');
  const [askReason, setAskReason] = useState(false);
  // Hitungan pertama yang belum cocok diminta dihitung ulang dulu, baru ditanya alasan.
  const [recount, setRecount] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const counted = parseRupiah(cash);
  const opening = checkOpening(counted, status.previousDrawer);
  const chosen = choices.find((u) => u.id === userId) ?? null;

  const choose = (user: StaffUser) => {
    setUserId(user.id);
    setError(null);
    pinRef.current?.focus();
  };

  const submit = async () => {
    setError(null);
    if (!chosen) return setError('Pilih nama kamu dulu (bisa pakai panah atas/bawah).');
    if (pin.length < 4) return setError('Ketik PIN kamu.');
    if (!open && cash === '' && document.activeElement === pinRef.current) {
      // Enter di kolom PIN: lanjut ke kolom uang di laci.
      formRef.current?.querySelector<HTMLInputElement>('input[aria-label="Uang di laci"]')?.focus();
      return;
    }
    setBusy(true);
    try {
      if (open) {
        await backend.verifyPin(chosen.id, pin);
        onReady(open);
        return;
      }
      if (cash === '') {
        setBusy(false);
        return setError('Hitung uang di laci, lalu ketik jumlahnya. Laci kosong? Ketik 0.');
      }
      // Hitung buta: selisih baru ditunjukkan setelah kasir mengetik hitungannya.
      if (opening.needsReason && !recount) {
        setRecount(true);
        setCash('');
        setBusy(false);
        formRef.current?.querySelector<HTMLInputElement>('input[aria-label="Uang di laci"]')?.focus();
        return;
      }
      if (opening.needsReason && !reason.trim()) {
        setAskReason(true);
        setBusy(false);
        return;
      }
      onReady(
        await backend.openShift({
          cashierId: chosen.id,
          pin,
          counted,
          reason: reason.trim() || undefined,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setPin('');
      setBusy(false);
      pinRef.current?.focus();
    }
  };

  return (
    <div className="staff-screen">
      <header className="staff-head">
        <div>
          <div className="staff-store">{storeName}</div>
          <div className="hint">
            {new Date().toLocaleDateString('id-ID', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
          </div>
        </div>
        <div className="staff-actions">
          {/* Hanya untuk admin: muncul setelah nama admin dipilih, supaya kasir tidak bingung. */}
          {chosen?.role === 'ADMIN' && !open && (
            <button type="button" className="btn btn-topbar" onClick={() => setDevicesOpen(true)}>
              Pengaturan Alat
            </button>
          )}
          {chosen?.role === 'ADMIN' && !open && (
            <button type="button" className="btn btn-topbar" onClick={() => setServerOpen(true)}>
              Pengaturan Server
            </button>
          )}
          {!open && (
            <button type="button" className="btn btn-topbar" onClick={() => setAdding(true)}>
              Tambah Kasir
            </button>
          )}
        </div>
      </header>

      <form
        ref={formRef}
        className="staff-columns"
        onKeyDown={(event) => {
          // Panah atas/bawah memilih nama tanpa mouse; fokus tetap di kolom PIN.
          if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || choices.length === 0) return;
          event.preventDefault();
          const at = choices.findIndex((u) => u.id === userId);
          const step = event.key === 'ArrowDown' ? 1 : -1;
          const next = at === -1 ? 0 : Math.min(choices.length - 1, Math.max(0, at + step));
          setUserId(choices[next]!.id);
          setError(null);
          if (document.activeElement?.closest('.name-list')) pinRef.current?.focus();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <section className="staff-card">
          <h1>{open ? `Lanjutkan shift ${open.cashierName}` : '1. Pilih nama kamu'}</h1>
          {open ? (
            <p className="hint">Shift ini belum ditutup. Hanya {open.cashierName} yang bisa melanjutkan.</p>
          ) : (
            choices.length > 1 && (
              <p className="hint keys-hint">
                <kbd>↑</kbd> <kbd>↓</kbd> pilih nama, lalu ketik PIN
              </p>
            )
          )}
          <div className="name-list" role="group" aria-label="Nama kasir">
            {choices.map((user) => (
              <button
                key={user.id}
                type="button"
                className={`name-btn ${user.id === userId ? 'selected' : ''}`}
                aria-pressed={user.id === userId}
                onClick={() => choose(user)}
              >
                <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
                {user.name}
                {user.role === 'ADMIN' && <span className="role-tag">Admin</span>}
                {user.id === userId && <span className="chosen">✓ dipilih</span>}
              </button>
            ))}
            {choices.length === 0 && <p className="hint">Belum ada kasir. Tekan Tambah Kasir di kanan atas.</p>}
          </div>
        </section>

        <section className="staff-card">
          <h2>2. Ketik PIN</h2>
          <PinInput ref={pinRef} value={pin} onChange={setPin} aria-label="PIN" autoFocus />
          {!open && (
            <>
              <h2>3. Uang di laci</h2>
              <MoneyInput
                aria-label="Uang di laci"
                value={cash}
                onChange={(digits) => {
                  setCash(digits);
                  setAskReason(false);
                }}
              />
              <p className="hint">Hitung semua uang di laci sebelum mulai jualan.</p>
              {recount && !askReason && (
                <div className="short" role="alert" data-testid="recount">
                  Hitungan belum cocok dengan uang yang ditinggal shift sebelumnya. Hitung ulang uang di laci dengan
                  teliti, lalu ketik lagi.
                </div>
              )}
              {askReason && opening.needsReason && (
                <div className="short">
                  <p>
                    Uang di laci {opening.kind === 'kurang' ? 'kurang' : 'lebih'}{' '}
                    <strong>{formatRupiah(Math.abs(opening.difference))}</strong> dibanding saat shift sebelumnya
                    ditutup ({formatRupiah(status.previousDrawer ?? 0)}). Hitung ulang, atau tulis alasannya.
                  </p>
                  <input
                    className="input-big"
                    autoFocus
                    aria-label="Alasan selisih"
                    placeholder="Contoh: diambil pemilik untuk belanja"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
              )}
            </>
          )}
          <ErrorText text={error} />
          {demoHint && <p className="hint">{demoHint}</p>}
          <div className="side-spacer" />
          <button type="submit" className="btn btn-green btn-block btn-big" disabled={busy}>
            <kbd>Enter</kbd> {open ? 'Lanjutkan' : 'Buka Shift'}
          </button>
        </section>
      </form>

      {serverOpen && (
        <ServerSettingsDialog
          backend={backend}
          users={status.users}
          onClose={() => setServerOpen(false)}
          onSaved={() => {
            setServerOpen(false);
            onServerChange?.();
          }}
        />
      )}
      {devicesOpen && (
        <DeviceSettingsDialog
          backend={backend}
          users={status.users}
          onClose={() => setDevicesOpen(false)}
          onSaved={(store) => {
            setDevicesOpen(false);
            onStoreChange?.(store);
          }}
        />
      )}
      {adding && (
        <AddUserDialog
          backend={backend}
          users={status.users}
          onClose={() => setAdding(false)}
          onAdded={(user) => {
            setAdding(false);
            onStatusChange();
            setUserId(user.id);
          }}
        />
      )}
    </div>
  );
}
