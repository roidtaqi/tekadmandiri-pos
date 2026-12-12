import { api, type Summary } from '../api';
import { clock, formatRupiah, shortDay } from '../format';
import { useData } from '../useData';
import { DrawerNote } from './SummaryPage';

/** Shift kasir 7 hari terakhir (selisih laci dan alasannya) dan kas keluar. */
export function ShiftPage({ onExpired }: { onExpired: () => void }) {
  const { data, error, loading } = useData('7hari', () => api<Summary>('ringkasan?period=7hari'), onExpired);
  const withDiff = data?.cashiers.filter((c) => c.closedAt && (c.difference ?? 0) !== 0).length ?? 0;

  return (
    <div className="page">
      <header className="page-head sticky">
        <h1>Shift & Kas</h1>
        <div className="muted small">7 hari terakhir</div>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        <p className="muted">{loading ? 'Memuat...' : ''}</p>
      ) : (
        <div className="grid">
          <section className="card list">
            <div className="row-head">
              <h2>Shift kasir</h2>
              {withDiff > 0 ? <span className="pill pill-amber">{withDiff} ada selisih</span> : null}
            </div>
            {data.cashiers.length === 0 && <p className="muted">Belum ada shift.</p>}
            {data.cashiers.map((c) => (
              <div key={c.shiftId} className="row">
                <div>
                  <b>{c.name}</b>{' '}
                  <span className="muted">
                    · {shortDay(c.openedAt.slice(0, 10))} {clock(c.openedAt)}
                    {c.closedAt ? `–${clock(c.closedAt)}` : ''}
                  </span>
                  <div className="small muted">{c.transactions} struk</div>
                  <DrawerNote row={c} />
                </div>
                <b>{formatRupiah(c.total)}</b>
              </div>
            ))}
          </section>
          <section className="card list">
            <div className="row-head">
              <h2>Kas keluar</h2>
              <b>{formatRupiah(data.cashOut.total)}</b>
            </div>
            {data.cashOut.items.length === 0 && <p className="muted">Tidak ada.</p>}
            {data.cashOut.items.map((m, i) => (
              <div key={i} className="row">
                <div>
                  {m.reason}
                  <div className="small muted">
                    {m.cashier} · {shortDay(m.createdAt.slice(0, 10))} {clock(m.createdAt)}
                  </div>
                </div>
                <b>{formatRupiah(m.amount)}</b>
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
