import { invoke } from '@tauri-apps/api/core';
import type { Product, ReceiptLine, ReceiptStore } from '@tm/core';
import { demoProducts } from './demo';
import type {
  ClosedShift,
  KasirBackend,
  SaleRecord,
  SavedSale,
  Shift,
  ShiftSummary,
  StaffStatus,
  StaffUser,
} from './types';

/** id semua barang contoh, untuk mengenali bila katalog masih data contoh. */
const SAMPLE_IDS = new Set(demoProducts.map((product) => product.id));

/** Jembatan ke perintah Rust di src-tauri/src/commands.rs. */
export function createTauriBackend(): KasirBackend {
  let sample = false;
  return {
    kind: 'tauri',
    usesSampleData: () => sample,
    async loadCatalog() {
      let products = await invoke<Product[]>('load_catalog');
      // Sebelum tersambung ke server, isi barang contoh agar aplikasi bisa dicoba.
      if (products.length === 0 && (await invoke<boolean>('seed_sample_catalog', { products: demoProducts }))) {
        products = await invoke<Product[]>('load_catalog');
      }
      sample = products.length > 0 && products.every((product) => SAMPLE_IDS.has(product.id));
      return products;
    },
    getStore: () => invoke<ReceiptStore>('get_store'),
    saveSale: (sale: SaleRecord) => invoke<SavedSale>('save_sale', { sale }),
    printReceipt: (lines: ReceiptLine[], openDrawer: boolean) =>
      invoke<void>('print_receipt', { lines, openDrawer }),
    pendingSales: () => invoke<number>('pending_sales'),
    staffStatus: () => invoke<StaffStatus>('staff_status'),
    createFirstAdmin: (name, pin) => invoke<StaffUser>('create_first_admin', { name, pin }),
    addUser: (input) => invoke<StaffUser>('add_user', { ...input }),
    verifyPin: (userId, pin) => invoke<StaffUser>('verify_pin', { userId, pin }),
    openShift: (input) => invoke<Shift>('open_shift', { ...input }),
    shiftSummary: (shiftId) => invoke<ShiftSummary>('shift_summary', { shiftId }),
    addCashMovement: (input) => invoke<void>('add_cash_movement', { ...input }),
    closeShift: (input) => invoke<ClosedShift>('close_shift', { ...input }),
  };
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
