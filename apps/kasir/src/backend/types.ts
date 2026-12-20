import type { PaymentPart, Product, ReceiptLine, ReceiptStore, Rupiah } from '@tm/core';

export interface Cashier {
  id: string;
  name: string;
}

export type Role = 'KASIR' | 'ADMIN';

export interface StaffUser extends Cashier {
  role: Role;
}

export interface Shift {
  id: string;
  cashierId: string;
  cashierName: string;
  openedAt: string;
  openingCounted: Rupiah;
}

export interface StaffStatus {
  hasAdmin: boolean;
  users: StaffUser[];
  currentShift: Shift | null;
  /** Uang yang ditinggal di laci oleh shift terakhir; null bila belum pernah ada shift. */
  previousDrawer: Rupiah | null;
}

export interface ShiftSummary {
  shiftId: string;
  openingCounted: Rupiah;
  cashSales: Rupiah;
  cashIn: Rupiah;
  cashOut: Rupiah;
  expectedCash: Rupiah;
  transactions: number;
}

export interface ClosedShift {
  countedCash: Rupiah;
  expectedCash: Rupiah;
  difference: Rupiah;
  leftInDrawer: Rupiah;
}

export interface CloseShiftInput {
  shiftId: string;
  /** Jumlah lembar/keping per pecahan, kunci = nilai pecahan, misalnya { "100000": 2 }. */
  notes: Record<string, number>;
  leftInDrawer: Rupiah;
  reason?: string;
  approver?: { userId: string; pin: string };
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
  /** Shift yang sedang terbuka; transaksi ditolak bila shift sudah ditutup. */
  shiftId?: string;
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

/** Printer struk: nama printer Windows, atau port (COM3, /dev/usb/lp0). */
export type PrinterConfig = { kind: 'none' } | { kind: 'windows'; name: string } | { kind: 'port'; path: string };

/** Laci uang: lewat kabel ke printer, ke port PC sendiri, program dari pabrik laci, atau tidak ada. */
export type DrawerConfig =
  | { kind: 'printer' }
  | { kind: 'port'; path: string }
  | { kind: 'program'; path: string }
  | { kind: 'none' };

/** Pengaturan Alat: printer, lebar struk (huruf per baris), dan laci. */
export interface DeviceSettings {
  printer: PrinterConfig;
  columns: number;
  drawer: DrawerConfig;
}

/** Isi struk yang boleh diubah admin. Nama toko tetap. */
export interface ReceiptText {
  address: string;
  phone: string;
  footer: string;
}

/** Alamat server dan kunci perangkat, diatur admin di Pengaturan Server. */
export interface SyncSettings {
  serverUrl: string;
  deviceKey: string;
}

/** Akun kasir/admin dari server, dengan hash PIN (bukan PIN asli). */
export interface RemoteUser {
  id: string;
  name: string;
  role: Role;
  pinHash: string;
  isActive: boolean;
  createdAt: string;
}

/** Tanda dari server bahwa data percobaan sudah dihapus (tmpos-hapus-percobaan). */
export interface DataReset {
  id: string;
  /** Waktu hapus (ISO 8601). Penjualan, shift, dan kas sebelum ini ikut dihapus di PC kasir. */
  at: string;
}

/** Hasil memasang PC baru dengan kode 6 angka dari web pemilik. */
export interface Pairing extends SyncSettings {
  /** Nomor PC kasir ini; dipakai di nomor struk (TM2-..., TM3-...). */
  pcNumber: number;
  users: RemoteUser[];
}

/** Data yang belum terkirim ke server, dalam bentuk yang diterima POST /api/kasir/sync. */
export interface Outbox {
  users: { id: string }[];
  shifts: { id: string; closedAt: string | null }[];
  cashMovements: { id: string }[];
  sales: { id: string }[];
}

/** Balasan server: id yang sudah tersimpan di sana. */
export interface Synced {
  users: string[];
  shifts: { id: string; closed: boolean }[];
  cashMovements: string[];
  sales: string[];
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
  /**
   * Cetak struk; bila openDrawer true, laci ikut dibuka. Hasil berisi pesan
   * bila struk tercetak tetapi laci gagal dibuka; null bila semua beres.
   */
  printReceipt(lines: ReceiptLine[], openDrawer: boolean): Promise<string | null>;

  // Pengaturan Alat (admin).
  deviceSettings(): Promise<{ devices: DeviceSettings; store: ReceiptStore }>;
  /** Menyimpan alat dan isi struk; mengembalikan data toko terbaru untuk struk. */
  saveDeviceSettings(input: {
    adminId: string;
    adminPin: string;
    devices: DeviceSettings;
    receipt: ReceiptText;
  }): Promise<ReceiptStore>;
  listPrinters(): Promise<string[]>;
  listPorts(): Promise<string[]>;
  /** Cetak halaman tes dengan pilihan yang sedang diisi (belum disimpan). */
  testPrint(devices: DeviceSettings): Promise<void>;
  testDrawer(devices: DeviceSettings): Promise<void>;
  /** Jumlah data (transaksi, shift, kas, akun) yang belum terkirim ke server. */
  pendingSales(): Promise<number>;

  // Kirim ke server.
  syncSettings(): Promise<SyncSettings>;
  saveSyncSettings(input: SyncSettings & { adminId: string; adminPin: string }): Promise<void>;
  syncOutbox(): Promise<Outbox>;
  /** Menandai data terkirim; mengembalikan sisa yang belum terkirim. */
  markSynced(synced: Synced): Promise<number>;
  /** Mengganti salinan barang dengan data dari server. */
  replaceCatalog(products: Product[]): Promise<void>;
  /** PC baru (belum ada admin): simpan alamat, kunci, nomor PC, dan akun dari server. */
  applyPairing(pairing: Pairing): Promise<void>;
  /** Menyalin akun terbaru dari server; mengembalikan banyak akun yang berubah. */
  mergeUsers(users: RemoteUser[]): Promise<number>;
  /** Ikut menghapus data percobaan sesudah server menghapusnya; mengembalikan banyak baris yang dihapus. */
  applyDataReset(reset: DataReset): Promise<number>;

  // Akun dan shift. Semua aturan ditegakkan di sini (Rust), bukan hanya di layar.
  staffStatus(): Promise<StaffStatus>;
  createFirstAdmin(name: string, pin: string): Promise<StaffUser>;
  addUser(input: { adminId: string; adminPin: string; name: string; pin: string; role: Role }): Promise<StaffUser>;
  verifyPin(userId: string, pin: string): Promise<StaffUser>;
  openShift(input: { cashierId: string; pin: string; counted: Rupiah; reason?: string }): Promise<Shift>;
  shiftSummary(shiftId: string): Promise<ShiftSummary>;
  addCashMovement(input: { shiftId: string; direction: 'IN' | 'OUT'; amount: Rupiah; reason: string }): Promise<void>;
  closeShift(input: CloseShiftInput): Promise<ClosedShift>;
}
