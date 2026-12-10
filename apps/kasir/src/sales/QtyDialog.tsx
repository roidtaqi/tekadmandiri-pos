import { MAX_QTY } from '@tm/core';
import { useState } from 'react';
import { Modal } from '../ui/Modal';

interface QtyDialogProps {
  productName: string;
  unitName: string;
  initialQty: number;
  onSave: (qty: number) => void;
  onClose: () => void;
}

export function QtyDialog({ productName, unitName, initialQty, onSave, onClose }: QtyDialogProps) {
  const [value, setValue] = useState(String(initialQty));
  const qty = Number(value.replace(/\D/g, ''));

  return (
    <Modal title="Ubah Jumlah" onClose={onClose}>
      <p className="price-check-name">{productName}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (qty >= 0 && qty <= MAX_QTY) onSave(qty);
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
            onChange={(event) => setValue(event.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </label>
        <p className="hint">Isi 0 untuk menghapus barang ini.</p>
        <button type="submit" className="btn btn-green btn-block">
          Enter Simpan
        </button>
      </form>
    </Modal>
  );
}
