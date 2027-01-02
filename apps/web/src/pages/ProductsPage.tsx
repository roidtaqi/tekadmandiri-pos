import { parseAmount, parseProductGrid, type ImportParseResult } from '@tm/core';
import { useEffect, useRef, useState } from 'react';
import { api, SessionExpired, type WebUser } from '../api';
import { CameraScanButton } from '../CameraScan';
import { formatRupiah } from '../format';
import { downloadProducts, readSheet } from '../importFile';
import { useData } from '../useData';
import { ProductForm } from './ProductForm';
import { QuickPrice } from './QuickPrice';
import { useBackCloses } from '../useBackCloses';

export interface ProductRow {
  id: string;
  code: string;
  name: string;
  category: string | null;
  unit: string | null;
  price: number | null;
  cost: number;
  stock: number;
  /** Harga eceran dari ajuan admin lama (sebelum 19 Des 2026) yang menunggu persetujuan pemilik. */
  pendingPrice: number | null;
  hasPending: boolean;
}

type Filter = 'semua' | 'tanpa-harga' | 'disembunyikan';

interface ProductList {
  products: ProductRow[];
  total: number;
  noPrice: number;
  hidden: number;
  pageSize: number;
}

interface ImportOutcome {
  created: number;
  updated: number;
  pricesSet: number;
  pricesRequested: number;
  unitPricesSet: number;
  unitsSkipped: string[];
  barcodeTaken: string[];
}

const COLUMN_LABEL: Record<string, string> = {
  code: 'Kode',
  name: 'Nama',
  unit: 'Satuan',
  contents: 'Isi',
  barcode: 'Barcode',
  category: 'Kategori',
  cost: 'Modal',
  price: 'Harga jual',
  stock: 'Stok',
};

