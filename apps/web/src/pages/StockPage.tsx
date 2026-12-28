import { countedTotal, formatStock, parseAmount, REORDER_DAYS, suggestInUnit, TARGET_DAYS, type StockUnit } from '@tm/core';
import { useEffect, useRef, useState } from 'react';
import { api, SessionExpired } from '../api';
import { CameraScanButton } from '../CameraScan';
import { clock, formatRupiah, shortDay } from '../format';
import { useData } from '../useData';
import { InvoiceForm } from './InvoiceForm';
import { useBackCloses } from '../useBackCloses';

type Section = 'beli' | 'datang' | 'harga' | 'hitung';

interface ReorderItem {
  id: string;
  code: string;
  name: string;
  category: string | null;
  stock: number;
  minStock: number;
  sold: number;
  countedAt: string | null;
  units: StockUnit[];
  perDay: number;
  daysLeft: number | null;
  suggest: number;
  reason: 'habis' | 'di-bawah-batas' | 'cepat-habis';
}

interface PickedProduct {
  id: string;
  code: string;
  name: string;
  cost: number;
  stock: number;
  minStock: number;
  units: { id?: string; name: string; contents: number }[];
}

interface Receipt {
  id: string;
  createdAt: string;
  supplier: string | null;
  note: string | null;
  totalCost: number;
  by: string | null;
  items: {
    name: string;
    qty: number;
    unit: string;
    unitCost: number | null;
    /** Rincian hitungan faktur, bila dicatat lewat kalkulator. */
    calc: { price: number; discounts: number[]; cut: number; ppnMode: string; ppnPercent: number; costPerBase: number } | null;
  }[];
}

interface CountResult {
  productId: string;
  name: string;
  before: number;
  counted: number;
  difference: number;
  value: number;
}

interface CountRow {
  at: string;
  name: string;
  difference: number;
  note: string | null;
  by: string | null;
}

