import { formatRupiah, type Product } from '@tm/core';
import { Modal } from '../ui/Modal';

interface PriceCheckDialogProps {
  product: Product;
  onClose: () => void;
  onAdd: (unitIndex: number) => void;
}

/** Hasil Cek Harga: semua satuan, harga grosir, dan stok. Tidak masuk keranjang. */
export function PriceCheckDialog({ product, onClose, onAdd }: PriceCheckDialogProps) {
  const smallest = product.units[0]?.name ?? '';
  return (
    <Modal title="Cek Harga" onClose={onClose}>
      <p className="price-check-name">{product.name}</p>
      <table className="price-table">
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
                    <button type="button" className="btn btn-grey" onClick={() => onAdd(unitIndex)}>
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
    </Modal>
  );
}
