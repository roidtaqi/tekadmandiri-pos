import { useState } from 'react';
import { api, type Period, type Summary } from '../api';
import { BarChart } from '../BarChart';
import { clock, formatRupiah, longDay, METHOD_LABEL, minutesBetween } from '../format';
import { useCountUp } from '../useCountUp';
import { useData } from '../useData';

const PERIODS: { id: Period; label: string }[] = [
  { id: 'hari', label: 'Hari ini' },
  { id: '7hari', label: '7 hari' },
  { id: 'bulan', label: 'Bulan ini' },
];

const PERIOD_TITLE: Record<Period, string> = { hari: 'Penjualan hari ini', '7hari': 'Penjualan 7 hari', bulan: 'Penjualan bulan ini' };

/** Kasir dianggap online bila ada kiriman dalam 2 menit terakhir (kasir kirim tiap 20 detik saat ada data). */
function KasirStatus({ summary }: { summary: Summary }) {
  if (!summary.lastSync) return <span className="pill pill-grey">Belum ada data kasir</span>;
  const minutes = minutesBetween(summary.lastSync, summary.now);
  if (minutes <= 2) return <span className="pill pill-green">● Kasir online</span>;
  return <span className="pill pill-grey">Kiriman terakhir {clock(summary.lastSync)}</span>;
}

export function SummaryPage({ onExpired }: { onExpired: () => void }) {
  const [period, setPeriod] = useState<Period>('hari');
  const { data, error, loading } = useData(period, () => api<Summary>(`ringkasan?period=${period}`), onExpired);

  return (
    <div className="page">
      <header className="page-head sticky">
        <div className="head-row">
          <div>
            <h1>Tekad Mandiri</h1>
            <div className="muted small">
              {data ? `${longDay(data.to)} · diperbarui ${clock(data.now)}` : 'Memuat...'}
            </div>
          </div>
          {data && <KasirStatus summary={data} />}
        </div>
        <div className="segmented" role="tablist" aria-label="Periode">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={period === p.id}
              className={period === p.id ? 'on' : ''}
              onClick={() => setPeriod(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        loading ? <SummarySkeleton /> : null
      ) : (
        <div className={`grid ${loading ? 'refreshing' : ''}`}>
          <section className="hero span-2">
            <span className="hero-label">{PERIOD_TITLE[data.period]}</span>
            <HeroValue value={data.total} />
            {data.compare && (
              <span className="hero-note">
                {data.compare.label}: {formatRupiah(data.compare.total)}
              </span>
            )}
          </section>

          <div className="pair span-2">
            <section className="card tile">
              <span className="k">Laba kotor</span>
              {data.grossProfit === null ? (
                <>
                  <span className="tile-value muted">–</span>
                  <span className="small muted">Muncul setelah data barang dan modal diimpor ke server</span>
                </>
              ) : (
                <>
                  <span className="tile-value">{formatRupiah(data.grossProfit)}</span>
                  <span className="small muted">
                    {data.total > 0 ? `${((data.grossProfit / data.total) * 100).toFixed(1).replace('.', ',')}%` : ''}
                  </span>
                </>
              )}
            </section>
            <section className="card tile">
              <span className="k">Jumlah struk</span>
              <span className="tile-value">{data.count}</span>
              <span className="small muted">Rata-rata {formatRupiah(data.average)}</span>
            </section>
          </div>

          <section className="card">
            <h2>Penjualan 7 hari</h2>
            <BarChart days={data.daily} />
          </section>

          <section className="card list">
            <h2>Cara bayar</h2>
            {data.payments.length === 0 && <p className="muted">Belum ada pembayaran.</p>}
            {data.payments.map((p) => (
              <div key={p.method} className="row">
                <span>{METHOD_LABEL[p.method]}</span>
                <b>{formatRupiah(p.amount)}</b>
              </div>
            ))}
          </section>

          <section className="card list">
            <h2>Kasir</h2>
            {data.cashiers.length === 0 && <p className="muted">Belum ada shift.</p>}
            {data.cashiers.map((c) => (
              <div key={c.shiftId} className="row">
                <div>
                  <b>{c.name}</b>{' '}
                  <span className="muted">
                    · {clock(c.openedAt)} · {c.transactions} struk
                  </span>
                  <DrawerNote row={c} />
                </div>
                <b>{formatRupiah(c.total)}</b>
              </div>
            ))}
          </section>

          <section className="card list">
            <h2>Barang terlaris</h2>
            {data.topProducts.length === 0 && <p className="muted">Belum ada penjualan.</p>}
            {data.topProducts.map((p) => (
              <div key={p.name} className="row">
                <div>
                  {p.name}
                  <div className="small muted">
                    {p.qty} {p.unit}
                  </div>
                </div>
                <b>{formatRupiah(p.total)}</b>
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
                    {m.cashier} · {clock(m.createdAt)}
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

export function DrawerNote({ row }: { row: Summary['cashiers'][number] }) {
  if (!row.closedAt) return <div className="small muted">Shift masih buka</div>;
  const diff = row.difference ?? 0;
  if (diff === 0) return <div className="small good">Laci pas, selisih 0</div>;
  return (
    <div className="small bad">
      Laci {diff < 0 ? 'kurang' : 'lebih'} {formatRupiah(Math.abs(diff))}
      {row.reason ? `: ${row.reason}` : ''}
    </div>
  );
}

function HeroValue({ value }: { value: number }) {
  const shown = useCountUp(value);
  return (
    <span className="hero-value" aria-label={formatRupiah(value)}>
      {formatRupiah(shown)}
    </span>
  );
}

/** Kerangka abu-abu berkilau selama data pertama dimuat, supaya layar tidak kosong. */
function SummarySkeleton() {
  return (
    <div className="grid" aria-label="Memuat..." role="status">
      <div className="skeleton span-2" style={{ height: 112 }} />
      <div className="pair span-2">
        <div className="skeleton" style={{ height: 104 }} />
        <div className="skeleton" style={{ height: 104 }} />
      </div>
      <div className="skeleton" style={{ height: 220 }} />
      <div className="skeleton" style={{ height: 160 }} />
    </div>
  );
}