const REASON: Record<ReorderItem['reason'], { label: string; className: string }> = {
  habis: { label: 'Habis', className: 'pill pill-red' },
  'di-bawah-batas': { label: 'Di bawah batas', className: 'pill pill-amber' },
  'cepat-habis': { label: 'Segera habis', className: 'pill pill-amber' },
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** "2026-12-18T14:32" -> "18 Des 14.32" */
const stamp = (at: string) => `${shortDay(at.slice(0, 10))} ${clock(at)}`;

const perDayText = (perDay: number) =>
  perDay >= 1 ? `${Math.round(perDay).toLocaleString('id-ID')}/hari` : `${Math.max(1, Math.round(perDay * 7))}/minggu`;

/** Stok: barang yang perlu dibeli, barang datang (stok masuk), dan hitung stok (opname). */
export function StockPage({ onExpired }: { onExpired: () => void }) {
  const [section, setSection] = useState<Section>('beli');
  const reorder = useData('beli', () => api<{ items: ReorderItem[] }>('stok/beli'), onExpired);
  const count = reorder.data?.items.length;

  return (
    <div className="page">
      <header className="page-head sticky">
        <h1>Stok</h1>
        <div className="segmented" role="group" aria-label="Bagian">
          {(
            [
              ['beli', `Perlu dibeli${count !== undefined ? ` (${count.toLocaleString('id-ID')})` : ''}`],
              ['datang', 'Barang datang'],
              ['harga', 'Hitung harga'],
              ['hitung', 'Hitung stok'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" className={section === value ? 'on' : ''} onClick={() => setSection(value)}>
              {label}
            </button>
          ))}
        </div>
      </header>
      {section === 'beli' && <BuyList data={reorder.data?.items ?? null} error={reorder.error} reload={reorder.reload} onExpired={onExpired} />}
      {section === 'datang' && <ReceiveSection onExpired={onExpired} onSaved={reorder.reload} />}
      {section === 'harga' && <InvoiceForm addStock={false} onExpired={onExpired} />}
      {section === 'hitung' && <CountSection onExpired={onExpired} onSaved={reorder.reload} />}
    </div>
  );
}

// ---- Perlu dibeli ----

function BuyList({
  data,
  error,
  reload,
  onExpired,
}: {
  data: ReorderItem[] | null;
  error: string | null;
  reload: () => void;
  onExpired: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  useBackCloses(open !== null, () => setOpen(null));
  const [copied, setCopied] = useState(false);
  const uncounted = data?.filter((item) => !item.countedAt).length ?? 0;

  const copy = async () => {
    if (!data) return;
    const lines = data.map((item) => {
      const buy = suggestInUnit(item.suggest, item.units);
      return `- ${item.name}: ${buy ? `${buy.qty} ${buy.unit.name}` : item.suggest}`;
    });
    await navigator.clipboard.writeText(`Daftar belanja Tekad Mandiri\n${lines.join('\n')}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  };

  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {uncounted > 0 && (
        <p className="note-amber">
          {uncounted.toLocaleString('id-ID')} barang di daftar ini stoknya belum pernah dihitung, jadi angka stoknya bisa
          salah. Buka <b>Hitung stok</b> dan hitung barang itu dulu.
        </p>
      )}
      <section className="card list">
        <div className="row-head">
          <h2>{data ? `${data.length.toLocaleString('id-ID')} barang perlu dibeli` : 'Memuat...'}</h2>
          {data && data.length > 0 && (
            <button type="button" className="link-button" onClick={() => void copy()}>
              {copied ? 'Tersalin' : 'Salin daftar'}
            </button>
          )}
        </div>
        <p className="small muted hint">
          Dari penjualan 30 hari terakhir: masuk daftar bila stok cukup untuk kurang dari {REORDER_DAYS} hari. Saran beli
          cukup untuk {TARGET_DAYS} hari. Ketuk barang untuk mengisi batas minimum sendiri.
        </p>
        {data && data.length === 0 && <p className="muted">Belum ada barang yang perlu dibeli.</p>}
        {data?.map((item) => {
          const buy = suggestInUnit(item.suggest, item.units);
          const reason = REASON[item.reason];
          return (
            <div key={item.id}>
              <button type="button" className="row row-button product-row" onClick={() => setOpen(open === item.id ? null : item.id)}>
                <div className="product-main">
                  <strong>{item.name}</strong>
                  <span className="small muted">
                    Stok {formatStock(item.stock, item.units)}
                    {item.perDay > 0 ? ` · laku ${perDayText(item.perDay)}` : ''}
                    {item.daysLeft !== null && item.stock > 0 ? ` · cukup ${Math.floor(item.daysLeft)} hari` : ''}
                    {!item.countedAt ? ' · belum dihitung' : ''}
                  </span>
                </div>
                <div className="product-side">
                  <span className={reason.className}>{reason.label}</span>
                  {buy && (
                    <b>
                      Beli {buy.qty.toLocaleString('id-ID')} {buy.unit.name}
                    </b>
                  )}
                </div>
              </button>
              {open === item.id && (
                <MinStockEditor
                  productId={item.id}
                  current={item.minStock}
                  unit={item.units[0]?.name ?? ''}
                  onExpired={onExpired}
                  onSaved={() => {
                    setOpen(null);
                    reload();
                  }}
                />
              )}
            </div>
          );
        })}
      </section>
    </>
  );
}

/** Batas minimum manual: barang masuk daftar beli bila stok sama atau di bawah angka ini. */
export function MinStockEditor({
  productId,
  current,
  unit,
  onSaved,
  onExpired,
}: {
  productId: string;
  current: number;
  unit: string;
  onSaved: (minStock: number) => void;
  onExpired: () => void;
}) {
  const [value, setValue] = useState(current ? String(current) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const minStock = value.trim() === '' ? 0 : parseAmount(value);
    if (minStock === null) {
      setError('Isi angka saja, atau kosongkan.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`barang/${productId}/batas-stok`, { method: 'POST', body: JSON.stringify({ minStock }) });
      onSaved(minStock);
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="price-editor">
      <label className="field">
        Batas minimum stok ({unit})
        <input inputMode="numeric" value={value} placeholder="Kosong = otomatis" onChange={(e) => setValue(e.target.value)} />
        <span className="small muted">Masuk daftar beli bila stok sama atau di bawah angka ini. Kosong = hanya dari kecepatan laku.</span>
      </label>
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn btn-green" disabled={busy} onClick={() => void save()}>
        Simpan batas
      </button>
    </div>
  );
}

// ---- Cari barang untuk barang datang dan hitung stok ----

export function ProductPicker({ onPick, onExpired }: { onPick: (product: PickedProduct) => void; onExpired: () => void }) {
  const [typed, setTyped] = useState('');
  const [results, setResults] = useState<{ id: string; name: string; code: string; unit: string | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Nama barang dari scan kamera terakhir, tanpa stoknya (hitung stok harus jujur). */
  const [scanned, setScanned] = useState<string | null>(null);
  const searchId = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  const search = async (text: string) => {
    const id = ++searchId.current;
    if (!text.trim()) {
      setResults([]);
      return [];
    }
    const found = await api<{ products: { id: string; name: string; code: string; unit: string | null }[] }>(
      `barang?q=${encodeURIComponent(text.trim())}`,
    );
    if (id === searchId.current) setResults(found.products.slice(0, 8));
    return found.products;
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      search(typed).catch((err) => (err instanceof SessionExpired ? onExpired() : setError(message(err))));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const pick = async (id: string, backToSearch = true): Promise<boolean> => {
    setError(null);
    try {
      onPick(await api<PickedProduct>(`barang/${id}`));
      setTyped('');
      setResults([]);
      if (backToSearch) input.current?.focus();
      return true;
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(message(err));
      return false;
    }
  };

  return (
    <div className="picker">
      <div className="search-row">
        <input
          ref={input}
          className="search"
          type="search"
          placeholder="Cari atau scan barang"
          aria-label="Cari barang"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            // Scanner barcode mengetik kode lalu Enter: langsung pilih barang pertama.
            if (e.key !== 'Enter') return;
            e.preventDefault();
            search(typed)
              .then((found) => found[0] && pick(found[0].id))
              .catch((err) => (err instanceof SessionExpired ? onExpired() : setError(message(err))));
          }}
        />
        <CameraScanButton
          onExpired={onExpired}
          onFound={(found) => {
            setScanned(null);
            // Kursor tidak dikembalikan ke kolom cari, supaya papan ketik HP tidak menutupi isian jumlah.
            void pick(found.id, false).then((ok) => ok && setScanned(found.name));
          }}
        />
      </div>
      {scanned && !typed && (
        <p className="small good" role="status">
          Terbaca: {scanned}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {results.length > 0 && (
        <div className="picker-results">
          {results.map((p) => (
            <button key={p.id} type="button" className="row row-button" onClick={() => void pick(p.id)}>
              <span>
                <strong>{p.name}</strong>
                <span className="small muted"> · {p.code}</span>
              </span>
              <span className="small muted">{p.unit}</span>
            </button>
          ))}
        </div>
      )}
      {typed.trim() && results.length === 0 && <p className="small muted">Tidak ada yang cocok.</p>}
    </div>
  );
}

// ---- Barang datang ----

/** "@ Rp124.000 -2% +PPN 11% · modal Rp3.372" untuk riwayat. */
function calcLabel(item: Receipt['items'][number]): string {
  if (!item.calc) return item.unitCost !== null ? `@ ${formatRupiah(item.unitCost)}` : '';
  const { price, discounts, cut, ppnMode, ppnPercent, costPerBase } = item.calc;
  const parts = [`@ ${formatRupiah(price)}`];
  if (discounts.length > 0) parts.push(`-${discounts.map((d) => d.toLocaleString('id-ID')).join('% -')}%`);
  if (cut > 0) parts.push(`-${formatRupiah(cut)}`);
  if (ppnMode === 'PPN_EXCLUDED') parts.push(`+PPN ${ppnPercent.toLocaleString('id-ID')}%`);
  if (ppnMode === 'PPN_INCLUDED') parts.push('termasuk PPN');
  return `${parts.join(' ')} · modal ${formatRupiah(costPerBase)}`;
}

function ReceiveSection({ onExpired, onSaved }: { onExpired: () => void; onSaved: () => void }) {
  const history = useData('barang-datang', () => api<{ receipts: Receipt[] }>('stok/masuk'), onExpired);

  return (
    <>
      <InvoiceForm
        addStock
        onExpired={onExpired}
        onSaved={() => {
          history.reload();
          onSaved();
        }}
      />

      <section className="card list">
        <h2>Riwayat barang datang</h2>
        {history.data?.receipts.length === 0 && <p className="muted">Belum ada.</p>}
        {history.data?.receipts.map((receipt) => (
          <details key={receipt.id} className="row-details">
            <summary className="row">
              <span>
                <strong>{receipt.supplier ?? 'Tanpa nama pemasok'}</strong>
                <span className="small muted">
                  {' '}
                  · {stamp(receipt.createdAt)} · {receipt.items.length} barang{receipt.by ? ` · ${receipt.by}` : ''}
                </span>
              </span>
              {receipt.totalCost > 0 && <b>{formatRupiah(receipt.totalCost)}</b>}
            </summary>
            <div className="sale-items">
              {receipt.items.map((item, i) => (
                <div key={i} className="row">
                  <span>
                    {item.name} · {item.qty} {item.unit}
                  </span>
                  <span className="small muted">{calcLabel(item)}</span>
                </div>
              ))}
            </div>
          </details>
        ))}
      </section>
    </>
  );
}

// ---- Hitung stok (opname) ----

interface CountLine {
  product: PickedProduct;
  /** Isian per satuan, urut dari isi terbesar. */
  qty: Record<string, string>;
}

function CountSection({ onExpired, onSaved }: { onExpired: () => void; onSaved: () => void }) {
  const [lines, setLines] = useState<CountLine[]>([]);
  const [results, setResults] = useState<CountResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const history = useData('hitung-stok', () => api<{ counts: CountRow[] }>('stok/hitung'), onExpired);

  const unitsOf = (product: PickedProduct) => [...product.units].sort((a, b) => b.contents - a.contents);
  const totalOf = (line: CountLine) =>
    countedTotal(unitsOf(line.product).map((u) => ({ contents: u.contents, qty: parseAmount(line.qty[u.name] ?? '') ?? 0 })));
  const filled = (line: CountLine) => Object.values(line.qty).some((v) => v.trim() !== '');

  const add = (product: PickedProduct) => {
    setResults(null);
    if (lines.some((line) => line.product.id === product.id)) return;
    setLines([{ product, qty: {} }, ...lines]);
  };

  const save = async () => {
    const empty = lines.find((line) => !filled(line));
    if (empty) {
      setError(`Isi hasil hitung untuk ${empty.product.name}. Bila tidak ada sama sekali, isi 0.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const items = lines.map((line) => ({ productId: line.product.id, counted: totalOf(line) }));
      const saved = await api<{ results: CountResult[] }>('stok/hitung', { method: 'POST', body: JSON.stringify({ items }) });
      setResults(saved.results);
      setLines([]);
      history.reload();
      onSaved();
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const lost = results?.reduce((sum, r) => sum + r.value, 0) ?? 0;

  return (
    <>
      <section className="card form-card">
        <h2>Hitung stok</h2>
        <p className="small muted">
          Hitung barang di rak dan gudang, lalu isi jumlahnya. Stok di sistem tidak ditampilkan dulu supaya hitungan jujur;
          selisihnya muncul setelah disimpan.
        </p>
        <ProductPicker onPick={add} onExpired={onExpired} />
        {results && (
          <div className="price-editor">
            <strong>Hasil hitung tersimpan</strong>
            {results.map((r) => (
              <div key={r.productId} className="row">
                <span>
                  {r.name}
                  <span className="small muted">
                    {' '}
                    · sistem {r.before.toLocaleString('id-ID')}, dihitung {r.counted.toLocaleString('id-ID')}
                  </span>
                </span>
                <b className={r.difference < 0 ? 'bad' : r.difference > 0 ? 'good' : ''}>
                  {r.difference === 0 ? 'Cocok' : `${r.difference > 0 ? '+' : ''}${r.difference.toLocaleString('id-ID')}`}
                </b>
              </div>
            ))}
            {lost !== 0 && (
              <p className="small muted">
                Nilai selisih (dari modal): <b className={lost < 0 ? 'bad' : 'good'}>{formatRupiah(lost)}</b>
              </p>
            )}
          </div>
        )}
        {lines.map((line, index) => {
          const units = unitsOf(line.product);
          const smallest = units[units.length - 1]!;
          return (
            <div key={line.product.id} className="price-editor">
              <div className="row-head">
                <strong>{line.product.name}</strong>
                <button type="button" className="link-button danger" onClick={() => setLines(lines.filter((_, i) => i !== index))}>
                  Hapus
                </button>
              </div>
              <div className="price-fields">
                {units.map((u, unitIndex) => (
                  <label key={u.name} className="field">
                    {u.name}
                    {u.contents > 1 ? ` (isi ${u.contents})` : ''}
                    <input
                      inputMode="numeric"
                      value={line.qty[u.name] ?? ''}
                      autoFocus={unitIndex === 0}
                      placeholder="0"
                      onChange={(e) =>
                        setLines(lines.map((l, i) => (i === index ? { ...l, qty: { ...l.qty, [u.name]: e.target.value } } : l)))
                      }
                    />
                  </label>
                ))}
              </div>
              {units.length > 1 && filled(line) && (
                <span className="small muted">
                  = {totalOf(line).toLocaleString('id-ID')} {smallest.name}
                </span>
              )}
            </div>
          );
        })}
        {error && <p className="error">{error}</p>}
        {lines.length > 0 && (
          <button type="button" className="btn btn-green" disabled={busy} onClick={() => void save()}>
            Simpan hasil hitung ({lines.length})
          </button>
        )}
      </section>

      <section className="card list">
        <h2>Riwayat hitung stok</h2>
        {history.data?.counts.length === 0 && <p className="muted">Belum ada.</p>}
        {history.data?.counts.map((row, i) => (
          <div key={i} className="row">
            <span>
              {row.name}
              <span className="small muted">
                {' '}
                · {stamp(row.at)}
                {row.by ? ` · ${row.by}` : ''}
              </span>
            </span>
            <b className={row.difference < 0 ? 'bad' : row.difference > 0 ? 'good' : ''}>
              {row.difference === 0 ? 'Cocok' : `${row.difference > 0 ? '+' : ''}${row.difference.toLocaleString('id-ID')}`}
            </b>
          </div>
        ))}
      </section>
    </>
  );
}
