import type { Product } from './types';

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Salah ketik ringan: beda satu huruf (ganti, tambah, hapus) atau dua huruf
 * bersebelahan tertukar. Cukup cepat untuk ribuan SKU.
 */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length === b.length) {
    const diff: number[] = [];
    for (let k = 0; k < a.length && diff.length <= 2; k++) if (a[k] !== b[k]) diff.push(k);
    if (diff.length === 2) {
      const [x, y] = diff as [number, number];
      return y === x + 1 && a[x] === b[y] && a[y] === b[x];
    }
  }
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export interface SearchIndexEntry {
  product: Product;
  words: string[];
  haystack: string;
}

export function buildSearchIndex(products: readonly Product[]): SearchIndexEntry[] {
  return products
    .filter((product) => product.isActive)
    .map((product) => {
      const haystack = normalizeText(`${product.name} ${product.code} ${product.category ?? ''}`);
      return { product, haystack, words: haystack.split(' ') };
    });
}

function tokenScore(token: string, entry: SearchIndexEntry): number {
  if (entry.words.some((word) => word.startsWith(token))) return 3;
  if (entry.haystack.includes(token)) return 2;
  if (token.length >= 4 && entry.words.some((word) => withinOneEdit(token, word.slice(0, token.length)) || withinOneEdit(token, word))) {
    return 1;
  }
  return 0;
}

/**
 * Cari produk berdasarkan nama atau kode. Semua kata yang diketik harus cocok
 * (awal kata, bagian kata, atau salah ketik satu huruf untuk kata >= 4 huruf).
 */
export function searchProducts(index: readonly SearchIndexEntry[], query: string, limit = 30): Product[] {
  const tokens = normalizeText(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return [];

  const scored: { product: Product; score: number }[] = [];
  for (const entry of index) {
    let score = 0;
    for (const token of tokens) {
      const s = tokenScore(token, entry);
      if (s === 0) {
        score = 0;
        break;
      }
      score += s;
    }
    if (score > 0) scored.push({ product: entry.product, score });
  }

  return scored
    .sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name))
    .slice(0, limit)
    .map((item) => item.product);
}
