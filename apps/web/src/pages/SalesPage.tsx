import { useState } from 'react';
import { api, type SaleRow, type Summary } from '../api';
import { addDays, formatRupiah, longDay, METHOD_LABEL } from '../format';
import { useData } from '../useData';

/** Daftar transaksi per hari. Ketuk transaksi untuk melihat barangnya. */
export function SalesPage({ onExpired }: { onExpired: () => void }) {
  const [day, setDay] = useState<string | null>(null);
  const today = useData('today', () => api<Summary>('ringkasan?period=hari'), onExpired);
  const date = day ?? today.data?.to ?? null;
  const sales = useData(
    date ?? '',
    () => (date ? api<{ sales: SaleRow[] }>(`penjualan?date=${date}`) : Promise.resolve({ sales: [] })),
    onExpired,
  );
  const [open, setOpen] = useState<string | null>(null);
  const list = sales.data?.sales ?? [];
  const paid = list.filter((s) => s.status === 'PAID');

  return (
    <div className="page">
      <header className="page-head sticky">
        <h1>Penjualan</h1>
        <div className="day-nav">
          <button type="button" className="btn btn-grey" aria-label="Hari sebelumnya" onClick={() => date && setDay(addDays(date, -1))}>
            ‹
          </button>
          <span className="day-label">{date ? longDay(date) : 'Memuat...'}</span>
          <button
            type="button"
            className="btn btn-grey"
            aria-label="Hari berikutnya"
            disabled={!date || date === today.data?.to}
            onClick={() => date && setDay(addDays(date, 1))}
          >
            ›
          </button>
        </div>
      </header>

      {sales.error && (
        <p className="error" role="alert">
          {sales.error}
        </p>
      )}
      <section className="card list">
        <div className="row-head">
          <h2>{paid.length} transaksi</h2>
          <b>{formatRupiah(paid.reduce((sum, s) => sum + s.total, 0))}</b>
        </div>
        {list.length === 0 && <p className="muted">{sales.loading ? 'Memuat...' : 'Tidak ada transaksi.'}</p>}
        {list.map((s) => (
          <div key={s.id} className="sale">
            <button
              type="button"
              className="row row-button"
              aria-expanded={open === s.id}
              onClick={() => setOpen(open === s.id ? null : s.id)}
            >
              <div>
                <b>{s.time.replace(':', '.')}</b> <span className="muted">· {s.cashier}</span>
                <div className="small muted">
                  {s.methods.map((m) => METHOD_LABEL[m] ?? m).join(' + ')} · {s.items.length} barang
                  {s.status === 'VOID' && <span className="bad"> · dibatalkan</span>}
                </div>
              </div>
              <b className={s.status === 'VOID' ? 'strike' : ''}>{formatRupiah(s.total)}</b>
            </button>
            {open === s.id && (
              <div className="sale-items">
                <div className="small muted">{s.receiptNumber}</div>
                {s.items.map((item, i) => (
                  <div key={i} className="row small">
                    <span>
                      {item.qty} {item.unit} {item.name}
                    </span>
                    <span>{formatRupiah(item.subtotal)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
