import { parseAmount, validateProductDraft, type ProductDraft, type UnitDraft } from '@tm/core';
import { useEffect, useState } from 'react';
import { api, SessionExpired, type UnitPrices, type WebUser } from '../api';
import { formatRupiah, stampLabel } from '../format';
import { MinStockEditor } from './StockPage';

interface ProductDetail extends ProductDraft {
  id: string;
  stock: number;
  /** Ajuan harga admin yang menunggu persetujuan pemilik. */
  pending?: { requestedBy: string; createdAt: string; next: UnitPrices[] };
  minStock: number;
}

/** Admin melanjutkan dari harga yang sedang ia ajukan, bukan dari harga lama. */
function withPendingPrices(product: ProductDetail): ProductDetail {
  const next = product.pending?.next ?? [];
  return {
    ...product,
    units: product.units.map((unit) => {
      const asked = next.find((n) => n.unitId === unit.id);
      return asked ? { ...unit, tiers: asked.tiers } : unit;
    }),
  };
}

interface TierForm {
  minQty: string;
  price: string;
}

interface UnitForm {
  id?: string;
  name: string;
  contents: string;
  barcode: string;
  tiers: TierForm[];
}

interface Form {
  code: string;
  name: string;
  category: string;
  cost: string;
  isActive: boolean;
  units: UnitForm[];
}

const emptyForm = (): Form => ({
  code: '',
  name: '',
  category: '',
  cost: '',
  isActive: true,
  units: [{ name: 'PCS', contents: '1', barcode: '', tiers: [{ minQty: '1', price: '' }] }],
});

function toForm(product: ProductDetail): Form {
  return {
    code: product.code,
    name: product.name,
    category: product.category ?? '',
    cost: product.cost ? String(product.cost) : '',
    isActive: product.isActive,
    units: product.units.map((unit) => ({
      ...(unit.id ? { id: unit.id } : {}),
      name: unit.name,
      contents: String(unit.contents),
      barcode: unit.barcode ?? '',
      // Baris pertama selalu harga eceran (beli 1), walau belum diisi.
      tiers: unit.tiers.some((tier) => tier.minQty === 1)
        ? unit.tiers.map((tier) => ({ minQty: String(tier.minQty), price: String(tier.price) }))
        : [{ minQty: '1', price: '' }, ...unit.tiers.map((t) => ({ minQty: String(t.minQty), price: String(t.price) }))],
    })),
  };
}

function toDraft(form: Form): ProductDraft {
  return {
    code: form.code,
    name: form.name,
    category: form.category.trim() || null,
    cost: parseAmount(form.cost) ?? 0,
    isActive: form.isActive,
    units: form.units.map((unit): UnitDraft => {
      const eceran = unit.tiers[0]!;
      const tiers = unit.tiers
        // Harga eceran kosong = belum ada harga; baris grosir kosong diabaikan.
        .filter((tier) => tier.price.trim() !== '' || (tier !== eceran && tier.minQty.trim() !== ''))
        .map((tier) => ({ minQty: parseAmount(tier.minQty) ?? 0, price: parseAmount(tier.price) ?? 0 }));
      return {
        ...(unit.id ? { id: unit.id } : {}),
        name: unit.name,
        contents: parseAmount(unit.contents) ?? 0,
        ...(unit.barcode.trim() ? { barcode: unit.barcode } : {}),
        tiers,
      };
    }),
  };
}

