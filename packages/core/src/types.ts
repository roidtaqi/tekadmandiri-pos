/** Semua nilai uang adalah rupiah bulat (integer), tanpa pecahan desimal. */
export type Rupiah = number;

/**
 * Satu tingkat harga dalam satu satuan. Berlaku bila jumlah di keranjang
 * (dalam satuan itu) >= minQty. Tingkat dengan minQty 1 adalah harga eceran.
 */
export interface PriceTier {
  minQty: number;
  price: Rupiah;
}

/** Satuan jual sebuah produk, misalnya pcs, pak, dus. */
export interface ProductUnit {
  /** Nama satuan yang tampil di layar dan struk, misalnya "PCS" atau "DUS". */
  name: string;
  /** Isi dalam satuan terkecil. Satuan terkecil selalu 1. */
  contents: number;
  /** Barcode kemasan untuk satuan ini, bila ada. */
  barcode?: string;
  /** Tingkat harga, boleh tidak urut. Kosong berarti belum punya harga. */
  tiers: PriceTier[];
}

export interface Product {
  id: string;
  /** Kode Stok dari data lama; sama dengan angka barcode kemasan satuan terkecil. */
  code: string;
  name: string;
  category?: string;
  /** Stok dalam satuan terkecil. */
  stock: number;
  /** Satuan jual, satuan terkecil (contents 1) lebih dulu. */
  units: ProductUnit[];
  isActive: boolean;
}

export type PaymentMethod = 'CASH' | 'QRIS' | 'TRANSFER';
