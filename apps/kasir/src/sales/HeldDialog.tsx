import { useRef, useState } from 'react';
import { formatRupiah, previewCart, summarizeCart, type Cart } from '@tm/core';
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

/**
 * Daftar transaksi yang ditahan. Tiap baris menyebut nama barang dan totalnya,
 * dan isi lengkap baris yang dipilih tampil di sebelah kanan, supaya kasir
 * langsung tahu belanjaan mana milik pembeli yang kembali.
 */
export function HeldDialog({ held, onResume, onClose }: HeldDialogProps) {
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const chosen = held[Math.min(active, held.length - 1)];
  const chosenSummary = chosen ? summarizeCart(chosen.cart) : null;

  const focusAt = (index: number) => {
    const buttons = listRef.current?.querySelectorAll('button');
    if (!buttons || buttons.length === 0) return;
    const next = Math.min(buttons.length - 1, Math.max(0, index));
    buttons[next]?.focus();
  };

  return (
    <Modal title="Transaksi Ditahan" onClose={onClose} wide>
      <p className="hint">
        Pilih dengan <kbd>↑</kbd> <kbd>↓</kbd> atau angka <kbd>1</kbd>-<kbd>{held.length}</kbd>, lalu <kbd>Enter</kbd>{' '}
        untuk melanjutkan.
      </p>
      <div className="held-layout">
        <ul
          ref={listRef}
          className="held-list"
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              focusAt(active + (event.key === 'ArrowDown' ? 1 : -1));
              return;
            }
            const number = Number(event.key);
            if (Number.isInteger(number) && number >= 1 && number <= held.length) {
              event.preventDefault();
              focusAt(number - 1);
            }
          }}
        >
          {held.map((item, i) => {
            const summary = summarizeCart(item.cart);
            const preview = previewCart(item.cart);
            const time = item.heldAt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={`held-item ${i === active ? 'active' : ''}`}
                  aria-label={`Lanjutkan belanjaan nomor ${i + 1}`}
                  autoFocus={i === 0}
                  onFocus={() => setActive(i)}
                  onClick={() => onResume(item.id)}
                >
                  <span className="held-number">{i + 1}</span>
                  <span className="held-body">
                    <span className="held-top">
                      <span>
                        Jam {time} · {preview.kinds} jenis barang
                      </span>
                      <strong>{formatRupiah(summary.total)}</strong>
                    </span>
                    <span className="held-names">
                      <span className="held-names-text">{preview.names.join(', ')}</span>
                      {preview.more > 0 && <em>+{preview.more} lainnya</em>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {chosen && chosenSummary && (
          <section className="held-detail" aria-label={`Isi belanjaan nomor ${active + 1}`}>
            <h3>Isi belanjaan nomor {active + 1}</h3>
            <ul>
              {chosenSummary.lines.map((line) => (
                <li key={line.key}>
                  <span className="held-qty">
                    {line.qty} {line.unitName}
                  </span>
                  <span className="held-line-name">{line.product.name}</span>
                  <span className="held-line-price">{line.hasPrice ? formatRupiah(line.subtotal) : '-'}</span>
                </li>
              ))}
            </ul>
            <p className="held-total">
              <span>Total</span>
              <strong>{formatRupiah(chosenSummary.total)}</strong>
            </p>
          </section>
        )}
      </div>
    </Modal>
  );
}
