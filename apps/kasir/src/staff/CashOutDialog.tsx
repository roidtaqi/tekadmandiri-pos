import { parseRupiah } from '@tm/core';
import { useRef, useState } from 'react';
import type { KasirBackend } from '../backend';
import { Modal } from '../ui/Modal';
import { ErrorText, MoneyInput, errorMessage } from './fields';

const COMMON_REASONS = ['Beli galon', 'Beli plastik', 'Beli es batu', 'Uang bensin'];

interface CashOutDialogProps {
  backend: KasirBackend;
  shiftId: string;
  onDone: (amount: number, reason: string) => void;
  onClose: () => void;
}

/** Catat uang keluar dari laci (misalnya beli galon). Cukup dengan alasan. */
export function CashOutDialog({ backend, shiftId, onDone, onClose }: CashOutDialogProps) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saveRef = useRef<HTMLButtonElement>(null);

  const submit = async () => {
    const value = parseRupiah(amount);
    if (value <= 0) return setError('Isi jumlah uang yang keluar.');
    if (!reason.trim()) return setError('Tulis untuk apa uangnya, misalnya: beli galon.');
    setBusy(true);
    try {
      await backend.addCashMovement({
        shiftId,
        direction: 'OUT',
        amount: value,
        reason: reason.trim(),
      });
      onDone(value, reason.trim());
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Kas Keluar" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field-label">
          Jumlah uang keluar
          <MoneyInput aria-label="Jumlah uang keluar" autoFocus value={amount} onChange={setAmount} />
        </label>
        <label className="field-label">
          Untuk apa
          <input
            className="input-big"
            aria-label="Untuk apa"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <div className="reason-chips">
          {COMMON_REASONS.map((text) => (
            <button
              key={text}
              type="button"
              className="btn btn-grey btn-small"
              onClick={() => {
                setReason(text);
                // Pindahkan fokus ke Simpan supaya Enter langsung menyimpan.
                saveRef.current?.focus();
              }}
            >
              {text}
            </button>
          ))}
        </div>
        <ErrorText text={error} />
        <button type="submit" className="btn btn-green btn-block" disabled={busy} ref={saveRef}>
          <kbd>Enter</kbd> Simpan
        </button>
      </form>
    </Modal>
  );
}
