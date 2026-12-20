import { parsePercent, type ProfitRule } from '@tm/core';
import { useEffect, useState, type ReactNode } from 'react';
import { api, SessionExpired } from '../api';
import type { InvoiceProduct, PricingSetup } from './InvoiceForm';
import { ProductPicker } from './StockPage';
import { useBackCloses } from '../useBackCloses';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const percentText = (value: number) => `${value.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`;

const ROUNDINGS = [100, 500, 1000] as const;

/**
 * Persen untung yang disarankan kalkulator harga jual, dan pembulatan/PPN.
 * Urutan pakai: barang > pemasok > kategori > umum toko.
 */
export function ProfitPage({ onExpired }: { onExpired: () => void }) {
  const [setup, setSetup] = useState<PricingSetup | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const fail = (err: unknown) => (err instanceof SessionExpired ? onExpired() : setError(message(err)));

  useEffect(() => {
    api<PricingSetup>('harga/kalkulator').then(setSetup, fail);
    api<{ categories: string[] }>('kategori').then((r) => setCategories(r.categories), fail);
  }, []);

  const saveRule = async (kind: ProfitRule['kind'], ref: string, percent: number | null, label: string) => {
    setError(null);
    setSaved(null);
    try {
      setSetup(await api<PricingSetup>('harga/untung', { method: 'POST', body: JSON.stringify({ kind, ref, percent }) }));
      setSaved(percent === null ? `${label} dihapus.` : `${label}: ${percentText(percent)} tersimpan.`);
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  };

  const saveSettings = async (rounding: number, ppnPercent: number) => {
    setError(null);
    try {
      setSetup(await api<PricingSetup>('harga/pengaturan', { method: 'POST', body: JSON.stringify({ rounding, ppnPercent }) }));
    } catch (err) {
      fail(err);
    }
  };

  if (!setup) return <div className="page">{error ? <p className="error">{error}</p> : <p className="muted">Memuat...</p>}</div>;

  const byKind = (kind: ProfitRule['kind']) => setup.rules.filter((rule) => rule.kind === kind);
  const fallback = byKind('DEFAULT')[0];

  return (
    <div className="page">
      <header className="page-head sticky">
        <div className="row-head">
          <h1>Persen untung</h1>
          <a className="btn btn-grey btn-small" href="#stok" data-back="ya">
            Kembali
          </a>
        </div>
      </header>
      <p className="muted small">
        Kalkulator menyarankan harga jual dari modal dan persen ini. Persen dihitung dari harga jual: modal Rp8.400 dengan untung
        16% jadi Rp10.000. Yang dipakai urut dari barang, pemasok, kategori, lalu umum toko. Harga akhirnya tetap Anda yang
        tentukan.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {saved && <p className="good">{saved}</p>}

      <section className="card form-card">
        <h2>Umum toko</h2>
        <PercentEditor
          label="Untung untuk barang yang tidak punya aturan lain"
          current={fallback?.percent ?? null}
          onSave={(percent) => saveRule('DEFAULT', '', percent, 'Untung umum')}
        />
        <div className="field">
          Harga jual dibulatkan ke kelipatan
          <div className="segmented" role="group" aria-label="Pembulatan">
            {ROUNDINGS.map((value) => (
              <button
                key={value}
                type="button"
                className={setup.rounding === value ? 'on' : ''}
                onClick={() => void saveSettings(value, setup.ppnPercent)}
              >
                Rp{value.toLocaleString('id-ID')}
              </button>
            ))}
          </div>
          <span className="small muted">Ke yang terdekat: Rp26.425 jadi Rp26.500, Rp26.200 jadi Rp26.000 (kelipatan Rp500).</span>
        </div>
        <PercentEditor
          label="PPN faktur bawaan (%)"
          current={setup.ppnPercent}
          allowZero
          onSave={async (percent) => {
            await saveSettings(setup.rounding, percent ?? 0);
            return true;
          }}
        />
      </section>

      <RuleSection
        title="Per pemasok"
        rules={byKind('SUPPLIER')}
        onSave={(ref, percent, label) => saveRule('SUPPLIER', ref, percent, label)}
        picker={(onPick) => <TextPicker placeholder="Nama pemasok" options={setup.suppliers} onPick={onPick} />}
      />
      <RuleSection
        title="Per kategori"
        rules={byKind('CATEGORY')}
        onSave={(ref, percent, label) => saveRule('CATEGORY', ref, percent, label)}
        picker={(onPick) => <SelectPicker options={categories} onPick={onPick} />}
      />
      <RuleSection
        title="Per barang"
        rules={byKind('PRODUCT')}
        onSave={(ref, percent, label) => saveRule('PRODUCT', ref, percent, label)}
        picker={(onPick) => (
          <ProductPicker
            onExpired={onExpired}
            onPick={(picked) => {
              const product = picked as unknown as InvoiceProduct;
              onPick(product.id, product.name);
            }}
          />
        )}
      />
    </div>
  );
}

function PercentEditor({
  label,
  current,
  allowZero = false,
  onSave,
}: {
  label: string;
  current: number | null;
  allowZero?: boolean;
  onSave: (percent: number | null) => Promise<boolean>;
}) {
  const [value, setValue] = useState(current === null ? '' : String(current).replace('.', ','));
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setValue(current === null ? '' : String(current).replace('.', ',')), [current]);

  const save = async () => {
    const percent = value.trim() ? parsePercent(value) : null;
    if (value.trim() && (percent === null || percent >= 100 || (!allowZero && percent <= 0))) {
      setProblem('Isi angka persen di bawah 100, misalnya 16 atau 12,5.');
      return;
    }
    setProblem(null);
    await onSave(percent);
  };

  return (
    <label className="field">
      {label}
      <span className="inline-edit">
        <input inputMode="decimal" value={value} placeholder="Belum diatur" onChange={(e) => setValue(e.target.value)} />
        <button type="button" className="btn btn-green btn-small" onClick={() => void save()}>
          Simpan
        </button>
      </span>
      {problem && <span className="error small">{problem}</span>}
    </label>
  );
}

