import type { PaymentPart, Product, ReceiptLine, ReceiptStore, Rupiah } from '@tm/core';

export interface Cashier {
  id: string;
  name: string;
}

export interface SaleItemRecord {
  productId: string;
  productName: string;
  unitName: string;
  unitContents: number;
  qty: number;
  baseQty: number;
  unitPrice: Rupiah;
  subtotal: Rupiah;
  isWholesale: boolean;
}

/** Transaksi yang disimpan lokal lalu dikirim ke server (idempoten lewat id). */
export interface SaleRecord {
  id: string;
  createdAt: string;
  cashierId: string;
  cashierName: string;
  items: SaleItemRecord[];
  total: Rupiah;
  payments: PaymentPart[];
  cashReceived: Rupiah;
  change: Rupiah;
}

export interface SavedSale {
  receiptNumber: string;
}

/**
 * Semua yang dibutuhkan layar kasir dari luar. Di aplikasi Tauri ini dilayani
 * Rust (SQLite, printer ESC/POS, laci). Di browser biasa dipakai versi demo.
 */
export interface KasirBackend {
  kind: 'tauri' | 'demo';
  /** true bila barang yang tampil adalah data contoh, bukan data toko. */
  usesSampleData(): boolean;
  loadCatalog(): Promise<Product[]>;
  getStore(): Promise<ReceiptStore>;
  saveSale(sale: SaleRecord): Promise<SavedSale>;
  /** Cetak struk; bila openDrawer true, laci dibuka lewat printer. */
  printReceipt(lines: ReceiptLine[], openDrawer: boolean): Promise<void>;
  /** Jumlah transaksi yang belum terkirim ke server. */
  pendingSales(): Promise<number>;
}
