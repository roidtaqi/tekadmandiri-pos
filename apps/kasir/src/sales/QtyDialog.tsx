import { MAX_QTY } from '@tm/core';
import { useState } from 'react';
import { Modal } from '../ui/Modal';

/** Jumlah di atas ini dianggap tidak biasa dan perlu dipastikan dulu. */
export const LARGE_QTY = 50;

interface QtyDialogProps {
  productName: string;
  unitName: string;
  unitContents: number;
  /** Stok tercatat dalam satuan terkecil. */
  stock: number;
  initialQty: number;
  onSave: (qty: number) => void;
  onClose: () => void;
}

/** Alasan jumlah perlu dipastikan, atau null bila jumlahnya wajar. */
export function qtyWarning(qty: number, unitName: string, unitContents: number, stock: number): string | null {
  const overStock = stock > 0 && qty * unitContents > stock;
  if (qty < LARGE_QTY && !overStock) return null;
  const stockText = overStock ? ` Stok tercatat hanya ${Math.floor(stock / unitContents)} ${unitName}.` : '';
  return `Jumlah ${qty} ${unitName} cukup banyak.${stockText} Sudah benar?`;
}

export function QtyDialog({ productName, unitName, unitContents, stock, initialQty, onSave, onClose }: QtyDialogProps) {
  const [value, setValue] = useState(String(initialQty));
  const [confirmed, setConfirmed] = useState(false);
  const qty = Number(value.replace(/\D/g, ''));
  const warning = qty > initialQty ? qtyWarning(qty, unitName, unitContents, stock) : null;
  const needsConfirm = warning !== null && !confirmed;

  return (
    <Modal title="Ubah Jumlah" onClose={onClose}>
      <p className="price-check-name">{productName}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (qty < 0 || qty > MAX_QTY) return;
          // Jumlah besar: Enter pertama hanya memunculkan peringatan, Enter kedua menyimpan.
          if (needsConfirm) setConfirmed(true);
          else onSave(qty);
        }}
      >
        <label className="field-label">
          Jumlah ({unitName})
          <input
            className="input-big input-number"
            autoFocus
            inputMode="numeric"
            value={value}
            onFocus={(event) => event.target.select()}
            onChange={(event) => {
              setValue(event.target.value.replace(/\D/g, '').slice(0, 4));
              setConfirmed(false);
            }}
          />
        </label>
        {confirmed && warning ? (
          <p className="warning" role="alert">
            {warning}
          </p>
        ) : (
          <p className="hint">Isi 0 untuk menghapus barang ini.</p>
        )}
        <button type="submit" className="btn btn-green btn-block">
          {confirmed && warning ? `Enter Ya, simpan ${qty} ${unitName}` : 'Enter Simpan'}
        </button>
      </form>
    </Modal>
  );
}
