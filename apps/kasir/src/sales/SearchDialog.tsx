import { formatRupiah, searchProducts, type Product, type SearchIndexEntry } from '@tm/core';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Modal } from '../ui/Modal';

export interface SearchChoice {
  product: Product;
  unitIndex: number;
}

interface SearchDialogProps {
  index: readonly SearchIndexEntry[];
  initialQuery?: string;
  title: string;
  onChoose: (choice: SearchChoice) => void;
  onClose: () => void;
}

function retailPrice(product: Product, unitIndex: number): string {
  const tiers = product.units[unitIndex]?.tiers ?? [];
  const lowestQty = [...tiers].sort((a, b) => a.minQty - b.minQty)[0];
  return lowestQty ? formatRupiah(lowestQty.price) : 'Belum ada harga';
}

/** Cari barang berdasarkan nama atau kode. Setiap satuan tampil sebagai baris sendiri. */
export function SearchDialog({ index, initialQuery = '', title, onChoose, onClose }: SearchDialogProps) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const rows = useMemo<SearchChoice[]>(
    () =>
      searchProducts(index, query, 50).flatMap((product) =>
        product.units.map((_, unitIndex) => ({ product, unitIndex })),
      ),
    [index, query],
  );

  // Baris yang dipilih dengan panah selalu terlihat: daftar ikut bergulir sendiri.
  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active, rows]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((value) => Math.min(rows.length - 1, value + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((value) => Math.max(0, value - 1));
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      // Lompat 5 baris sekaligus untuk daftar panjang.
      event.preventDefault();
      const step = event.key === 'PageDown' ? 5 : -5;
      setActive((value) => Math.min(rows.length - 1, Math.max(0, value + step)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const row = rows[active];
      if (row) onChoose(row);
    }
  };

  return (
    <Modal title={title} onClose={onClose} wide>
      <input
        className="input-big"
        autoFocus
        placeholder="Ketik nama barang, misalnya: indomie goreng"
        aria-label="Nama barang"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <p className="hint">Panah atas/bawah untuk memilih (daftar ikut bergulir), Enter untuk memasukkan.</p>
      <ul ref={listRef} className="search-results" role="listbox" aria-label="Hasil pencarian">
        {rows.map((row, i) => {
          const unit = row.product.units[row.unitIndex]!;
          const noPrice = unit.tiers.length === 0;
          return (
            <li
              key={`${row.product.id}:${row.unitIndex}`}
              role="option"
              aria-selected={i === active}
              className={`${i === active ? 'active' : ''} ${noPrice ? 'no-price' : ''}`.trim()}
              onMouseEnter={() => setActive(i)}
              onClick={() => onChoose(row)}
            >
              <span className="result-name">{row.product.name}</span>
              <span className="result-unit">
                {unit.name}
                {unit.contents > 1 ? ` (isi ${unit.contents})` : ''}
              </span>
              <span className="result-price">{retailPrice(row.product, row.unitIndex)}</span>
            </li>
          );
        })}
        {query.trim() !== '' && rows.length === 0 && (
          <li className="empty">Barang tidak ditemukan. Coba ketik sebagian nama saja.</li>
        )}
      </ul>
    </Modal>
  );
}
