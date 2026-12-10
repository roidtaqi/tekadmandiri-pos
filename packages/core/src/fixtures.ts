import type { Product } from './types';

/** Contoh dari PRD: 1-11 pcs Rp3.500, 12-47 pcs Rp3.300, 48+ pcs Rp3.200, 1 dus Rp150.000. */
export const indomie: Product = {
  id: 'p-indomie',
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
        { minQty: 12, price: 3_300 },
        { minQty: 1, price: 3_500 },
        { minQty: 48, price: 3_200 },
      ],
    },
    { name: 'DUS', contents: 40, barcode: '189686010944', tiers: [{ minQty: 1, price: 150_000 }] },
  ],
};

export const aqua: Product = {
  id: 'p-aqua',
  code: '8886008101053',
  name: 'Aqua Botol 600ml',
  category: 'Minuman',
  stock: 120,
  isActive: true,
  units: [{ name: 'PCS', contents: 1, tiers: [{ minQty: 1, price: 4_000 }] }],
};

export const noPrice: Product = {
  id: 'p-baru',
  code: '1234567890',
  name: 'Barang Baru Belum Berharga',
  stock: 0,
  isActive: true,
  units: [{ name: 'PCS', contents: 1, tiers: [] }],
};
