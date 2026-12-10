import { formatRupiah, summarizeCart, type Cart } from '@tm/core';
import { Modal } from '../ui/Modal';

export interface HeldCart {
  id: string;
  heldAt: Date;
  cart: Cart;
}

interface HeldDialogProps {
  held: HeldCart[];
  onResume: (id: string) => void;
  onClose: () => void;
}

export function HeldDialog({ held, onResume, onClose }: HeldDialogProps) {
  return (
    <Modal title="Transaksi Ditahan" onClose={onClose}>
      <p className="hint">Pilih belanjaan yang mau dilanjutkan.</p>
      <ul className="search-results">
        {held.map((item, i) => {
          const summary = summarizeCart(item.cart);
          const time = item.heldAt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
          return (
            <li key={item.id}>
              <button type="button" className="btn btn-grey" autoFocus={i === 0} onClick={() => onResume(item.id)}>
                Lanjutkan
              </button>
              <span className="result-name">
                Jam {time}, {summary.itemCount} barang
              </span>
              <span className="result-price">{formatRupiah(summary.total)}</span>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
