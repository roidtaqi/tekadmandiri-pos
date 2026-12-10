import { invoke } from '@tauri-apps/api/core';
import type { Product, ReceiptLine, ReceiptStore } from '@tm/core';
import type { KasirBackend, SaleRecord, SavedSale } from './types';

/** Jembatan ke perintah Rust di src-tauri/src/commands.rs. */
export function createTauriBackend(): KasirBackend {
  return {
    kind: 'tauri',
    loadCatalog: () => invoke<Product[]>('load_catalog'),
    getStore: () => invoke<ReceiptStore>('get_store'),
    saveSale: (sale: SaleRecord) => invoke<SavedSale>('save_sale', { sale }),
    printReceipt: (lines: ReceiptLine[], openDrawer: boolean) =>
      invoke<void>('print_receipt', { lines, openDrawer }),
    pendingSales: () => invoke<number>('pending_sales'),
  };
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