/** Formulir ubah atau tambah barang. Tanpa `id` = barang baru. */
export function ProductForm({
  id,
  role,
  onClose,
  onExpired,
}: {
  id: string | null;
  role: WebUser['role'];
  onClose: (changed: boolean) => void;
  onExpired: () => void;
}) {
  const [form, setForm] = useState<Form | null>(id ? null : emptyForm());
  const [stock, setStock] = useState(0);
  const [pending, setPending] = useState<ProductDetail['pending'] | null>(null);
  const [minStock, setMinStock] = useState(0);
  const [editMin, setEditMin] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const fail = (err: unknown) => {
    if (err instanceof SessionExpired) onExpired();
    else setErrors([err instanceof Error ? err.message : String(err)]);
  };

  useEffect(() => {
    api<{ categories: string[] }>('kategori').then((r) => setCategories(r.categories), fail);
    if (id) {
      api<ProductDetail>(`barang/${id}`).then((product) => {
        setForm(toForm(role === 'ADMIN' ? withPendingPrices(product) : product));
        setStock(product.stock);
        setPending(product.pending ?? null);
        setMinStock(product.minStock);
      }, fail);
    }
  }, [id, role]);

  if (!form) {
    return (
      <div className="page">
        <header className="page-head">
          <h1>Ubah barang</h1>
        </header>
        {errors.length > 0 ? <p className="error">{errors[0]}</p> : <p className="muted">Memuat...</p>}
      </div>
    );
  }

  const update = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const updateUnit = (index: number, patch: Partial<UnitForm>) =>
    update({ units: form.units.map((unit, i) => (i === index ? { ...unit, ...patch } : unit)) });
  const updateTier = (unitIndex: number, tierIndex: number, patch: Partial<TierForm>) =>
    updateUnit(unitIndex, {
      tiers: form.units[unitIndex]!.tiers.map((tier, i) => (i === tierIndex ? { ...tier, ...patch } : tier)),
    });

  // Satuan pertama selalu satuan terkecil (isi 1); satuan besar ditambahkan di bawahnya.
  const smallest = form.units[0]?.name.trim().toUpperCase() || 'satuan terkecil';
  const cost = parseAmount(form.cost);
  const retail = parseAmount(form.units[0]?.tiers[0]?.price ?? '');

  const save = async () => {
    const draft = toDraft(form);
    const problems = validateProductDraft(draft);
    if (cost !== null && retail !== null && cost > retail) {
      problems.push(`Modal lebih besar dari harga jual per ${smallest}. Periksa lagi angkanya.`);
    }
    setErrors(problems);
    if (problems.length > 0) return;
    setBusy(true);
    try {
      await api<ProductDetail>(id ? `barang/${id}` : 'barang', {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(draft),
      });
      onClose(true);
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  };

  return (
    <form
      className="page"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <header className="page-head sticky">
        <div className="head-row">
          <h1>{id ? 'Ubah barang' : 'Tambah barang'}</h1>
          <button type="button" className="btn btn-grey btn-small" onClick={() => onClose(false)}>
            Batal
          </button>
        </div>
      </header>

      {role === 'ADMIN' && (
        <p className="note-amber">
          Perubahan harga jual menunggu persetujuan pemilik; sampai itu kasir tetap memakai harga lama. Nama, satuan,
          barcode, kategori, dan modal langsung tersimpan.
        </p>
      )}
      {role === 'PEMILIK' && pending && (
        <p className="note-amber">
          {pending.requestedBy} mengajukan harga baru ({stampLabel(pending.createdAt)}). Setujui atau tolak di menu
          Persetujuan. Bila Anda mengubah harga di sini, harga Anda langsung berlaku dan ajuan itu dibatalkan.
        </p>
      )}

      <section className="card form-card">
        <label className="field">
          Nama barang
          <input value={form.name} onChange={(e) => update({ name: e.target.value })} autoFocus={!id} />
        </label>
        <div className="form-pair">
          <label className="field">
            Kode Stock
            <input value={form.code} onChange={(e) => update({ code: e.target.value })} placeholder="Barcode atau kode" />
          </label>
          <label className="field">
            Kategori
            <input
              list="kategori-list"
              value={form.category}
              onChange={(e) => update({ category: e.target.value })}
              placeholder="Pilih atau ketik baru"
            />
            <datalist id="kategori-list">
              {categories.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
        </div>
        <div className="form-pair">
          <label className="field">
            Modal per {smallest}
            <input inputMode="numeric" value={form.cost} onChange={(e) => update({ cost: e.target.value })} placeholder="0" />
            <span className="small muted">
              {cost && retail ? `Untung ${formatRupiah(retail - cost)} per ${smallest}` : 'Untuk menghitung laba'}
            </span>
          </label>
          <div className="field">
            Stok
            <span className="stock-value">
              {stock.toLocaleString('id-ID')} {smallest}
            </span>
            <span className="small muted">Diubah lewat menu Stok: barang datang atau hitung stok</span>
          </div>
        </div>
        {id &&
          (editMin ? (
            <MinStockEditor
              productId={id}
              current={minStock}
              unit={smallest}
              onExpired={onExpired}
              onSaved={(value) => {
                setMinStock(value);
                setEditMin(false);
              }}
            />
          ) : (
            <button type="button" className="link-button left" onClick={() => setEditMin(true)}>
              Batas minimum stok: {minStock > 0 ? `${minStock.toLocaleString('id-ID')} ${smallest}` : 'otomatis'} (ubah)
            </button>
          ))}
        <label className="check">
          <input type="checkbox" checked={form.isActive} onChange={(e) => update({ isActive: e.target.checked })} />
          Dijual di kasir
          {!form.isActive && <span className="small muted"> (disembunyikan dari kasir)</span>}
        </label>
      </section>

      {form.units.map((unit, unitIndex) => {
        const isSmallest = unitIndex === 0;
        return (
          <section key={unit.id ?? `baru-${unitIndex}`} className="card form-card">
            <div className="row-head">
              <h2>{isSmallest ? 'Satuan terkecil' : `Satuan besar`}</h2>
              {!isSmallest && (
                <button
                  type="button"
                  className="link-button danger"
                  onClick={() => update({ units: form.units.filter((_, i) => i !== unitIndex) })}
                >
                  Hapus satuan
                </button>
              )}
            </div>
            <div className="form-pair">
              <label className="field">
                Nama satuan
                <input
                  value={unit.name}
                  onChange={(e) => updateUnit(unitIndex, { name: e.target.value.toUpperCase() })}
                  placeholder={isSmallest ? 'PCS' : 'DUS'}
                />
              </label>
              <label className="field">
                Isi ({smallest})
                <input
                  inputMode="numeric"
                  value={unit.contents}
                  disabled={isSmallest}
                  onChange={(e) => updateUnit(unitIndex, { contents: e.target.value })}
                  placeholder="Contoh: 40"
                />
              </label>
            </div>
            <label className="field">
              Barcode {isSmallest ? '' : 'kemasan ini'}
              <input
                inputMode="numeric"
                value={unit.barcode}
                onChange={(e) => updateUnit(unitIndex, { barcode: e.target.value })}
                placeholder="Boleh kosong"
              />
            </label>
            <div className="tiers">
              {unit.tiers.map((tier, tierIndex) => (
                <div key={tierIndex} className="tier-row">
                  {tierIndex === 0 ? (
                    <span className="tier-label">Harga jual (beli 1)</span>
                  ) : (
                    <label className="tier-label">
                      Beli mulai
                      <input
                        inputMode="numeric"
                        className="tier-qty"
                        value={tier.minQty}
                        onChange={(e) => updateTier(unitIndex, tierIndex, { minQty: e.target.value })}
                        aria-label="Jumlah minimal"
                      />
                    </label>
                  )}
                  <input
                    inputMode="numeric"
                    value={tier.price}
                    onChange={(e) => updateTier(unitIndex, tierIndex, { price: e.target.value })}
                    placeholder={tierIndex === 0 ? 'Belum ada harga' : 'Harga per satuan'}
                    aria-label="Harga"
                  />
                  {tierIndex > 0 ? (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Hapus harga grosir"
                      onClick={() => updateUnit(unitIndex, { tiers: unit.tiers.filter((_, i) => i !== tierIndex) })}
                    >
                      ×
                    </button>
                  ) : (
                    <span className="icon-space" />
                  )}
                </div>
              ))}
              <button
                type="button"
                className="link-button"
                onClick={() => updateUnit(unitIndex, { tiers: [...unit.tiers, { minQty: '', price: '' }] })}
              >
                + Harga grosir
              </button>
            </div>
          </section>
        );
      })}

      <button
        type="button"
        className="btn btn-grey"
        onClick={() =>
          update({ units: [...form.units, { name: '', contents: '', barcode: '', tiers: [{ minQty: '1', price: '' }] }] })
        }
      >
        + Tambah satuan besar (misalnya DUS)
      </button>

      {errors.length > 0 && (
        <div className="error" role="alert">
          {errors.map((error) => (
            <div key={error}>{error}</div>
          ))}
        </div>
      )}
      <button type="submit" className="btn btn-green" disabled={busy}>
        {busy ? 'Menyimpan...' : 'Simpan'}
      </button>
    </form>
  );
}
