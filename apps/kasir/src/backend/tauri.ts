import { invoke } from '@tauri-apps/api/core';
import type { Product, ReceiptLine, ReceiptStore } from '@tm/core';
import { demoProducts } from './demo';
import type {
  ClosedShift,
  DeviceSettings,
  KasirBackend,
  SaleRecord,
  SavedSale,
  Shift,
  ShiftSummary,
  StaffStatus,
  StaffUser,
  Outbox,
  SyncSettings,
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
      invoke<string | null>('print_receipt', { lines, openDrawer }),
    deviceSettings: () => invoke<{ devices: DeviceSettings; store: ReceiptStore }>('device_settings'),
    saveDeviceSettings: (input) => invoke<ReceiptStore>('save_device_settings', { ...input }),
    listPrinters: () => invoke<string[]>('list_printers'),
    listPorts: () => invoke<string[]>('list_ports'),
    testPrint: (devices) => invoke<void>('test_print', { devices }),
    testDrawer: (devices) => invoke<void>('test_drawer', { devices }),
    pendingSales: () => invoke<number>('pending_sales'),
    staffStatus: () => invoke<StaffStatus>('staff_status'),
    createFirstAdmin: (name, pin) => invoke<StaffUser>('create_first_admin', { name, pin }),
    addUser: (input) => invoke<StaffUser>('add_user', { ...input }),
    verifyPin: (userId, pin) => invoke<StaffUser>('verify_pin', { userId, pin }),
    openShift: (input) => invoke<Shift>('open_shift', { ...input }),
    shiftSummary: (shiftId) => invoke<ShiftSummary>('shift_summary', { shiftId }),
    addCashMovement: (input) => invoke<void>('add_cash_movement', { ...input }),
    closeShift: (input) => invoke<ClosedShift>('close_shift', { ...input }),
    syncSettings: () => invoke<SyncSettings>('sync_settings'),
    saveSyncSettings: (input) => invoke<void>('set_sync_settings', { ...input }),
    syncOutbox: () => invoke<Outbox>('sync_outbox'),
    markSynced: (synced) => invoke<number>('mark_synced', { synced }),
    applyPairing: (pairing) => invoke<void>('apply_pairing', { pairing }),
    mergeUsers: (users) => invoke<number>('merge_users', { users }),
    applyDataReset: (reset) => invoke<number>('apply_data_reset', { reset }),
    async replaceCatalog(products) {
      await invoke<void>('replace_catalog', { products });
      sample = false;
    },
  };
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
