import { useState } from 'react';
import { dayInitial, formatRupiah, shortDay } from './format';

/**
 * Batang penjualan 7 hari. Satu seri, jadi tanpa legenda. Hari ini hijau
 * (belum selesai). Ketuk atau arahkan ke batang untuk melihat angkanya.
 */
export function BarChart({ days }: { days: { date: string; total: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.total));
  const shown = active ?? days.length - 1;
  const pick = days[shown];

  return (
    <div className="bars-wrap">
      <div className="bars-readout" aria-live="polite">
        {pick && (
          <>
            <span className="muted">{shortDay(pick.date)}</span> <b>{formatRupiah(pick.total)}</b>
          </>
        )}
      </div>
      <div className="bars" role="list" onMouseLeave={() => setActive(null)}>
        {days.map((d, i) => (
          <button
            key={d.date}
            type="button"
            role="listitem"
            className={`bar-hit ${i === shown ? 'on' : ''}`}
            aria-label={`${shortDay(d.date)}: ${formatRupiah(d.total)}`}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onClick={() => setActive(i)}
          >
            <span
              className={`bar ${i === days.length - 1 ? 'today' : ''}`}
              style={{ height: `${Math.max(d.total > 0 ? 3 : 0, (d.total / max) * 100)}%`, animationDelay: `${i * 40}ms` }}
            />
            <span className="bar-label">{dayInitial(d.date)}</span>
          </button>
        ))}
      </div>
      <p className="small muted">Hijau = hari ini (belum selesai). Ketuk batang untuk angka.</p>
    </div>
  );
}
