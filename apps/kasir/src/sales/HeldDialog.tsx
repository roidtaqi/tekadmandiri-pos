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
      <p className="hint">
        Pilih belanjaan yang mau dilanjutkan dengan <kbd>↑</kbd> <kbd>↓</kbd>, lalu <kbd>Enter</kbd>.
      </p>
      <ul
        className="search-results"
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          const buttons = [...event.currentTarget.querySelectorAll('button')];
          const at = buttons.indexOf(event.target as HTMLButtonElement);
          event.preventDefault();
          const step = event.key === 'ArrowDown' ? 1 : -1;
          buttons[Math.min(buttons.length - 1, Math.max(0, at + step))]?.focus();
        }}
      >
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
