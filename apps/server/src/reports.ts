import type { Db } from './db';

/** Zona waktu toko untuk "hari ini". Bisa diubah lewat env STORE_TZ. */
export const storeTimeZone = () => process.env.STORE_TZ || 'Asia/Makassar';

export type Period = 'hari' | '7hari' | 'bulan';

/** Rentang tanggal lokal toko [from, to] untuk periode, dalam bentuk YYYY-MM-DD. */
export async function periodRange(db: Db, period: Period, tz: string): Promise<{ from: string; to: string; now: string }> {
  const { rows } = await db.query<{ today: string; now: string; month_start: string; week_start: string }>(
    `SELECT to_char(n::date, 'YYYY-MM-DD') AS today,
            to_char(n, 'YYYY-MM-DD"T"HH24:MI:SS') AS now,
            to_char(date_trunc('month', n)::date, 'YYYY-MM-DD') AS month_start,
            to_char((n::date - 6), 'YYYY-MM-DD') AS week_start
     FROM (SELECT now() AT TIME ZONE $1 AS n) t`,
    [tz],
  );
  const r = rows[0]!;
  const from = period === 'hari' ? r.today : period === '7hari' ? r.week_start : r.month_start;
  return { from, to: r.today, now: r.now };
}

export interface CashierRow {
  shiftId: string;
  name: string;
  openedAt: string;
  closedAt: string | null;
  transactions: number;
  total: number;
  difference: number | null;
  reason: string | null;
}

export interface Summary {
  period: Period;
  from: string;
  to: string;
  now: string;
  lastSync: string | null;
  total: number;
  count: number;
  average: number;
  /** null bila belum ada data modal (barang belum diimpor ke server). */
  grossProfit: number | null;
  compare: { label: string; total: number } | null;
  payments: { method: 'CASH' | 'QRIS' | 'TRANSFER'; amount: number }[];
  daily: { date: string; total: number }[];
  cashiers: CashierRow[];
  topProducts: { name: string; qty: number; unit: string; total: number }[];
  cashOut: { total: number; items: { createdAt: string; amount: number; reason: string; cashier: string }[] };
}

const LOCAL_DAY = `(s.created_at AT TIME ZONE $1)::date`;