/** Daftar barang di server dan impor dari file Excel/CSV program lama. */
export function ProductsPage({ onExpired, role }: { onExpired: () => void; role: WebUser['role'] }) {
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('semua');
  // null = tertutup, 'baru' = tambah barang, selain itu id barang yang diubah.
  const [form, setForm] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const [quick, setQuick] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState<Record<string, ProductRow>>({});
  const [downloading, setDownloading] = useState(false);
  // Tombol kembali HP menutup isian yang terbuka, tidak keluar dari menu Barang.
  useBackCloses(editing !== null, () => setEditing(null));
  useBackCloses(form !== null, () => setForm(null));
  useBackCloses(quick, () => setQuick(false));
  useBackCloses(importing, () => setImporting(false));
  // Cari setelah berhenti mengetik sebentar, bukan tiap huruf.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(typed);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const key = `${query}|${filter}|${page}`;
  const list = useData(
    key,
    () =>
      api<ProductList>(
        `barang?q=${encodeURIComponent(query.trim())}&saring=${filter}&page=${page}`,
      ),
    onExpired,
  );
  const data = list.data;
  // Data baru dari server sudah memuat harga yang disimpan; catatan lokal tidak diperlukan lagi.
  useEffect(() => setSaved({}), [data]);
  const rows = (data?.products ?? []).map((p) => saved[p.id] ?? p);
  const newlyPriced = (data?.products ?? []).filter((p) => !p.price && saved[p.id]?.price).length;
  const noPriceCount = data ? Math.max(0, data.noPrice - newlyPriced) : null;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const download = async () => {
    setDownloading(true);
    try {
      const { products } = await api<{ products: ProductRow[] }>('barang/ekspor');
      await downloadProducts(products, `daftar-barang-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
    } finally {
      setDownloading(false);
    }
  };

  if (form) {
    return (
      <ProductForm
        id={form === 'baru' ? null : form}
        role={role}
        onExpired={onExpired}
        onClose={(changed) => {
          setForm(null);
          setEditing(null);
          if (changed) list.reload();
        }}
      />
    );
  }

  if (quick) {
    return (
      <QuickPrice
        role={role}
        onExpired={onExpired}
        onClose={() => {
          setQuick(false);
          list.reload();
        }}
      />
    );
  }

  if (importing) {
    return (
      <ImportPanel
        onExpired={onExpired}
        onClose={() => {
          setImporting(false);
          setSaved({});
          list.reload();
        }}
      />
    );
  }

  return (
    <div className="page">
      <header className="page-head sticky">
        <div className="head-row">
          <h1>Barang</h1>
          <div className="head-actions">
            <button type="button" className="btn btn-grey btn-small" onClick={() => setImporting(true)}>
              Impor Excel
            </button>
            <button type="button" className="btn btn-green btn-small" onClick={() => setForm('baru')}>
              + Tambah
            </button>
          </div>
        </div>
        <button type="button" className="btn btn-green" onClick={() => setQuick(true)}>
          Ubah Harga Cepat (pakai scanner)
        </button>
        <div className="search-row">
          <input
            className="search"
            type="search"
            placeholder="Cari nama, kode, atau barcode"
            aria-label="Cari barang"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <CameraScanButton
            onExpired={onExpired}
            onFound={(found) => {
              // Barcode dus pun menunjuk ke barangnya, jadi yang dicari kode barangnya.
              setTyped(found.code);
              setQuery(found.code);
              setPage(1);
              setEditing(null);
              setFilter(found.isActive ? 'semua' : 'disembunyikan');
            }}
          />
        </div>
        <div className="segmented" role="group" aria-label="Saring">
          {(
            [
              ['semua', 'Semua'],
              ['tanpa-harga', `Belum ada harga${noPriceCount !== null ? ` (${noPriceCount.toLocaleString('id-ID')})` : ''}`],
              ['disembunyikan', `Disembunyikan${data?.hidden ? ` (${data.hidden.toLocaleString('id-ID')})` : ''}`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={filter === value ? 'on' : ''}
              onClick={() => {
                setFilter(value);
                setPage(1);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {list.error && (
        <p className="error" role="alert">
          {list.error}
        </p>
      )}
      <section className="card list">
        <div className="row-head">
          <h2>{data ? `${data.total.toLocaleString('id-ID')} barang` : 'Memuat...'}</h2>
          <button type="button" className="link-button" disabled={downloading} onClick={() => void download()}>
            {downloading ? 'Menyiapkan...' : 'Unduh Excel'}
          </button>
        </div>
        {data && data.total > 0 && (
          <p className="small muted hint">
            Ketuk barang untuk mengisi harga cepat atau mengubahnya. Untuk banyak barang sekaligus: unduh Excel, isi kolom Harga Jual dan Harga
            Beli, lalu impor lagi.
          </p>
        )}
        {data && data.total === 0 && (
          <p className="muted">
            {query || filter !== 'semua' ? 'Tidak ada yang cocok.' : 'Belum ada barang. Ketuk "Impor Excel" untuk memasukkan daftar barang.'}
          </p>
        )}
        {rows.map((p, index) =>
          editing === p.id ? (
            <PriceEditor
              key={p.id}
              product={p}
              role={role}
              onExpired={onExpired}
              onCancel={() => setEditing(null)}
              onFullEdit={() => setForm(p.id)}
              onSaved={(updated) => {
                setSaved((all) => ({ ...all, [updated.id]: updated }));
                // Lanjut ke barang berikutnya supaya mengisi banyak harga cepat.
                setEditing(rows[index + 1]?.id ?? null);
              }}
            />
          ) : (
            <button
              key={p.id}
              type="button"
              className="row row-button product-row"
              onClick={() => (filter === 'disembunyikan' ? setForm(p.id) : setEditing(p.id))}
            >
              <div className="product-main">
                <strong>{p.name}</strong>
                <span className="small muted">
                  {p.code}
                  {p.category ? ` · ${p.category}` : ''}
                </span>
              </div>
              <div className="product-side">
                {p.price ? <b>{formatRupiah(p.price)}</b> : !p.hasPending && <span className="pill pill-amber">Belum ada harga</span>}
                {p.hasPending && (
                  <span className="pill pill-amber">
                    Menunggu{p.pendingPrice ? ` ${formatRupiah(p.pendingPrice)}` : ' persetujuan'}
                  </span>
                )}
                <span className="small muted">
                  {p.unit ?? '-'} · stok {p.stock.toLocaleString('id-ID')}
                </span>
              </div>
            </button>
          ),
        )}
        {pages > 1 && (
          <div className="pager">
            <button type="button" className="btn btn-grey" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              ‹ Sebelumnya
            </button>
            <span className="small muted">
              Hal {page} dari {pages}
            </span>
            <button type="button" className="btn btn-grey" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Berikutnya ›
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function ImportPanel({ onClose, onExpired }: { onClose: () => void; onExpired: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ImportParseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setParsed(null);
    setOutcome(null);
    setFileName(file.name);
    setBusy(true);
    try {
      const result = parseProductGrid(await readSheet(file));
      if (!result.columns) setError('Kolom "Kode" dan "Nama Barang" tidak ditemukan di lembar pertama file ini.');
      else if (result.items.length === 0) setError('Tidak ada barang yang terbaca di file ini.');
      setParsed(result);
    } catch {
      setError('File tidak bisa dibaca. Pakai file Excel (.xls, .xlsx) atau CSV.');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!parsed) return;
    setBusy(true);
    setError(null);
    try {
      setOutcome(await api<ImportOutcome>('barang/impor', { method: 'POST', body: JSON.stringify({ items: parsed.items }) }));
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const items = parsed?.items ?? [];
  const missing = parsed?.columns
    ? (['price', 'cost', 'stock', 'category'] as const).filter((k) => !parsed.found.includes(k) && !(k === 'category' && parsed.categories.length))
    : [];
  const bigUnits = items.reduce((sum, i) => sum + (i.units?.length ?? 0), 0);
  const withPrice = items.filter((i) => i.price).length;

  return (
    <div className="page">
      <header className="page-head sticky">
        <div className="head-row">
          <h1>Impor barang</h1>
          <button type="button" className="btn btn-grey btn-small" onClick={onClose}>
            {outcome ? 'Selesai' : 'Batal'}
          </button>
        </div>
      </header>

      {!outcome && (
        <section className="card">
          <strong>1. Pilih file daftar barang</strong>
          <p className="muted">
            File Excel (.xls, .xlsx) atau CSV dari program lama. Yang dibaca: lembar pertama, kolom Kode Stock, Nama
            Barang, Satuan, dan bila ada: Kategori, Harga Beli, Harga Jual, Stok. Untuk satuan besar, tulis baris
            lagi dengan kode yang sama dan isi kolom Isi (mis. DUS, Isi 40). File ekspor program kasir toko
            (judul KODEITEM, KODEBARCODE, NAMAITEM, HARGAJUAL) juga bisa; kodenya diambil dari KODEBARCODE dan kolom
            STOK di file itu tidak dipakai.
          </p>
          <input
            ref={input}
            type="file"
            accept=".xls,.xlsx,.csv"
            hidden
            onChange={(event) => void choose(event.target.files?.[0])}
          />
          <button type="button" className="btn btn-grey" disabled={busy} onClick={() => input.current?.click()}>
            {fileName ? `Ganti file (${fileName})` : 'Pilih file'}
          </button>
        </section>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {parsed && items.length > 0 && !outcome && (
        <>
          <section className="card">
            <strong>2. Periksa</strong>
            <div className="pair">
              <div className="tile">
                <span className="k">Barang terbaca</span>
                <span className="tile-value">{items.length.toLocaleString('id-ID')}</span>
              </div>
              <div className="tile">
                <span className="k">Kategori</span>
                <span className="tile-value">{parsed.categories.length.toLocaleString('id-ID')}</span>
              </div>
            </div>
            <p className="small">
              Kolom ditemukan: <b>{parsed.found.map((k) => COLUMN_LABEL[k]).join(', ')}</b>
            </p>
            {bigUnits > 0 && (
              <p className="small">
                Harga satuan besar (slop, renteng, dus): <b>{bigUnits.toLocaleString('id-ID')}</b>
              </p>
            )}
            {missing.length > 0 && (
              <p className="note-amber">
                Tidak ada di file: {missing.map((k) => COLUMN_LABEL[k]!.toLowerCase()).join(', ')}.
                {missing.includes('price') && ' Barang tetap masuk dan tampil di kasir, tapi belum bisa dijual sampai harganya diisi.'}
              </p>
            )}
            <p className="small muted">
              Kode yang sudah ada di server akan diperbarui (nama, satuan, kategori{withPrice ? ', harga' : ''}). Stok
              hanya diisi untuk barang baru. Barang yang tidak ada di file tidak dihapus.
            </p>
            <div className="table-wrap">
              <table className="preview">
                <thead>
                  <tr>
                    <th>Kode</th>
                    <th>Nama</th>
                    <th>Satuan</th>
                    <th>Kategori</th>
                    {parsed.found.includes('price') && <th className="num">Harga</th>}
                  </tr>
                </thead>
                <tbody>
                  {items.slice(0, 8).map((item) => (
                    <tr key={item.code}>
                      <td>{item.code}</td>
                      <td>{item.name}</td>
                      <td>{item.unit}</td>
                      <td>{item.category ?? '-'}</td>
                      {parsed.found.includes('price') && (
                        <td className="num">{item.price ? formatRupiah(item.price) : '-'}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {items.length > 8 && <p className="small muted">...dan {(items.length - 8).toLocaleString('id-ID')} barang lain.</p>}
            {parsed.skipped.length > 0 && (
              <details>
                <summary className="small">{parsed.skipped.length} baris dilewati</summary>
                <ul className="small muted">
                  {parsed.skipped.slice(0, 50).map((s) => (
                    <li key={s.row}>
                      Baris {s.row}: {s.text}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          <button type="button" className="btn btn-green" disabled={busy} onClick={() => void save()}>
            {busy ? 'Menyimpan...' : `Simpan ${items.length.toLocaleString('id-ID')} barang`}
          </button>
        </>
      )}

      {outcome && (
        <section className="card">
          <strong className="good">Impor selesai</strong>
          <p>
            {outcome.created.toLocaleString('id-ID')} barang baru, {outcome.updated.toLocaleString('id-ID')} barang
            diperbarui{outcome.pricesSet ? `, ${outcome.pricesSet.toLocaleString('id-ID')} harga diisi` : ''}
            {outcome.unitPricesSet ? `, ${outcome.unitPricesSet.toLocaleString('id-ID')} harga satuan besar diisi` : ''}.
          </p>
          <p className="muted">Harga dan barang baru sampai di PC kasir dalam sekitar 10 detik, selama tersambung ke server. Barang yang sudah di keranjang tetap memakai harga lama.</p>
          {outcome.unitsSkipped.length > 0 && (
            <p className="note-amber">
              Nama satuan sudah dipakai di barang yang sama, jadi dilewati: {outcome.unitsSkipped.slice(0, 20).join(', ')}
              {outcome.unitsSkipped.length > 20 ? ', ...' : ''}
            </p>
          )}
          {outcome.barcodeTaken.length > 0 && (
            <p className="note-amber">
              Barcode sudah dipakai barang lain, jadi tidak disimpan: {outcome.barcodeTaken.slice(0, 20).join(', ')}
              {outcome.barcodeTaken.length > 20 ? ', ...' : ''}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function PriceEditor({
  product,
  role,
  onSaved,
  onCancel,
  onFullEdit,
  onExpired,
}: {
  product: ProductRow;
  role: WebUser['role'];
  onSaved: (product: ProductRow) => void;
  onCancel: () => void;
  onFullEdit: () => void;
  onExpired: () => void;
}) {
  const [price, setPrice] = useState(
    product.pendingPrice ? String(product.pendingPrice) : product.price ? String(product.price) : '',
  );
  const [cost, setCost] = useState(product.cost ? String(product.cost) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const priceValue = parseAmount(price);
  const costValue = parseAmount(cost);

  const save = async () => {
    if (!priceValue || priceValue <= 0) {
      setError('Isi harga jual dulu.');
      return;
    }
    if (costValue !== null && costValue > priceValue) {
      setError('Modal lebih besar dari harga jual. Periksa lagi angkanya.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await api<ProductRow>(`barang/${product.id}/harga`, {
          method: 'POST',
          body: JSON.stringify(costValue === null ? { price: priceValue } : { price: priceValue, cost: costValue }),
        }),
      );
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <form
      className="price-editor"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={(event) => event.key === 'Escape' && onCancel()}
    >
      <div>
        <strong>{product.name}</strong>
        <span className="small muted">
          {' '}
          · {product.code} · per {product.unit ?? 'PCS'}
        </span>
      </div>
      <div className="price-fields">
        <label className="field">
          Harga jual
          <input
            autoFocus
            inputMode="numeric"
            placeholder="Contoh: 3500"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
          <span className="small muted">{priceValue ? formatRupiah(priceValue) : ' '}</span>
        </label>
        <label className="field">
          Modal (boleh kosong)
          <input inputMode="numeric" placeholder="Harga beli" value={cost} onChange={(event) => setCost(event.target.value)} />
          <span className="small muted">
            {costValue && priceValue ? `Untung ${formatRupiah(priceValue - costValue)}` : ' '}
          </span>
        </label>
      </div>
      {role === 'ADMIN' && (
        <p className="note-amber">
          Harga jual yang Anda ubah langsung dipakai kasir. Pemilik dikabari dan bisa mengembalikan
          {product.price ? ` harga lama ${formatRupiah(product.price)}` : ' harga lama'}.
        </p>
      )}
      {role === 'PEMILIK' && product.hasPending && (
        <p className="note-amber">
          Ada ajuan harga dari admin. Bila Anda simpan di sini, harga Anda langsung berlaku dan ajuan admin dibatalkan.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="link-button left" onClick={onFullEdit}>
        Ubah lengkap: nama, kategori, satuan, harga grosir ›
      </button>
      <div className="price-actions">
        <button type="button" className="btn btn-grey" onClick={onCancel}>
          Batal
        </button>
        <button type="submit" className="btn btn-green" disabled={busy}>
          {busy ? 'Menyimpan...' : 'Simpan'}
        </button>
      </div>
    </form>
  );
}
