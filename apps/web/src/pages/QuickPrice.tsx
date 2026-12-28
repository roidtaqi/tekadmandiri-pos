import { priceWarning, readPriceEntry } from '@tm/core';
import { useEffect, useRef, useState } from 'react';
import { api, SessionExpired, type WebUser } from '../api';
import { CameraScanButton } from '../CameraScan';
import { formatRupiah } from '../format';
import { useBackCloses } from '../useBackCloses';
import { ProductForm } from './ProductForm';
import type { ProductRow } from './ProductsPage';

export interface ScannedProduct extends ProductRow {
  isActive: boolean;
  scannedUnit: { name: string; contents: number };
  hasOtherPrices: boolean;
}

interface Change {
  /** Nomor urut, supaya barang yang diubah dua kali tetap punya baris sendiri. */
  no: number;
  code: string;
  name: string;
  before: number | null;
  after: number;
}

/** Ubah banyak harga tanpa mouse: scan barang, ketik harga, Enter, lalu scan barang berikutnya. */
export function QuickPrice({
  role,
  onClose,
  onExpired,
}: {
  role: WebUser['role'];
  onClose: () => void;
  onExpired: () => void;
}) {
  const scanInput = useRef<HTMLInputElement>(null);
  const priceInput = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const [product, setProduct] = useState<ScannedProduct | null>(null);
  const [price, setPrice] = useState('');
  const [choices, setChoices] = useState<ProductRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Peringatan harga janggal; Enter sekali lagi = tetap simpan. */
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState<Change[]>([]);
  const [fullEdit, setFullEdit] = useState<string | null>(null);
  useBackCloses(fullEdit !== null, () => setFullEdit(null));

  // Kursor selalu di kolom yang dipakai berikutnya: harga bila barang sudah ketemu, selain itu scan.
  useEffect(() => {
    if (busy || fullEdit) return;
    const target = product ? priceInput.current : scanInput.current;
    target?.focus();
    target?.select();
  }, [product, busy, fullEdit]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setWarning(null);
    try {
      await work();
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const show = (found: ScannedProduct) => {
    setProduct(found);
    setPrice(found.price ? String(found.price) : '');
    setTyped('');
  };

  const lookUp = (code: string) =>
    run(async () => {
      setProduct(null);
      setChoices([]);
      setTyped(code);
      const { product: found } = await api<{ product: ScannedProduct | null }>(`barang/scan?kode=${encodeURIComponent(code)}`);
      if (found) {
        show(found);
        return;
      }
      // Bukan barcode atau kode: mungkin nama barang yang diketik.
      const list = await api<{ products: ProductRow[] }>(`barang?q=${encodeURIComponent(code)}`);
      if (list.products.length === 0) setError(`"${code}" tidak ditemukan. Scan ulang, atau tambahkan barangnya di menu Barang.`);
      setChoices(list.products.slice(0, 8));
    });

  const save = () => {
    if (!product) return;
    const entry = readPriceEntry(price);
    if (entry.kind === 'scan') {
      // Barang berikutnya langsung di-scan tanpa mengubah harga barang ini.
      void lookUp(entry.code);
      return;
    }
    if (entry.kind === 'salah') {
      setError(entry.text);
      setPrice(product.price ? String(product.price) : '');
      window.setTimeout(() => priceInput.current?.select());
      return;
    }
    const strange = priceWarning(entry.price, product);
    if (strange && !warning) {
      setError(null);
      setWarning(strange);
      // Diblok supaya ketikan berikutnya mengganti, bukan menempel di angka yang salah.
      priceInput.current?.select();
      return;
    }
    void run(async () => {
      if (entry.price !== product.price) {
        await api(`barang/${product.id}/harga`, { method: 'POST', body: JSON.stringify({ price: entry.price }) });
        setChanges((all) => [
          { no: all.length + 1, code: product.code, name: product.name, before: product.price, after: entry.price },
          ...all,
        ]);
      }
      setProduct(null);
    });
  };

  const skip = () => {
    setProduct(null);
    setError(null);
    setWarning(null);
  };

  if (fullEdit) {
    return (
      <ProductForm
        id={fullEdit}
        role={role}
        onExpired={onExpired}
        onClose={() => {
          setFullEdit(null);
          skip();
        }}
      />
    );
  }

  const bigUnit = product && product.scannedUnit.contents > 1 ? product.scannedUnit : null;

  return (
    <div className="page">
      <header className="page-head sticky">
        <div className="head-row">
          <h1>Ubah Harga Cepat</h1>
          <button type="button" className="btn btn-grey btn-small" onClick={onClose}>
            Selesai
          </button>
        </div>
      </header>

      <section className="card">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (typed.trim() && !busy) void lookUp(typed.trim());
          }}
        >
          <label className="field">
            1. Scan barang
            <input
              ref={scanInput}
              className="quick-input"
              autoComplete="off"
              placeholder="Scan barcode, atau ketik nama lalu Enter"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
        </form>
        <CameraScanButton
          onExpired={onExpired}
          onFound={(found) => {
            setChoices([]);
            setError(null);
            setWarning(null);
            show(found);
          }}
        />

        {choices.map((choice) => (
          <button key={choice.id} type="button" className="row row-button product-row" onClick={() => void lookUp(choice.code)}>
            <div className="product-main">
              <strong>{choice.name}</strong>
              <span className="small muted">{choice.code}</span>
            </div>
            <b>{choice.price ? formatRupiah(choice.price) : 'Belum ada harga'}</b>
          </button>
        ))}

        {product && (
          <form
            className="price-editor"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) save();
            }}
            onKeyDown={(event) => event.key === 'Escape' && skip()}
          >
            <div>
              <strong className="quick-name">{product.name}</strong>
              <div className="small muted">
                {product.code} · harga sekarang {product.price ? formatRupiah(product.price) : 'belum ada'}
              </div>
            </div>
            {!product.isActive && <p className="note-amber">Barang ini sedang disembunyikan dari kasir.</p>}
            {bigUnit && (
              <p className="note-amber">
                Yang di-scan barcode {bigUnit.name} isi {bigUnit.contents}. Harga di bawah ini untuk 1 {product.unit ?? 'PCS'}, bukan
                1 {bigUnit.name}.
              </p>
            )}
            <label className="field">
              2. Harga jual baru per {product.unit ?? 'PCS'}, lalu Enter
              <input
                ref={priceInput}
                className="quick-input"
                inputMode="numeric"
                autoComplete="off"
                placeholder="Contoh: 5000"
                value={price}
                onChange={(event) => {
                  setPrice(event.target.value);
                  setWarning(null);
                }}
              />
            </label>
            {warning && (
              <p className="note-amber" role="alert">
                {warning} Tekan Enter sekali lagi kalau sudah benar, atau ketik ulang harganya.
              </p>
            )}
            {product.hasOtherPrices && (
              <p className="small muted">
                Harga grosir atau satuan lain tidak ikut berubah.{' '}
                <button type="button" className="link-button left" onClick={() => setFullEdit(product.id)}>
                  Ubah lengkap ›
                </button>
              </p>
            )}
            <div className="price-actions">
              <button type="button" className="btn btn-grey" onClick={skip}>
                Lewati
              </button>
              <button type="submit" className="btn btn-green" disabled={busy}>
                {busy ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </form>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>

      <section className="card list">
        <h2>{changes.length > 0 ? `${changes.length} harga sudah diubah` : 'Belum ada harga yang diubah'}</h2>
        {changes.length === 0 && <p className="muted">Harga yang disimpan langsung dipakai kasir dan muncul di sini.</p>}
        {changes.map((change) => (
          <button key={change.no} type="button" className="row row-button product-row" onClick={() => void lookUp(change.code)}>
            <div className="product-main">
              <strong>{change.name}</strong>
              <span className="small muted">{change.code}</span>
            </div>
            <div className="change-prices">
              {change.before !== null && <span className="strike">{formatRupiah(change.before)}</span>}
              <b>{formatRupiah(change.after)}</b>
            </div>
          </button>
        ))}
      </section>
    </div>
  );
}
