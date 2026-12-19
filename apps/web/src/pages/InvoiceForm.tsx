import {
  calculateInvoiceLine,
  parseAmount,
  parseDiscounts,
  parsePercent,
  PPN_MODE,
  profitOf,
  resolveProfit,
  retailPrice,
  suggestSellingPrice,
  type InvoiceLineResult,
  type PpnMode,
  type ProfitRule,
} from '@tm/core';
import { useEffect, useState } from 'react';
import { api, SessionExpired } from '../api';
import { formatRupiah } from '../format';
import { ProductPicker } from './StockPage';

/** Barang lengkap dari /web-api/barang/:id (satuan beserta harganya). */
export interface InvoiceProduct {
  id: string;
  code: string;
  name: string;
  category: string | null;
  cost: number;
  stock: number;
  minStock: number;
  units: { id?: string; name: string; contents: number; tiers: { minQty: number; price: number }[] }[];
}

export interface PricingSetup {
  rounding: number;
  ppnPercent: number;
  rules: (ProfitRule & { label: string | null })[];
  suppliers: string[];
}

interface Line {
  product: InvoiceProduct;
  /** Satuan beli di faktur (biasanya yang terbesar). */
  unitId: string;
  qty: string;
  price: string;
  disc: string;
  cut: string;
  /** Persen untung yang diketik; kosong = pakai aturan toko. */
  margin: string;
  /** Harga jual yang diketik per satuan. Belum diketik = ikut saran (satuan terkecil) atau tidak diubah. */
  edited: Record<string, string>;
}

const PPN_LABEL: Record<PpnMode, string> = {
  NO_PPN: 'Tanpa PPN',
  PPN_EXCLUDED: 'Harga belum termasuk PPN',
  PPN_INCLUDED: 'Harga sudah termasuk PPN',
};

