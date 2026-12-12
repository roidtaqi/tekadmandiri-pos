import { validateTiers } from './tiers';
import type { PriceTier } from './types';

/** Satuan jual pada formulir ubah barang. `id` kosong berarti satuan baru. */
export interface UnitDraft {
  id?: string;
  name: string;
  /** Isi dalam satuan terkecil; satuan terkecil selalu 1. */
  contents: number;
  barcode?: string;
  tiers: PriceTier[];
}

/** Data barang yang diisi pemilik di web, dicek sama persis di web dan server. */
export interface ProductDraft {
  code: string;
  name: string;
  category: string | null;
  /** Modal per satuan terkecil, rupiah bulat. */
  cost: number;
  isActive: boolean;
  units: UnitDraft[];
}

/** Mengecek isian barang. Mengembalikan daftar pesan; kosong berarti boleh disimpan. */
export function validateProductDraft(draft: ProductDraft): string[] {
  const errors: string[] = [];
  if (!draft.code.trim()) errors.push('Kode barang wajib diisi.');
  if (draft.code.trim().length > 64) errors.push('Kode barang terlalu panjang.');
  if (!draft.name.trim()) errors.push('Nama barang wajib diisi.');
  if (draft.name.trim().length > 200) errors.push('Nama barang terlalu panjang.');
  if (!Number.isSafeInteger(draft.cost) || draft.cost < 0) errors.push('Modal harus rupiah bulat, 0 atau lebih.');

  if (draft.units.length === 0) errors.push('Barang harus punya satuan.');
  const smallest = draft.units.filter((unit) => unit.contents === 1);
  if (draft.units.length > 0 && smallest.length !== 1) {
    errors.push('Harus ada tepat satu satuan terkecil (isi 1).');
  }

  const names = new Set<string>();
  const contents = new Set<number>();
  const barcodes = new Set<string>();
  for (const unit of draft.units) {
    const name = unit.name.trim().toUpperCase();
    const label = name || 'tanpa nama';
    if (!name) errors.push('Nama satuan wajib diisi.');
    else if (names.has(name)) errors.push(`Satuan ${name} dipakai lebih dari sekali.`);
    names.add(name);
    if (!Number.isSafeInteger(unit.contents) || unit.contents < 1) {
      errors.push(`Isi satuan ${label} harus bilangan bulat 1 atau lebih.`);
    } else if (contents.has(unit.contents)) {
      errors.push(`Dua satuan punya isi yang sama (${unit.contents}).`);
    }
    contents.add(unit.contents);
    const barcode = unit.barcode?.trim();
    if (barcode) {
      if (barcodes.has(barcode)) errors.push(`Barcode ${barcode} dipakai lebih dari sekali.`);
      barcodes.add(barcode);
    }
    for (const error of new Set(validateTiers(unit.tiers))) errors.push(`Satuan ${label}: ${error}`);
  }
  return errors;
}

/** Merapikan isian sebelum dikirim: huruf besar untuk satuan, spasi dibuang, satuan terkecil di depan. */
export function normalizeProductDraft(draft: ProductDraft): ProductDraft {
  return {
    code: draft.code.trim(),
    name: draft.name.trim(),
    category: draft.category?.trim().toUpperCase() || null,
    cost: draft.cost,
    isActive: draft.isActive,
    units: [...draft.units]
      .sort((a, b) => a.contents - b.contents)
      .map((unit) => ({
        ...(unit.id ? { id: unit.id } : {}),
        name: unit.name.trim().toUpperCase(),
        contents: unit.contents,
        ...(unit.barcode?.trim() ? { barcode: unit.barcode.trim() } : {}),
        tiers: [...unit.tiers].sort((a, b) => a.minQty - b.minQty),
      })),
  };
}