function RuleSection({
  title,
  rules,
  onSave,
  picker,
}: {
  title: string;
  rules: PricingSetup['rules'];
  onSave: (ref: string, percent: number | null, label: string) => Promise<boolean>;
  picker: (onPick: (ref: string, label: string) => void) => ReactNode;
}) {
  const [adding, setAdding] = useState<{ ref: string; label: string } | null>(null);
  useBackCloses(adding !== null, () => setAdding(null));
  return (
    <section className="card form-card">
      <h2>{title}</h2>
      {rules.length === 0 && <p className="muted small">Belum ada.</p>}
      {rules.map((rule) => (
        <div key={rule.ref} className="rule-row">
          <PercentEditor
            label={rule.label ?? rule.ref ?? ''}
            current={rule.percent}
            onSave={(percent) =>
              onSave(
                rule.kind === 'CATEGORY' || rule.kind === 'SUPPLIER' ? (rule.label ?? '') : (rule.ref ?? ''),
                percent,
                rule.label ?? '',
              )
            }
          />
          <button
            type="button"
            className="link-button danger left"
            onClick={() => void onSave(rule.kind === 'PRODUCT' ? (rule.ref ?? '') : (rule.label ?? ''), null, rule.label ?? '')}
          >
            Hapus aturan
          </button>
        </div>
      ))}
      {adding ? (
        <PercentEditor
          label={`Untung untuk ${adding.label}`}
          current={null}
          onSave={async (percent) => {
            if (percent === null) {
              setAdding(null);
              return true;
            }
            const ok = await onSave(adding.ref, percent, adding.label);
            if (ok) setAdding(null);
            return ok;
          }}
        />
      ) : (
        picker((ref, label) => setAdding({ ref, label }))
      )}
    </section>
  );
}

function TextPicker({
  placeholder,
  options,
  onPick,
}: {
  placeholder: string;
  options: string[];
  onPick: (ref: string, label: string) => void;
}) {
  const [value, setValue] = useState('');
  return (
    <label className="field">
      Tambah pemasok
      <span className="inline-edit">
        <input value={value} list="pilihan-pemasok" placeholder={placeholder} onChange={(e) => setValue(e.target.value)} />
        <datalist id="pilihan-pemasok">
          {options.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <button
          type="button"
          className="btn btn-grey btn-small"
          disabled={!value.trim()}
          onClick={() => onPick(value.trim(), value.trim())}
        >
          Tambah
        </button>
      </span>
    </label>
  );
}

function SelectPicker({ options, onPick }: { options: string[]; onPick: (ref: string, label: string) => void }) {
  return (
    <label className="field">
      Tambah kategori
      <select value="" onChange={(e) => e.target.value && onPick(e.target.value, e.target.value)}>
        <option value="">Pilih kategori...</option>
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
