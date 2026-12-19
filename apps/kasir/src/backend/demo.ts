import type { Product, ReceiptLine, ReceiptStore } from '@tm/core';
import { createDemoStaff } from './demoStaff';
import type { KasirBackend, SaleRecord, SavedSale, SyncSettings } from './types';

function product(
  id: string,
  code: string,
  name: string,
  category: string,
  price: number,
  extra: Partial<Product> = {},
): Product {
  return {
    id,
    code,
    name,
    category,
    stock: 100,
    isActive: true,
    units: [{ name: 'PCS', contents: 1, barcode: code, tiers: [{ minQty: 1, price }] }],
    ...extra,
  };
}

/** Data contoh untuk mencoba layar kasir di browser tanpa server. */
export const demoProducts: Product[] = [
  {
    id: 'demo-indomie',
    code: '089686010947',
    name: 'Indomie Goreng 85g',
    category: 'Mi Instan',
    stock: 480,
    isActive: true,
    units: [
      {
        name: 'PCS',
        contents: 1,
        barcode: '089686010947',
        tiers: [
          { minQty: 1, price: 3_500 },
          { minQty: 12, price: 3_300 },
          { minQty: 48, price: 3_200 },
        ],
      },
      { name: 'DUS', contents: 40, barcode: '189686010944', tiers: [{ minQty: 1, price: 150_000 }] },
    ],
  },
  product('demo-aqua', '8886008101053', 'Aqua Botol 600ml', 'Minuman', 4_000),
  product('demo-gula', '8992772112011', 'Gulaku Gula Pasir 1kg', 'Sembako', 18_500),
  product('demo-minyak', '8993496104023', 'Bimoli Minyak Goreng 2L', 'Sembako', 39_000),
  product('demo-kopi', '8991002101104', 'Kapal Api Special Mix 25g', 'Kopi', 1_500, {
    units: [
      {
        name: 'SACHET',
        contents: 1,
        barcode: '8991002101104',
        tiers: [
          { minQty: 1, price: 1_500 },
          { minQty: 10, price: 1_400 },
        ],
      },
      { name: 'RENTENG', contents: 10, barcode: '8991002101111', tiers: [{ minQty: 1, price: 13_500 }] },
    ],
  }),
  product('demo-sabun', '8999999195649', 'Lifebuoy Sabun Batang 75g', 'Perawatan Diri', 4_500),
  product('demo-teh', '8996001600146', 'Teh Pucuk Harum 350ml', 'Minuman', 4_000),
  product('demo-telur', '2000000000015', 'Telur Ayam per Butir', 'Sembako', 2_200),
];

export const demoStore: ReceiptStore = {
  name: 'Toko Tekad Mandiri',
  address: 'Alamat toko diatur di Pengaturan Struk',
  phone: '08xx-xxxx-xxxx',
  footer: 'Terima kasih, selamat belanja kembali',
  hasLogo: false,
};

export function createDemoBackend(
  initialProducts: Product[] = demoProducts,
  options: { seedUsers?: boolean } = { seedUsers: true },
): KasirBackend & {
  sales: SaleRecord[];
  printed: { lines: ReceiptLine[]; openDrawer: boolean }[];
} {
  let products = initialProducts;
  const sales: SaleRecord[] = [];
  const synced = new Set<string>();
  let settings: SyncSettings = { serverUrl: '', deviceKey: '' };
  let resetDone = '';
  const printed: { lines: ReceiptLine[]; openDrawer: boolean }[] = [];
  const staff = createDemoStaff(sales, options);
  return {
    kind: 'demo',
    usesSampleData: () => true,
    sales,
    printed,
    loadCatalog: async () => products,
    getStore: async () => demoStore,
    async saveSale(sale): Promise<SavedSale> {
      sales.push(sale);
      const day = sale.createdAt.slice(0, 10).replaceAll('-', '');
      return { receiptNumber: `TM-${day}-${String(sales.length).padStart(4, '0')}` };
    },
    async printReceipt(lines, openDrawer) {
      printed.push({ lines, openDrawer });
    },
    pendingSales: async () => sales.filter((sale) => !synced.has(sale.id)).length,
    syncSettings: async () => settings,
    async saveSyncSettings({ serverUrl, deviceKey }) {
      settings = { serverUrl: serverUrl.trim().replace(/\/+$/, ''), deviceKey: deviceKey.trim() };
    },
    syncOutbox: async () => ({
      users: [],
      shifts: [],
      cashMovements: [],
      sales: sales.filter((sale) => !synced.has(sale.id)),
    }),
    async markSynced(result) {
      for (const id of result.sales) synced.add(id);
      return sales.filter((sale) => !synced.has(sale.id)).length;
    },
    async applyDataReset(reset) {
      if (resetDone === reset.id) return 0;
      resetDone = reset.id;
      const cutoff = Date.parse(reset.at);
      const before = sales.length;
      sales.splice(0, sales.length, ...sales.filter((sale) => Date.parse(sale.createdAt) >= cutoff));
      return before - sales.length;
    },
    async replaceCatalog(next) {
      products = next;
    },
    async applyPairing(pairing) {
      if ((await staff.staffStatus()).hasAdmin) {
        throw new Error('PC ini sudah dipakai. Ubah lewat Pengaturan Server dengan PIN admin.');
      }
      if (!pairing.users.some((u) => u.isActive && u.role === 'ADMIN')) {
        throw new Error('Server belum punya akun admin dari PC kasir lama. Buka PC lama dan tunggu sampai semua data terkirim.');
      }
      settings = { serverUrl: pairing.serverUrl.replace(/\/+$/, ''), deviceKey: pairing.deviceKey };
      await staff.mergeUsers(pairing.users);
    },
    ...staff,
  };
}
