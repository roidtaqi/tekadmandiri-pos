import {
  COUNT_DENOMINATIONS,
  checkCash,
  countTotal,
  formatNumber,
  formatRupiah,
  parseRupiah,
  type CashCheck,
} from '@tm/core';
import { useState } from 'react';
import type { ClosedShift, KasirBackend, Shift, ShiftSummary, StaffUser } from '../backend';
import { Modal } from '../ui/Modal';
import { ErrorText, MoneyInput, PinInput, errorMessage } from './fields';

interface CloseShiftScreenProps {
  backend: KasirBackend;
  shift: Shift;
  admins: StaffUser[];
  onClosed: (result: ClosedShift) => void;
  onCancel: () => void;
}

type Step = 'count' | 'check' | 'done';

/**
 * Tutup shift dengan hitung buta: kasir mengisi jumlah lembar/keping tiap
 * pecahan dulu. Jumlah seharusnya dan selisih baru tampil setelah itu.
 * Bila hitungan pertama belum cocok, kasir diminta menghitung ulang sekali
 * (tanpa diberi tahu besar selisihnya) sebelum diminta alasan.
 */
export function CloseShiftScreen({ backend, shift, admins, onClosed, onCancel }: CloseShiftScreenProps) {
  const [step, setStep] = useState<Step>('count');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<ShiftSummary | null>(null);
  const [reason, setReason] = useState('');
  const [adminId, setAdminId] = useState(admins[0]?.id ?? '');
  const [adminPin, setAdminPin] = useState('');
  const [left, setLeft] = useState('');
  const [result, setResult] = useState<ClosedShift | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 0 = hitungan pertama, 1 = sudah diminta hitung ulang karena belum cocok.
  const [recount, setRecount] = useState(0);

  const notes = Object.fromEntries(
    Object.entries(counts)
      .filter(([, value]) => value !== '')
      .map(([denomination, value]) => [denomination, Number(value)]),
  );
  const counted = countTotal(notes);
  const check: CashCheck | null = summary ? checkCash(counted, summary.expectedCash) : null;

  const toCheck = async () => {
    setError(null);
    setBusy(true);
    try {
      const fresh = await backend.shiftSummary(shift.id);
      setSummary(fresh);
      if (recount === 0 && checkCash(counted, fresh.expectedCash).kind !== 'pas') {
        // Belum cocok: hitung ulang dari awal dulu, selisihnya belum ditampilkan.
        setRecount(1);
        setCounts({});
      } else {
        setStep('check');
      }
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  const close = async () => {
    if (!check) return;
    setError(null);
    if (check.needsReason && !reason.trim()) return setError('Ada selisih. Tulis alasannya dulu.');
    if (check.needsAdminPin && !adminPin) return setError('Selisih lebih dari Rp20.000. Admin perlu mengetik PIN.');
    if (left === '') return setError('Isi uang yang ditinggal di laci untuk shift berikutnya. Tidak ada? Ketik 0.');
    setBusy(true);
    try {
      const closed = await backend.closeShift({
        shiftId: shift.id,
        notes,
        leftInDrawer: parseRupiah(left),
        reason: reason.trim() || undefined,
        approver: check.needsAdminPin ? { userId: adminId, pin: adminPin } : undefined,
      });
      setResult(closed);
      setStep('done');
    } catch (err) {
      setError(errorMessage(err));
      setAdminPin('');
    }
    setBusy(false);
  };

  if (step === 'done' && result) {
    return (
      <Modal title="Shift ditutup" onClose={() => onClosed(result)}>
        <dl className="recap">
          <dt>Hasil hitungan</dt>
          <dd>{formatRupiah(result.countedCash)}</dd>
          <dt>Ditinggal di laci</dt>
          <dd>{formatRupiah(result.leftInDrawer)}</dd>
          <dt>Disetor ke pemilik</dt>
          <dd>
            <strong>{formatRupiah(result.countedCash - result.leftInDrawer)}</strong>
          </dd>
        </dl>
        <button type="button" className="btn btn-green btn-block" autoFocus onClick={() => onClosed(result)}>
          <kbd>Enter</kbd> Selesai
        </button>
      </Modal>
    );
  }

  return (
    <Modal title={`Tutup Shift ${shift.cashierName}`} onClose={onCancel} wide>
      {step === 'count' ? (
        <form
          key={recount}
          onSubmit={(event) => {
            event.preventDefault();
            void toCheck();
          }}
        >
          {recount > 0 && (
            <div className="notice notice-warning" role="alert" data-testid="recount">
              Hitungan belum cocok dengan catatan. Hitung ulang semua uang di laci dengan teliti, lalu isi lagi dari awal.
            </div>
          )}
          <p className="hint">
            Hitung semua uang di laci. Isi jumlah lembar atau keping tiap pecahan. Yang tidak ada biarkan kosong.
            Pindah kolom dengan <kbd>↑</kbd> <kbd>↓</kbd>.
          </p>
          <div
            className="count-grid"
            onKeyDown={(event) => {
              // Panah atas/bawah pindah ke pecahan sebelumnya/berikutnya.
              if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
              const inputs = [...event.currentTarget.querySelectorAll('input')];
              const at = inputs.indexOf(event.target as HTMLInputElement);
              if (at === -1) return;
              event.preventDefault();
              inputs[Math.min(inputs.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
            }}
          >
            {COUNT_DENOMINATIONS.map((denomination, i) => {
              const key = String(denomination);
              const value = counts[key] ?? '';
              return (
                <label key={key} className="count-row">
                  <span className="count-label">{formatRupiah(denomination)}</span>
                  <span className="count-x">×</span>
                  <input
                    className="input-big count-input"
                    inputMode="numeric"
                    autoFocus={i === 0}
                    aria-label={`Jumlah ${formatRupiah(denomination)}`}
                    value={value}
                    onChange={(e) =>
                      setCounts({
                        ...counts,
                        [key]: e.target.value.replace(/\D/g, '').slice(0, 4),
                      })
                    }
                  />
                  <span className="count-sub">{value ? formatNumber(denomination * Number(value)) : ''}</span>
                </label>
              );
            })}
          </div>
          <div className="count-total">
            <span>Total hitungan</span>
            <strong data-testid="counted">{formatRupiah(counted)}</strong>
          </div>
          <ErrorText text={error} />
          <button type="submit" className="btn btn-green btn-block" disabled={busy}>
            <kbd>Enter</kbd> Lanjut
          </button>
        </form>
      ) : (
        summary &&
        check && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void close();
            }}
          >
            <dl className="recap">
              <dt>Modal awal</dt>
              <dd>{formatRupiah(summary.openingCounted)}</dd>
              <dt>Penjualan tunai ({summary.transactions} transaksi)</dt>
              <dd>{formatRupiah(summary.cashSales)}</dd>
              {summary.cashIn > 0 && (
                <>
                  <dt>Kas masuk</dt>
                  <dd>{formatRupiah(summary.cashIn)}</dd>
                </>
              )}
              {summary.cashOut > 0 && (
                <>
                  <dt>Kas keluar</dt>
                  <dd>−{formatRupiah(summary.cashOut)}</dd>
                </>
              )}
              <dt>Seharusnya di laci</dt>
              <dd>{formatRupiah(summary.expectedCash)}</dd>
              <dt>Hasil hitungan</dt>
              <dd>{formatRupiah(counted)}</dd>
            </dl>
            <div className={`change ${check.kind === 'pas' ? '' : 'change-warning'}`} data-testid="difference">
              <div className="change-row">
                <span>{check.kind === 'pas' ? 'Uang pas' : check.kind === 'lebih' ? 'Uang lebih' : 'Uang kurang'}</span>
                <strong>{formatRupiah(Math.abs(check.difference))}</strong>
              </div>
            </div>

            {check.needsReason && (
              <label className="field-label">
                Alasan selisih
                <input
                  className="input-big"
                  autoFocus
                  value={reason}
                  placeholder="Contoh: salah memberi kembalian"
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            )}
            {check.needsAdminPin && (
              <div className="two-col">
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
              </div>
            )}
            <label className="field-label">
              Uang yang ditinggal di laci untuk shift berikutnya
              <MoneyInput
                aria-label="Uang ditinggal di laci"
                value={left}
                onChange={setLeft}
                autoFocus={!check.needsReason}
              />
            </label>
            <ErrorText text={error} />
            <div className="confirm-actions">
              <button type="button" className="btn btn-grey" onClick={() => setStep('count')}>
                Hitung Ulang
              </button>
              <button type="submit" className="btn btn-green" disabled={busy}>
                <kbd>Enter</kbd> Tutup Shift
              </button>
            </div>
          </form>
        )
      )}
    </Modal>
  );
}