const FROM_LABEL: Record<ProfitRule['kind'], string> = {
  PRODUCT: 'barang ini',
  SUPPLIER: 'pemasok ini',
  CATEGORY: 'kategori',
  DEFAULT: 'umum toko',
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const percentText = (value: number) => `${value.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
const sortUnits = (product: InvoiceProduct) => [...product.units].sort((a, b) => a.contents - b.contents);

interface Computed {
  result: InvoiceLineResult | null;
  error: string | null;
  percent: number | null;
  percentFrom: string | null;
  units: {
    id: string;
    name: string;
    contents: number;
    cost: number | null;
    suggestion: number | null;
    current: number | null;
    /** Isi kolom harga jual yang tampil. */
    value: string;
  }[];
}

function compute(
  line: Line,
  setup: PricingSetup,
  supplier: string,
  ppnMode: PpnMode,
  ppnPercent: number,
  addStock: boolean,
): Computed {
  const buyUnit = line.product.units.find((u) => u.id === line.unitId)!;
  let result: InvoiceLineResult | null = null;
  let error: string | null = null;
  const price = line.price.trim() ? parseAmount(line.price) : null;
  const discounts = parseDiscounts(line.disc);
  const cut = line.cut.trim() ? parseAmount(line.cut) : 0;
  const qty = addStock ? parseAmount(line.qty) : 1;
  if (line.price.trim() && (price === null || price <= 0)) error = 'Harga di faktur harus angka.';
  else if (discounts === null) error = 'Diskon diisi angka persen, misalnya 2 atau 2+1.';
  else if (cut === null || cut < 0) error = 'Potongan diisi angka rupiah.';
  else if (price !== null) {
    try {
      result = calculateInvoiceLine({
        price,
        qty: qty && qty > 0 ? qty : 1,
        contents: buyUnit.contents,
        discounts,
        cut,
        ppnMode,
        ppnRatePercent: ppnPercent,
      });
    } catch (err) {
      error = message(err);
    }
  }

  const resolved = resolveProfit(setup.rules, {
    productId: line.product.id,
    categoryId: line.product.category,
    supplier: supplier || null,
  });
  const typed = line.margin.trim() ? parsePercent(line.margin) : null;
  const percent = typed !== null && typed > 0 && typed < 100 ? typed : line.margin.trim() ? null : (resolved?.percent ?? null);
  const percentFrom = line.margin.trim()
    ? null
    : resolved
      ? resolved.from === 'CATEGORY'
        ? `kategori ${line.product.category}`
        : FROM_LABEL[resolved.from]
      : null;

  // Modal per satuan terkecil: dari faktur ini, atau modal yang tersimpan bila harga faktur kosong.
  const baseCost = result?.costPerBase ?? (line.product.cost > 0 ? line.product.cost : null);
  const units = sortUnits(line.product).map((unit, index) => {
    const cost = baseCost === null ? null : baseCost * unit.contents;
    const suggestion = cost !== null && percent !== null ? suggestSellingPrice(cost, percent, setup.rounding) : null;
    const edited = line.edited[unit.id!];
    const value = edited ?? (index === 0 && suggestion !== null && result ? String(suggestion) : '');
    return { id: unit.id!, name: unit.name, contents: unit.contents, cost, suggestion, current: retailPrice(unit.tiers), value };
  });
  return { result, error, percent, percentFrom, units };
}

/**
 * Kalkulator harga jual dari faktur pemasok. addStock = Barang datang (stok bertambah, modal
 * diperbarui); tanpa itu hanya menghitung dan menyimpan harga jual.
 */
export function InvoiceForm({
  addStock,
  onExpired,
  onSaved,
}: {
  addStock: boolean;
  onExpired: () => void;
  onSaved?: () => void;
}) {
  const [setup, setSetup] = useState<PricingSetup | null>(null);
  const [supplier, setSupplier] = useState('');
  const [ppnMode, setPpnMode] = useState<PpnMode>(PPN_MODE.NO_PPN);
  const [ppnText, setPpnText] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadSetup = () =>
    api<PricingSetup>('harga/kalkulator').then(
      (loaded) => {
        setSetup(loaded);
        setPpnText((text) => text || String(loaded.ppnPercent).replace('.', ','));
      },
      (err: unknown) => (err instanceof SessionExpired ? onExpired() : setError(message(err))),
    );

  useEffect(() => {
    void loadSetup();
  }, []);

  if (!setup)
    return <section className="card">{error ? <p className="error">{error}</p> : <p className="muted">Memuat...</p>}</section>;

  const ppnPercent = ppnMode === PPN_MODE.NO_PPN ? 0 : (parsePercent(ppnText) ?? -1);
  const computed = lines.map((line) => compute(line, setup, supplier, ppnMode, Math.max(0, ppnPercent), addStock));
  const total = computed.reduce((sum, c) => sum + (c.result?.total ?? 0), 0);

  const update = (index: number, patch: Partial<Line>) =>
    setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  const add = (picked: unknown) => {
    const product = picked as InvoiceProduct;
    setDone(null);
    if (lines.some((line) => line.product.id === product.id)) return;
    const biggest = [...product.units].sort((a, b) => b.contents - a.contents)[0]!;
    setLines([{ product, unitId: biggest.id!, qty: '', price: '', disc: '', cut: '', margin: '', edited: {} }, ...lines]);
  };

  const remember = async (line: Line, percent: number) => {
    setError(null);
    try {
      setSetup(
        await api<PricingSetup>('harga/untung', {
          method: 'POST',
          body: JSON.stringify({ kind: 'PRODUCT', ref: line.product.id, percent }),
        }),
      );
      setLines(lines.map((l) => (l === line ? { ...l, margin: '' } : l)));
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(message(err));
    }
  };

  const save = async () => {
    setError(null);
    if (ppnMode !== PPN_MODE.NO_PPN && (ppnPercent < 0 || ppnPercent >= 100)) {
      setError('Isi persen PPN, misalnya 11.');
      return;
    }
    const items = [];
    for (const [index, line] of lines.entries()) {
      const c = computed[index]!;
      const name = line.product.name;
      if (c.error) {
        setError(`${name}: ${c.error}`);
        return;
      }
      const qty = addStock ? parseAmount(line.qty) : 1;
      if (!qty || qty <= 0) {
        setError(`Isi jumlah untuk ${name}.`);
        return;
      }
      const prices = [];
      for (const unit of c.units) {
        if (!unit.value.trim()) continue;
        const price = parseAmount(unit.value);
        if (price === null || price <= 0) {
          setError(`${name}: harga jual ${unit.name} harus angka.`);
          return;
        }
        if (price !== unit.current) prices.push({ unitId: unit.id, price });
      }
      if (!addStock && !c.result && prices.length === 0) continue;
      items.push({
        productId: line.product.id,
        unitId: line.unitId,
        qty,
        ...(c.result ? { price: parseAmount(line.price)! } : {}),
        discounts: parseDiscounts(line.disc) ?? [],
        cut: line.cut.trim() ? (parseAmount(line.cut) ?? 0) : 0,
        prices,
      });
    }
    if (items.length === 0) {
      setError('Belum ada harga jual yang berubah.');
      return;
    }
    setBusy(true);
    try {
      const saved = await api<{ items: number; pricesChanged: number }>('harga/faktur', {
        method: 'POST',
        body: JSON.stringify({
          supplier: supplier.trim() || undefined,
          addStock,
          ppnMode,
          ppnPercent: Math.max(0, ppnPercent),
          items,
        }),
      });
      setDone(
        addStock
          ? `Tersimpan. Stok ${saved.items} barang bertambah${saved.pricesChanged ? `, ${saved.pricesChanged} harga jual baru` : ''}.`
          : `Tersimpan. ${saved.pricesChanged} harga jual baru.`,
      );
      setLines([]);
      setSupplier('');
      onSaved?.();
      void loadSetup();
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card form-card">
      <div className="row-head">
        <h2>{addStock ? 'Catat barang datang' : 'Hitung harga jual'}</h2>
        <a className="link-button" href="#untung">
          Atur persen untung
        </a>
      </div>
      <p className="small muted hint">
        {addStock
          ? 'Ketik sesuai faktur. Modal dihitung dari harga faktur, diskon, dan PPN, lalu harga jual disarankan dari persen untung.'
          : 'Hanya menghitung dan menyimpan harga jual. Stok dan modal tidak berubah; untuk itu pakai Barang datang.'}
      </p>
      <label className="field">
        Dari (pemasok)
        <input value={supplier} list="daftar-pemasok" onChange={(e) => setSupplier(e.target.value)} placeholder="Boleh kosong" />
        <datalist id="daftar-pemasok">
          {setup.suppliers.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </label>
      <label className="field">
        PPN di faktur
        <select value={ppnMode} onChange={(e) => setPpnMode(e.target.value as PpnMode)}>
          {(Object.keys(PPN_LABEL) as PpnMode[]).map((mode) => (
            <option key={mode} value={mode}>
              {PPN_LABEL[mode]}
            </option>
          ))}
        </select>
      </label>
      {ppnMode !== PPN_MODE.NO_PPN && (
        <label className="field">
          PPN (%)
          <input inputMode="decimal" value={ppnText} onChange={(e) => setPpnText(e.target.value)} />
        </label>
      )}
      {ppnMode === PPN_MODE.PPN_EXCLUDED && (
        <p className="small muted">PPN 12% dengan DPP 11/12 sama dengan 11% dari harga setelah diskon.</p>
      )}
      <ProductPicker onPick={add} onExpired={onExpired} />
      {done && <p className="good">{done}</p>}

      {lines.map((line, index) => {
        const c = computed[index]!;
        const buyUnit = line.product.units.find((u) => u.id === line.unitId)!;
        const smallest = c.units[0]!;
        const typedPercent = line.margin.trim() ? parsePercent(line.margin) : null;
        return (
          <div key={line.product.id} className="price-editor">
            <div className="row-head">
              <strong>{line.product.name}</strong>
              <button type="button" className="link-button danger" onClick={() => setLines(lines.filter((_, i) => i !== index))}>
                Hapus
              </button>
            </div>
            <div className="price-fields">
              {addStock && (
                <label className="field">
                  Jumlah
                  <input
                    inputMode="numeric"
                    value={line.qty}
                    autoFocus
                    onChange={(e) => update(index, { qty: e.target.value })}
                  />
                </label>
              )}
              <label className="field">
                Satuan di faktur
                <select value={line.unitId} onChange={(e) => update(index, { unitId: e.target.value })}>
                  {line.product.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                      {u.contents > 1 ? ` (isi ${u.contents})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Harga per {buyUnit.name}
                <input
                  inputMode="numeric"
                  value={line.price}
                  autoFocus={!addStock}
                  placeholder={addStock ? 'Kosong = bonus' : ''}
                  onChange={(e) => update(index, { price: e.target.value })}
                />
              </label>
              <label className="field">
                Diskon (%)
                <input
                  inputMode="decimal"
                  value={line.disc}
                  placeholder="2 atau 2+1"
                  onChange={(e) => update(index, { disc: e.target.value })}
                />
              </label>
              <label className="field">
                Potongan (Rp)
                <input
                  inputMode="numeric"
                  value={line.cut}
                  placeholder="Satu baris"
                  onChange={(e) => update(index, { cut: e.target.value })}
                />
              </label>
            </div>
            {buyUnit.contents === 1 && line.product.units.length === 1 && (
              <p className="small note-amber">
                Barang ini hanya punya satuan {buyUnit.name}. Bila faktur per karton, tambahkan satuan karton dan isinya di menu
                Barang dulu.
              </p>
            )}
            {c.error && <p className="error">{c.error}</p>}
            {c.result && (
              <div className="calc-box">
                {c.result.discount > 0 && (
                  <div className="row">
                    <span className="muted">Diskon dan potongan</span>
                    <span>-{formatRupiah(c.result.discount)}</span>
                  </div>
                )}
                {c.result.ppnAdded > 0 && (
                  <div className="row">
                    <span className="muted">PPN</span>
                    <span>+{formatRupiah(c.result.ppnAdded)}</span>
                  </div>
                )}
                {addStock && (
                  <div className="row">
                    <span className="muted">Jumlah di faktur</span>
                    <span>{formatRupiah(c.result.total)}</span>
                  </div>
                )}
                <div className="row">
                  <span>Modal per {smallest.name}</span>
                  <b>{formatRupiah(c.result.costPerBase)}</b>
                </div>
                {line.product.cost > 0 && line.product.cost !== c.result.costPerBase && (
                  <p className="small muted">
                    Modal tersimpan sekarang {formatRupiah(line.product.cost)} per {smallest.name}.
                  </p>
                )}
              </div>
            )}
            {!c.result && !c.error && line.product.cost > 0 && (
              <p className="small muted">
                Harga faktur kosong: saran memakai modal tersimpan {formatRupiah(line.product.cost)} per {smallest.name}.
              </p>
            )}
            <label className="field">
              Untung (% dari harga jual)
              <input
                inputMode="decimal"
                value={line.margin}
                placeholder={c.percent !== null ? `${percentText(c.percent)} dari ${c.percentFrom}` : 'Belum diatur, isi di sini'}
                onChange={(e) => update(index, { margin: e.target.value, edited: {} })}
              />
              {typedPercent !== null && typedPercent > 0 && typedPercent < 100 && (
                <button type="button" className="link-button left" onClick={() => void remember(line, typedPercent)}>
                  Ingat {percentText(typedPercent)} untuk barang ini
                </button>
              )}
            </label>
            {c.units.map((unit, unitIndex) => {
              const typed = unit.value.trim() ? parseAmount(unit.value) : null;
              const gain = typed !== null && typed > 0 && unit.cost !== null ? profitOf(typed, unit.cost) : null;
              return (
                <div key={unit.id} className="field">
                  <label htmlFor={`harga-${line.product.id}-${unit.id}`}>
                    Harga jual {unit.name}
                    {unit.contents > 1 ? ` (isi ${unit.contents})` : ''}
                  </label>
                  <input
                    id={`harga-${line.product.id}-${unit.id}`}
                    inputMode="numeric"
                    value={unit.value}
                    placeholder={unitIndex === 0 ? '' : 'Kosong = tidak diubah'}
                    onChange={(e) => update(index, { edited: { ...line.edited, [unit.id]: e.target.value } })}
                  />
                  <span className="small muted">
                    Sekarang {unit.current === null ? 'belum ada harga' : formatRupiah(unit.current)}
                    {unit.suggestion !== null && unitIndex > 0 && String(unit.suggestion) !== unit.value && (
                      <>
                        {' · '}
                        <button
                          type="button"
                          className="link-button inline"
                          onClick={() => update(index, { edited: { ...line.edited, [unit.id]: String(unit.suggestion) } })}
                        >
                          pakai saran {formatRupiah(unit.suggestion)}
                        </button>
                      </>
                    )}
                    {unitIndex === 0 && unit.suggestion !== null && unit.value !== String(unit.suggestion) && (
                      <> · saran {formatRupiah(unit.suggestion)}</>
                    )}
                  </span>
                  {gain && (
                    <span className={`small ${gain.profit < 0 ? 'bad' : 'good'}`}>
                      {gain.profit < 0
                        ? `Rugi ${formatRupiah(-gain.profit)} per ${unit.name}`
                        : `Untung ${formatRupiah(gain.profit)} per ${unit.name} (${percentText(gain.percent)})`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}

      {error && <p className="error">{error}</p>}
      {lines.length > 0 && (
        <>
          {addStock && total > 0 && (
            <div className="row">
              <span>Total faktur (cocokkan dengan kertas)</span>
              <b>{formatRupiah(total)}</b>
            </div>
          )}
          <button type="button" className="btn btn-green" disabled={busy} onClick={() => void save()}>
            {busy ? 'Menyimpan...' : addStock ? `Simpan barang datang (${lines.length})` : `Simpan harga jual (${lines.length})`}
          </button>
        </>
      )}
    </section>
  );
}