export async function summary(db: Db, period: Period, tz = storeTimeZone()): Promise<Summary> {
  const range = await periodRange(db, period, tz);
  const args = [tz, range.from, range.to];
  const inRange = `${LOCAL_DAY} BETWEEN $2::date AND $3::date AND s.status = 'PAID'`;

  const totals = await db.query<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(s.total), 0)::bigint AS total, COUNT(*)::int AS count FROM sales s WHERE ${inRange}`,
    args,
  );
  const profit = await db.query<{ profit: number | null }>(
    `SELECT SUM(i.subtotal - i.cost)::bigint AS profit FROM sale_items i JOIN sales s ON s.id = i.sale_id
     WHERE ${inRange} AND i.product_id IS NOT NULL`,
    args,
  );
  const payments = await db.query<{ method: 'CASH' | 'QRIS' | 'TRANSFER'; amount: number }>(
    `SELECT p.method, SUM(p.amount)::bigint AS amount FROM sale_payments p JOIN sales s ON s.id = p.sale_id
     WHERE ${inRange} GROUP BY p.method ORDER BY amount DESC`,
    args,
  );
  const daily = await db.query<{ date: string; total: number }>(
    `SELECT to_char(d, 'YYYY-MM-DD') AS date, COALESCE(SUM(s.total), 0)::bigint AS total
     FROM generate_series($2::date - 6, $2::date, interval '1 day') d
     LEFT JOIN sales s ON ${LOCAL_DAY} = d::date AND s.status = 'PAID'
     GROUP BY d ORDER BY d`,
    [tz, range.to],
  );
  const cashiers = await db.query<CashierRow>(
    `SELECT sh.id AS "shiftId", u.name, to_char(sh.opened_at AT TIME ZONE $1, 'YYYY-MM-DD"T"HH24:MI') AS "openedAt",
            to_char(sh.closed_at AT TIME ZONE $1, 'YYYY-MM-DD"T"HH24:MI') AS "closedAt",
            COUNT(s.id)::int AS transactions, COALESCE(SUM(s.total), 0)::bigint AS total,
            (sh.counted_cash - sh.expected_cash)::bigint AS difference, sh.difference_reason AS reason
     FROM shifts sh JOIN users u ON u.id = sh.cashier_id
     LEFT JOIN sales s ON s.shift_id = sh.id AND s.status = 'PAID'
     WHERE (sh.opened_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
        OR sh.closed_at IS NULL
     GROUP BY sh.id, u.name ORDER BY sh.opened_at DESC LIMIT 60`,
    args,
  );
  const top = await db.query<{ name: string; qty: number; unit: string; total: number }>(
    `SELECT i.product_name AS name, SUM(i.base_qty)::bigint AS qty,
            (array_agg(i.unit_name ORDER BY i.unit_contents))[1] AS unit, SUM(i.subtotal)::bigint AS total
     FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${inRange}
     GROUP BY i.product_name ORDER BY total DESC LIMIT 10`,
    args,
  );
  const cashOut = await db.query<{ createdAt: string; amount: number; reason: string; cashier: string }>(
    `SELECT to_char(m.created_at AT TIME ZONE $1, 'YYYY-MM-DD"T"HH24:MI') AS "createdAt", m.amount, m.reason,
            u.name AS cashier
     FROM cash_movements m JOIN shifts sh ON sh.id = m.shift_id JOIN users u ON u.id = sh.cashier_id
     WHERE m.direction = 'OUT' AND (m.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
     ORDER BY m.created_at DESC`,
    args,
  );
  const lastSync = await db.query<{ at: string | null }>(
    `SELECT to_char(GREATEST(
        (SELECT MAX(received_at) FROM sales), (SELECT MAX(received_at) FROM shifts)
      ) AT TIME ZONE $1, 'YYYY-MM-DD"T"HH24:MI:SS') AS at`,
    [tz],
  );

  // Hari ini dibandingkan dengan kemarin sampai jam yang sama.
  let compare: Summary['compare'] = null;
  if (period === 'hari') {
    const { rows } = await db.query<{ total: number }>(
      `SELECT COALESCE(SUM(s.total), 0)::bigint AS total FROM sales s
       WHERE s.status = 'PAID' AND s.created_at >= ((now() AT TIME ZONE $1)::date - 1) AT TIME ZONE $1
         AND s.created_at < now() - interval '1 day'`,
      [tz],
    );
    compare = { label: 'Kemarin di jam yang sama', total: rows[0]!.total };
  }

  const { total, count } = totals.rows[0]!;
  return {
    period,
    from: range.from,
    to: range.to,
    now: range.now,
    lastSync: lastSync.rows[0]!.at,
    total,
    count,
    average: count > 0 ? Math.round(total / count) : 0,
    grossProfit: profit.rows[0]!.profit,
    compare,
    payments: payments.rows,
    daily: daily.rows,
    cashiers: cashiers.rows,
    topProducts: top.rows,
    cashOut: { total: cashOut.rows.reduce((sum, row) => sum + row.amount, 0), items: cashOut.rows },
  };
}

export interface SaleRow {
  id: string;
  receiptNumber: string;
  time: string;
  cashier: string;
  total: number;
  status: 'PAID' | 'VOID';
  methods: string[];
  items: { name: string; qty: number; unit: string; subtotal: number }[];
}

/** Daftar transaksi satu hari (tanggal lokal toko), terbaru di atas. */
export async function salesOfDay(db: Db, date: string, tz = storeTimeZone()): Promise<SaleRow[]> {
  const { rows } = await db.query<SaleRow>(
    `SELECT s.id, s.receipt_number AS "receiptNumber", to_char(s.created_at AT TIME ZONE $1, 'HH24:MI') AS time,
            s.cashier_name AS cashier, s.total, s.status,
            COALESCE((SELECT array_agg(DISTINCT p.method) FROM sale_payments p WHERE p.sale_id = s.id), '{}') AS methods,
            COALESCE((SELECT json_agg(json_build_object('name', i.product_name, 'qty', i.qty, 'unit', i.unit_name,
                        'subtotal', i.subtotal) ORDER BY i.id)
                      FROM sale_items i WHERE i.sale_id = s.id), '[]') AS items
     FROM sales s WHERE ${LOCAL_DAY} = $2::date ORDER BY s.created_at DESC LIMIT 1000`,
    [tz, date],
  );
  return rows;
}
