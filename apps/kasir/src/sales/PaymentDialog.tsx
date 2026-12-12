import {
  formatNumber,
  formatRupiah,
  parseRupiah,
  quickCashOptions,
  settlePayment,
  type PaymentResult,
  type Rupiah,
} from '@tm/core';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Modal } from '../ui/Modal';

type Mode = 'CASH' | 'QRIS' | 'TRANSFER';

interface PaymentDialogProps {
  total: Rupiah;
  busy: boolean;
  onFinish: (payment: PaymentResult) => void;
  onClose: () => void;
}

/** Kembalian sebesar ini atau lebih perlu dipastikan kasir. */
export const BIG_CHANGE = 100_000;

const NON_CASH_TEXT: Record<'QRIS' | 'TRANSFER', string> = {
  QRIS: 'Minta pembeli scan QRIS toko',
  TRANSFER: 'Minta pembeli transfer ke rekening toko',
};

/**
 * Layar bayar. Kasir cukup mengetik uang yang diterima (atau tekan tombol
 * pecahan), kembalian langsung tampil besar. Bila uang tunai kurang, sisanya
 * bisa dibayar lewat QRIS atau transfer.
 */
export function PaymentDialog({ total, busy, onFinish, onClose }: PaymentDialogProps) {
  const [mode, setMode] = useState<Mode>('CASH');
  const [cashText, setCashText] = useState('');
  const [remainder, setRemainder] = useState<'QRIS' | 'TRANSFER' | null>(null);
  const [bigChangeOk, setBigChangeOk] = useState(false);
  const submittedRef = useRef(false);

  // Bila penyimpanan gagal (busy kembali false), kasir boleh menekan Selesai lagi.
  useEffect(() => {
    if (!busy) submittedRef.current = false;
  }, [busy]);
  const finishRef = useRef<HTMLButtonElement>(null);
  const focusFinishNext = useRef(false);

  useEffect(() => {
    if (focusFinishNext.current) {
      focusFinishNext.current = false;
      finishRef.current?.focus();
    }
  });

  // Setelah memilih QRIS/Transfer, Enter langsung berarti "Sudah diterima".
  useEffect(() => {
    if (mode !== 'CASH' || remainder !== null) finishRef.current?.focus();
  }, [mode, remainder]);

  const cash = mode === 'CASH' ? parseRupiah(cashText) : 0;
  const shortBy = Math.max(0, total - cash);
  const nonCash: 'QRIS' | 'TRANSFER' | null = mode === 'CASH' ? (cash > 0 && shortBy > 0 ? remainder : null) : mode;
  const canFinish = !busy && (mode !== 'CASH' || cash >= total || (cash > 0 && remainder !== null));
  // Kembalian Rp100.000 atau lebih berarti ada lembar uang yang tidak perlu:
  // hampir pasti salah ketik (misalnya 500.000 padahal 50.000).
  const bigChange = mode === 'CASH' && cash - total >= BIG_CHANGE;
  const needsCheck = bigChange && !bigChangeOk;

  const finish = () => {
    if (!canFinish || submittedRef.current) return;
    if (needsCheck) {
      setBigChangeOk(true);
      return;
    }
    submittedRef.current = true;
    onFinish(settlePayment(total, cash, nonCash));
  };

  const chooseMode = (next: Mode) => {
    setMode(next);
    setRemainder(null);
    if (next !== 'CASH') setCashText('');
  };

  const options = mode === 'CASH' ? quickCashOptions(total) : [];
  const optionIndex = cashText === '' ? -1 : options.indexOf(cash);
  const showRemainder = mode === 'CASH' && cash > 0 && shortBy > 0;

  // Tombol panah supaya kasir tidak perlu mouse:
  // atas/bawah memilih pecahan uang, kiri/kanan memilih cara bayar
  // (atau cara bayar sisa bila uang tunai kurang).
  const onArrow = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (options.length === 0) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = optionIndex === -1 ? 0 : Math.min(options.length - 1, Math.max(0, optionIndex + step));
      setCashText(String(options[next]));
      setRemainder(null);
      setBigChangeOk(false);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const step = event.key === 'ArrowRight' ? 1 : -1;
      if (showRemainder) {
        const list = ['QRIS', 'TRANSFER'] as const;
        const at = remainder === null ? (step === 1 ? -1 : list.length) : list.indexOf(remainder);
        setRemainder(list[Math.min(list.length - 1, Math.max(0, at + step))]!);
      } else {
        const list: Mode[] = ['CASH', 'QRIS', 'TRANSFER'];
        const next = list[Math.min(list.length - 1, Math.max(0, list.indexOf(mode) + step))]!;
        if (next !== mode) chooseMode(next);
      }
    }
  };

  return (
    <Modal title="Bayar" onClose={onClose} wide>
      <form
        className="pay"
        onKeyDown={onArrow}
        onSubmit={(event) => {
          event.preventDefault();
          finish();
        }}
      >
        <div className="pay-total">
          <span>Total belanja</span>
          <strong data-testid="pay-total">{formatRupiah(total)}</strong>
        </div>

        <div className="pay-methods" role="group" aria-label="Cara bayar">
          {(
            [
              ['CASH', 'Tunai'],
              ['QRIS', 'QRIS'],
              ['TRANSFER', 'Transfer'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`btn btn-method ${mode === value ? 'selected' : ''}`}
              aria-pressed={mode === value}
              onClick={() => chooseMode(value)}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'CASH' ? (
          <>
            <label className="field-label">
              <span className="label-row">
                Uang diterima
                <span className="keys-hint">
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> pilih uang · <kbd>←</kbd>
                  <kbd>→</kbd> cara bayar
                </span>
              </span>
              <input
                className="input-big input-number"
                autoFocus
                inputMode="numeric"
                aria-label="Uang diterima"
                placeholder="0"
                value={cashText === '' ? '' : formatNumber(parseRupiah(cashText))}
                onChange={(event) => {
                  setCashText(event.target.value.replace(/\D/g, '').slice(0, 10));
                  setRemainder(null);
                  setBigChangeOk(false);
                }}
              />
            </label>
            <div className="quick-cash">
              {options.map((amount, i) => (
                <button
                  key={amount}
                  type="button"
                  className={`btn btn-grey ${i === optionIndex ? 'selected' : ''}`}
                  aria-pressed={i === optionIndex}
                  onClick={() => {
                    setCashText(String(amount));
                    setRemainder(null);
                    // Setelah memilih pecahan, Enter langsung menyelesaikan.
                    focusFinishNext.current = true;
                  }}
                >
                  {i === 0 ? 'Uang Pas' : formatRupiah(amount)}
                </button>
              ))}
            </div>

            {cash >= total && cash > 0 && (
              <div className={`change ${bigChange ? 'change-warning' : ''}`} data-testid="change">
                <div className="change-row">
                  <span>Kembalian</span>
                  <strong>{formatRupiah(cash - total)}</strong>
                </div>
                {bigChange && (
                  <p className="change-alert" role="alert">
                    Kembalian sangat besar. Periksa lagi uang yang diterima: benar {formatRupiah(cash)}?
                  </p>
                )}
              </div>
            )}

            {showRemainder && (
              <div className="short">
                <p>
                  Uang kurang <strong>{formatRupiah(shortBy)}</strong>. Sisanya dibayar pakai (<kbd>←</kbd>{' '}
                  <kbd>→</kbd>):
                </p>
                <div className="pay-methods">
                  {(['QRIS', 'TRANSFER'] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`btn btn-method ${remainder === value ? 'selected' : ''}`}
                      aria-pressed={remainder === value}
                      onClick={() => setRemainder(value)}
                    >
                      {value === 'QRIS' ? 'QRIS' : 'Transfer'}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : null}

        {nonCash && (
          <div className="noncash">
            <p>
              {NON_CASH_TEXT[nonCash]} sebesar <strong>{formatRupiah(mode === 'CASH' ? shortBy : total)}</strong>.
            </p>
            <p>Cek notifikasi uang masuk, lalu tekan tombol di bawah.</p>
          </div>
        )}

        <button type="submit" className="btn btn-green btn-block btn-finish" disabled={!canFinish} ref={finishRef}>
          {nonCash
            ? 'Enter Sudah diterima, Selesai'
            : bigChangeOk && bigChange
              ? `Enter Ya, uang ${formatRupiah(cash)} benar`
              : 'Enter Selesai'}
        </button>
      </form>
    </Modal>
  );
}
