import { formatRupiah, type Product } from '@tm/core';
import type { KeyboardEvent } from 'react';
import { Modal } from '../ui/Modal';

interface PriceCheckDialogProps {
  product: Product;
  /** Satuan yang dipilih di pencarian; tombol Masukkan-nya langsung menyala. */
  unitIndex?: number;
  onClose: () => void;
  onAdd: (unitIndex: number) => void;
}

/**
 * Hasil Cek Harga: semua satuan, harga grosir, dan stok. Barang baru masuk
 * keranjang bila kasir menekan Enter (atau tombol Masukkan); Esc kembali tanpa memasukkan.
 */
export function PriceCheckDialog({ product, unitIndex: chosen = 0, onClose, onAdd }: PriceCheckDialogProps) {
  const smallest = product.units[0]?.name ?? '';
  const priced = product.units.flatMap((unit, i) => (unit.tiers.length > 0 ? [i] : []));
  const focusIndex = priced.includes(chosen) ? chosen : priced[0];

  // Panah atas/bawah pindah antar tombol Masukkan (satuan lain), Enter memasukkan.
  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (event.key === 'Enter' && event.repeat) {
      // Enter yang ditahan dari layar cari tidak boleh langsung memasukkan barang.
      event.preventDefault();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? Math.min(buttons.length - 1, at + 1) : Math.max(0, at - 1);
    buttons[next]?.focus();
  };

  return (
    <Modal title="Cek Harga" onClose={onClose}>
      <p className="price-check-name">{product.name}</p>
      <table className="price-table" onKeyDown={onKeyDown}>
        <thead>
          <tr>
            <th>Satuan</th>
            <th>Beli</th>
            <th>Harga</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {product.units.map((unit, unitIndex) => {
            const tiers = [...unit.tiers].sort((a, b) => a.minQty - b.minQty);
            if (tiers.length === 0) {
              return (
                <tr key={unit.name}>
                  <td>{unit.name}</td>
                  <td colSpan={2}>Belum ada harga</td>
                  <td />
                </tr>
              );
            }
            return tiers.map((tier, i) => (
              <tr key={`${unit.name}-${tier.minQty}`}>
                <td>{i === 0 ? `${unit.name}${unit.contents > 1 ? ` (isi ${unit.contents})` : ''}` : ''}</td>
                <td>{i === 0 ? '1 atau lebih' : `${tier.minQty} atau lebih`}</td>
                <td className="num">{formatRupiah(tier.price)}</td>
                <td>
                  {i === 0 && (
                    <button
                      type="button"
                      className="btn btn-grey"
                      autoFocus={unitIndex === focusIndex}
                      aria-label={`Masukkan ${unit.name}`}
                      onClick={() => onAdd(unitIndex)}
                    >
                      Masukkan
                    </button>
                  )}
                </td>
              </tr>
            ));
          })}
        </tbody>
      </table>
      <p className="price-check-stock">
        Stok: {product.stock} {smallest}
      </p>
      <p className="hint">
        {focusIndex === undefined
          ? 'Barang ini belum punya harga. Tekan Esc untuk kembali.'
          : 'Enter = masukkan ke keranjang. Panah atas/bawah = pilih satuan lain. Esc = kembali tanpa memasukkan.'}
      </p>
    </Modal>
  );
}
