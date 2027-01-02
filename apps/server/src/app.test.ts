import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { upsertOwner } from './auth';
import { createPool, type Db } from './db';
import { migrate } from './migrate';
import { resetTrialData } from './reset';

/**
 * Tes ini butuh PostgreSQL sungguhan. Isi TEST_DATABASE_URL untuk menjalankannya,
 * misalnya postgres://postgres@localhost:5432/tm_test. Tanpa itu, tes dilewati.
 */
const url = process.env.TEST_DATABASE_URL;
const KEY = 'kunci-tes-rahasia';
const auth = { authorization: `Bearer ${KEY}` };

describe.skipIf(!url)('server API', () => {
  let db: Db;
  let app: ReturnType<typeof buildApp>;
  let productId: string;

  beforeAll(async () => {
    db = createPool(url);
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    app = buildApp(db, { deviceKey: KEY, webDir: null });
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  beforeEach(async () => {
    await db.query('TRUNCATE data_reset, stock_receipts, profit_rules, price_change_requests, kasir_pairing_codes, kasir_pcs, web_sessions, sales, cash_movements, shifts, users, stock_movements, price_tiers, product_units, products, categories CASCADE');
    await db.query('UPDATE pricing_settings SET rounding = 500, ppn_percent = 11');
    const category = await db.query<{ id: string }>(`INSERT INTO categories (name) VALUES ('Mi Instan') RETURNING id`);
    const product = await db.query<{ id: string }>(
      `INSERT INTO products (code, name, category_id, stock, avg_cost) VALUES ('089686010947', 'Indomie Goreng 85g', $1, 480, 2900) RETURNING id`,
      [category.rows[0]!.id],
    );
    productId = product.rows[0]!.id;
    const pcs = await db.query<{ id: string }>(
      `INSERT INTO product_units (product_id, name, contents, barcode) VALUES ($1, 'PCS', 1, '089686010947') RETURNING id`,
      [productId],
    );
    const dus = await db.query<{ id: string }>(
      `INSERT INTO product_units (product_id, name, contents, barcode) VALUES ($1, 'DUS', 40, '189686010944') RETURNING id`,
      [productId],
    );
    await db.query(
      `INSERT INTO price_tiers (unit_id, min_qty, price) VALUES ($1, 1, 3500), ($1, 12, 3300), ($2, 1, 150000)`,
      [pcs.rows[0]!.id, dus.rows[0]!.id],
    );
  });

  function sale(overrides: Record<string, unknown> = {}) {
    return {
      id: randomUUID(),
      receiptNumber: `TM-20261210-${Math.floor(Math.random() * 9999)}`,
      createdAt: '2026-12-10T02:00:00.000Z',
      cashierId: 'kasir-demo',
      cashierName: 'Siti',
      items: [
        {
          productId,
          productName: 'Indomie Goreng 85g',
          unitName: 'PCS',
          unitContents: 1,
          qty: 12,
          baseQty: 12,
          unitPrice: 3300,
          subtotal: 39600,
          isWholesale: true,
        },
      ],
      total: 39600,
      payments: [{ method: 'CASH', amount: 39600 }],
      cashReceived: 50000,
      change: 10400,
      ...overrides,
    };
  }

  it('reports health', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.json()).toEqual({ ok: true });
  });

  it('bumps the catalog version on price changes but not on stock changes', async () => {
    const version = async () => (await app.inject({ method: 'GET', headers: auth, url: '/api/catalog/versi' })).json().version as number;
    const start = await version();
    expect((await app.inject({ method: 'GET', headers: auth, url: '/api/catalog' })).json().version).toBe(start);

    // Penjualan dan barang datang hanya mengubah stok: kasir tidak perlu mengunduh ulang.
    await db.query('UPDATE products SET stock = stock - 1, updated_at = now() WHERE id = $1', [productId]);
    expect(await version()).toBe(start);

    await db.query(`UPDATE price_tiers SET price = 3600 WHERE min_qty = 1 AND price = 3500`);
    const afterPrice = await version();
    expect(afterPrice).toBeGreaterThan(start);
    await db.query(`UPDATE products SET name = 'Indomie Goreng 85 gr' WHERE id = $1`, [productId]);
    expect(await version()).toBeGreaterThan(afterPrice);
  });

  it('serves the catalog in the core Product shape without cost', async () => {
    const res = await app.inject({ method: 'GET', headers: auth, url: '/api/catalog' });
    const [product] = res.json().products;
    expect(product).toEqual({
      id: productId,
      code: '089686010947',
      name: 'Indomie Goreng 85g',
      category: 'Mi Instan',
      stock: 480,
      isActive: true,
      units: [
        { name: 'PCS', contents: 1, barcode: '089686010947', tiers: [{ minQty: 1, price: 3500 }, { minQty: 12, price: 3300 }] },
        { name: 'DUS', contents: 40, barcode: '189686010944', tiers: [{ minQty: 1, price: 150000 }] },
      ],
    });
    expect(JSON.stringify(res.json())).not.toContain('2900');
  });

  it('records a sale once, lowers stock and stores cost', async () => {
    const s = sale();
    const first = await app.inject({ method: 'POST', headers: auth, url: '/api/sales/sync', payload: { sales: [s] } });
    expect(first.json().results).toEqual([{ id: s.id, status: 'created' }]);
    const again = await app.inject({ method: 'POST', headers: auth, url: '/api/sales/sync', payload: { sales: [s] } });
    expect(again.json().results).toEqual([{ id: s.id, status: 'duplicate' }]);

    const stock = await db.query('SELECT stock FROM products WHERE id = $1', [productId]);
    expect(stock.rows[0].stock).toBe(468);
    const item = await db.query('SELECT cost, subtotal FROM sale_items');
    expect(item.rows).toEqual([{ cost: 2900 * 12, subtotal: 39600 }]);
    const moves = await db.query('SELECT qty_change, reason FROM stock_movements');
    expect(moves.rows).toEqual([{ qty_change: -12, reason: 'SALE' }]);
  });

  it('rejects inconsistent sales without blocking the rest', async () => {
    const good = sale();
    const bad = sale({ total: 1 });
    const res = await app.inject({ method: 'POST', headers: auth, url: '/api/sales/sync', payload: { sales: [bad, good] } });
    const results = res.json().results;
    expect(results[0]).toMatchObject({ id: bad.id, status: 'rejected' });
    expect(results[0].error).toContain('Total tidak sama');
    expect(results[1]).toEqual({ id: good.id, status: 'created' });
  });

  it('keeps the audit log append-only', async () => {
    await db.query(`INSERT INTO audit_log (action, entity) VALUES ('PRICE_CHANGE', 'product')`);
    await expect(db.query('DELETE FROM audit_log')).rejects.toThrow('tidak boleh');
  });

  it('refuses /api without the device key', async () => {
    const none = await app.inject({ method: 'GET', url: '/api/catalog' });
    expect(none.statusCode).toBe(401);
    const wrong = await app.inject({ method: 'GET', url: '/api/catalog', headers: { authorization: 'Bearer salah' } });
    expect(wrong.statusCode).toBe(401);
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
  });

  it('receives users, shifts, cash movements and sales from the kasir PC', async () => {
    const kasirId = randomUUID();
    const shiftId = randomUUID();
    const openShift = {
      id: shiftId,
      cashierId: kasirId,
      openedAt: '2026-12-12T00:00:00+08:00',
      openingCounted: 100000,
      openingExpected: null,
      openingReason: null,
      closedAt: null,
      countedNotes: null,
      countedCash: null,
      expectedCash: null,
      closingReason: null,
      approvedBy: null,
      leftInDrawer: null,
    };
    const movement = {
      id: randomUUID(),
      shiftId,
      direction: 'OUT',
      amount: 10000,
      reason: 'Beli galon',
      createdAt: '2026-12-12T01:00:00+08:00',
    };
    const s = sale({ cashierId: kasirId, shiftId });
    const payload = {
      users: [{ id: kasirId, name: 'Siti', role: 'KASIR', isActive: true, createdAt: '2026-12-11T00:00:00+08:00' }],
      shifts: [openShift],
      cashMovements: [movement],
      sales: [s, sale({ total: 1 })],
    };
    const res = await app.inject({ method: 'POST', url: '/api/kasir/sync', headers: auth, payload });
    const body = res.json();
    expect(body.users).toEqual([kasirId]);
    expect(body.shifts).toEqual([{ id: shiftId, closed: false }]);
    expect(body.cashMovements).toEqual([movement.id]);
    expect(body.sales).toEqual([s.id]);
    expect(body.rejected).toHaveLength(1);
    expect(body.rejected[0]).toMatchObject({ kind: 'sale' });

    // Kiriman ulang aman, lalu shift ditutup.
    const closed = { ...openShift, closedAt: '2026-12-12T08:00:00+08:00', countedNotes: { '100000': 1 }, countedCash: 100000,
      expectedCash: 129600, closingReason: 'salah kembalian', leftInDrawer: 50000 };
    const again = await app.inject({
      method: 'POST', url: '/api/kasir/sync', headers: auth,
      payload: { ...payload, shifts: [closed], sales: [s] },
    });
    expect(again.json()).toMatchObject({ shifts: [{ id: shiftId, closed: true }], sales: [s.id], rejected: [] });
    // Kiriman lama (shift masih buka) tidak membuka shift yang sudah tutup.
    await app.inject({ method: 'POST', url: '/api/kasir/sync', headers: auth, payload: { shifts: [openShift] } });

    const shift = await db.query('SELECT closed_at IS NOT NULL AS closed, counted_cash, difference_reason, left_in_drawer FROM shifts');
    expect(shift.rows).toEqual([{ closed: true, counted_cash: 100000, difference_reason: 'salah kembalian', left_in_drawer: 50000 }]);
    const count = await db.query('SELECT COUNT(*)::int AS n FROM sales WHERE shift_id = $1 AND cashier_id = $2', [shiftId, kasirId]);
    expect(count.rows[0].n).toBe(1);
    const moves = await db.query('SELECT COUNT(*)::int AS n FROM cash_movements');
    expect(moves.rows[0].n).toBe(1);
  });

  it('lets the owner log in and see today in the store time zone', async () => {
    await upsertOwner(db, 'Pak Owner', 'Owner@Toko.id', 'rahasia123');
    const wrong = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'owner@toko.id', password: 'salah' } });
    expect(wrong.statusCode).toBe(401);
    const noSession = await app.inject({ method: 'GET', url: '/web-api/ringkasan' });
    expect(noSession.statusCode).toBe(401);

    const ok = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'OWNER@toko.id', password: 'rahasia123' } });
    const { token, user } = ok.json();
    expect(user).toMatchObject({ name: 'Pak Owner', role: 'PEMILIK' });
    const web = { authorization: `Bearer ${token}` };

    const kasirId = randomUUID();
    const shiftId = randomUUID();
    const now = new Date().toISOString();
    await app.inject({
      method: 'POST', url: '/api/kasir/sync', headers: auth,
      payload: {
        users: [{ id: kasirId, name: 'Siti', role: 'KASIR', isActive: true, createdAt: now }],
        shifts: [{ id: shiftId, cashierId: kasirId, openedAt: now, openingCounted: 100000, openingExpected: null,
          openingReason: null, closedAt: null, countedNotes: null, countedCash: null, expectedCash: null,
          closingReason: null, approvedBy: null, leftInDrawer: null }],
        cashMovements: [{ id: randomUUID(), shiftId, direction: 'OUT', amount: 5000, reason: 'Beli galon', createdAt: now }],
        sales: [sale({ createdAt: now, cashierId: kasirId, shiftId })],
      },
    });

    const res = await app.inject({ method: 'GET', url: '/web-api/ringkasan?period=hari', headers: web });
    const body = res.json();
    expect(body).toMatchObject({ total: 39600, count: 1, average: 39600, grossProfit: 39600 - 2900 * 12 });
    expect(body.payments).toEqual([{ method: 'CASH', amount: 39600 }]);
    expect(body.daily).toHaveLength(7);
    expect(body.daily[6].total).toBe(39600);
    expect(body.cashiers[0]).toMatchObject({ name: 'Siti', transactions: 1, total: 39600, closedAt: null });
    expect(body.topProducts[0]).toMatchObject({ name: 'Indomie Goreng 85g', qty: 12, total: 39600 });
    expect(body.cashOut).toMatchObject({ total: 5000, items: [{ reason: 'Beli galon', cashier: 'Siti' }] });

    const day = await app.inject({ method: 'GET', url: `/web-api/penjualan?date=${body.to}`, headers: web });
    expect(day.json().sales[0]).toMatchObject({ cashier: 'Siti', total: 39600, methods: ['CASH'] });

    await app.inject({ method: 'POST', url: '/web-api/keluar', headers: web });
    const after = await app.inject({ method: 'GET', url: '/web-api/saya', headers: web });
    expect(after.statusCode).toBe(401);
  });

  it('pairs a new kasir PC with a 6-digit code from the owner web', async () => {
    await upsertOwner(db, 'Pak Owner', 'pasang@toko.id', 'rahasia123');
    const login = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'pasang@toko.id', password: 'rahasia123' } });
    const web = { authorization: `Bearer ${login.json().token}` };
    const pinHash = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA';
    const kasirId = randomUUID();
    await app.inject({
      method: 'POST', url: '/api/kasir/sync', headers: auth,
      payload: { users: [{ id: kasirId, name: 'Siti', role: 'KASIR', isActive: true, createdAt: '2026-12-11T00:00:00+08:00', pinHash }] },
    });
    // Kiriman lama tanpa hash PIN tidak menghapus hash yang sudah ada.
    await app.inject({
      method: 'POST', url: '/api/kasir/sync', headers: auth,
      payload: { users: [{ id: kasirId, name: 'Siti', role: 'KASIR', isActive: true, createdAt: '2026-12-11T00:00:00+08:00' }] },
    });

    expect((await app.inject({ method: 'POST', url: '/web-api/pc-kasir/kode' })).statusCode).toBe(401);
    const made = await app.inject({ method: 'POST', url: '/web-api/pc-kasir/kode', headers: web });
    const { code, expiresAt } = made.json();
    expect(code).toMatch(/^\d{6}$/);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());

    const wrongCode = code === '000000' ? '000001' : '000000';
    const wrong = await app.inject({ method: 'POST', url: '/api/kasir/pasang', payload: { code: wrongCode } });
    expect(wrong.statusCode).toBe(401);

    const ok = await app.inject({ method: 'POST', url: '/api/kasir/pasang', payload: { code } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ deviceKey: KEY, pcNumber: 2, users: [{ id: kasirId, name: 'Siti', role: 'KASIR', pinHash }] });
    // Sekali pakai.
    expect((await app.inject({ method: 'POST', url: '/api/kasir/pasang', payload: { code } })).statusCode).toBe(401);

    // PC berikutnya dapat nomor 3. Lima tebakan salah membuat kode hangus.
    const second = (await app.inject({ method: 'POST', url: '/web-api/pc-kasir/kode', headers: web })).json().code;
    const other = second === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/kasir/pasang', payload: { code: other } });
    expect((await app.inject({ method: 'POST', url: '/api/kasir/pasang', payload: { code: second } })).statusCode).toBe(401);
    const third = (await app.inject({ method: 'POST', url: '/web-api/pc-kasir/kode', headers: web })).json().code;
    expect((await app.inject({ method: 'POST', url: '/api/kasir/pasang', payload: { code: third } })).json().pcNumber).toBe(3);

    const users = await app.inject({ method: 'GET', url: '/api/kasir/pengguna', headers: auth });
    expect(users.json().users).toEqual([expect.objectContaining({ id: kasirId, pinHash })]);
    expect((await app.inject({ method: 'GET', url: '/api/kasir/pengguna' })).statusCode).toBe(401);
  });

  it('locks an email after 5 wrong passwords', async () => {
    await upsertOwner(db, 'Pak Owner', 'owner@toko.id', 'rahasia123');
    for (let i = 0; i < 5; i++) {
      await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'owner@toko.id', password: 'x' } });
    }
    const res = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'owner@toko.id', password: 'rahasia123' } });
    expect(res.statusCode).toBe(429);
  });
  it('imports products from a file and updates them on a second import', async () => {
    // Email lain: email pada tes sebelumnya sudah terkunci karena salah password.
    await upsertOwner(db, 'Pak Owner', 'impor@toko.id', 'rahasia123');
    const ok = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'impor@toko.id', password: 'rahasia123' } });
    const web = { authorization: `Bearer ${ok.json().token}` };

    const first = await app.inject({
      method: 'POST',
      url: '/web-api/barang/impor',
      headers: web,
      payload: {
        items: [
          { code: '8993200664993', name: 'CIMORY BANANA', unit: 'PCS', category: 'SUSU UHT', barcode: '8993200664993', stock: 12 },
          { code: 'PLASTIK K', name: 'PLASTIK KHARISMA', unit: 'PAK', category: 'PLASTIK', cost: 9000, price: 12000 },
        ],
      },
    });
    expect(first.json()).toEqual({ created: 2, updated: 0, pricesSet: 1, pricesRequested: 0, unitPricesSet: 0, unitsSkipped: [], barcodeTaken: [] });

    const second = await app.inject({
      method: 'POST',
      url: '/web-api/barang/impor',
      headers: web,
      payload: {
        items: [
          { code: '8993200664993', name: 'CIMORY BANANA 200ML', unit: 'BTL', price: 7500, stock: 99 },
          { code: 'BARU', name: 'BARANG BARU', unit: 'PCS', barcode: '8993200664993' },
          // Kode sama dengan huruf kecil: barang lama yang diperbarui, bukan barang kembar.
          { code: 'plastik k', name: 'PLASTIK KHARISMA ALL', unit: 'PAK', price: 13000 },
        ],
      },
    });
    expect(second.json()).toEqual({ created: 1, updated: 2, pricesSet: 2, pricesRequested: 0, unitPricesSet: 0, unitsSkipped: [], barcodeTaken: ['BARU (8993200664993)'] });

    const list = await app.inject({ method: 'GET', url: '/web-api/barang?q=cimory', headers: web });
    expect(list.json()).toMatchObject({
      total: 1,
      noPrice: 1,
      products: [{ code: '8993200664993', name: 'CIMORY BANANA 200ML', unit: 'BTL', category: 'SUSU UHT', price: 7500, stock: 12 }],
    });
    const noPrice = await app.inject({ method: 'GET', url: '/web-api/barang?saring=tanpa-harga', headers: web });
    expect(noPrice.json().products.map((p: { code: string }) => p.code)).toEqual(['BARU']);
    // Barang tanpa harga tetap dikirim ke kasir (kasir menolak memasukkannya ke keranjang).
    const beforePrice = await app.inject({ method: 'GET', url: '/api/catalog', headers: auth });
    const baruUnits = beforePrice.json().products.find((p: { code: string }) => p.code === 'BARU').units;
    expect(baruUnits[0].tiers).toEqual([]);

    // Kasir langsung menerima barang baru, tanpa modal.
    const catalog = await app.inject({ method: 'GET', url: '/api/catalog', headers: auth });
    const cimory = catalog.json().products.find((p: { code: string }) => p.code === '8993200664993');
    expect(cimory.units).toEqual([{ name: 'BTL', contents: 1, barcode: '8993200664993', tiers: [{ minQty: 1, price: 7500 }] }]);

    // Pemilik mengisi harga barang yang belum punya harga; langsung berlaku di kasir.
    const baru = noPrice.json().products[0];
    const priced = await app.inject({
      method: 'POST',
      url: `/web-api/barang/${baru.id}/harga`,
      headers: web,
      payload: { price: 5000, cost: 4200 },
    });
    expect(priced.json()).toMatchObject({ code: 'BARU', price: 5000, cost: 4200 });
    const afterPrice = await app.inject({ method: 'GET', url: '/api/catalog', headers: auth });
    const baruAfter = afterPrice.json().products.find((p: { code: string }) => p.code === 'BARU');
    expect(baruAfter.units[0].tiers).toEqual([{ minQty: 1, price: 5000 }]);
    const rejected = await app.inject({ method: 'POST', url: `/web-api/barang/${baru.id}/harga`, headers: web, payload: { price: 0 } });
    expect(rejected.statusCode).toBe(400);
    const exported = await app.inject({ method: 'GET', url: '/web-api/barang/ekspor', headers: web });
    const exportedCodes = exported.json().products.map((p: { code: string }) => p.code);
    expect(exportedCodes.filter((code: string) => code.toUpperCase() === 'PLASTIK K')).toEqual(['PLASTIK K']);
    expect(exportedCodes).toEqual(expect.arrayContaining(['PLASTIK K', '8993200664993', 'BARU']));
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity = 'product' ORDER BY id`);
    expect(audit.rows.map((row) => row.action)).toEqual(['IMPORT_PRODUCTS', 'IMPORT_PRODUCTS', 'SET_PRICE']);

    const bad = await app.inject({ method: 'POST', url: '/web-api/barang/impor', headers: web, payload: { items: [{ code: '', name: 'x', unit: 'PCS' }] } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain('barang ke-1');
  });
  it('imports bigger units with their own prices and keeps the other units', async () => {
    await upsertOwner(db, 'Pak Owner', 'satuan@toko.id', 'rahasia123');
    const ok = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'satuan@toko.id', password: 'rahasia123' } });
    const web = { authorization: `Bearer ${ok.json().token}` };
    const send = async (items: unknown[]) =>
      (await app.inject({ method: 'POST', url: '/web-api/barang/impor', headers: web, payload: { items } })).json();
    const units = async (code: string) => {
      const catalog = await app.inject({ method: 'GET', url: '/api/catalog', headers: auth });
      return catalog.json().products.find((p: { code: string }) => p.code === code).units;
    };

    const first = await send([
      // DUS isi 40 sudah ada: harganya diperbarui, barcode dan harga grosir PCS tetap.
      { code: '089686010947', name: 'Indomie Goreng 85g', unit: 'PCS', price: 3600, units: [
        { name: 'DUS', contents: 40, price: 118000 },
        { name: 'RTG', contents: 10, price: 35000 },
      ] },
      { code: 'ROKOK', name: 'ROKOK', unit: 'BKS', price: 21000, units: [{ name: 'SLOP', contents: 10, price: 205000 }] },
    ]);
    expect(first).toMatchObject({ created: 1, updated: 1, pricesSet: 2, unitPricesSet: 3, unitsSkipped: [] });
    expect(await units('089686010947')).toEqual([
      { name: 'PCS', contents: 1, barcode: '089686010947', tiers: [{ minQty: 1, price: 3600 }, { minQty: 12, price: 3300 }] },
      { name: 'RTG', contents: 10, tiers: [{ minQty: 1, price: 35000 }] },
      { name: 'DUS', contents: 40, barcode: '189686010944', tiers: [{ minQty: 1, price: 118000 }] },
    ]);

    // Nama satuan yang bentrok tidak menggagalkan seluruh impor.
    const second = await send([
      { code: 'ROKOK', name: 'ROKOK', unit: 'SLOP', price: 22000, units: [{ name: 'SLOP', contents: 20, price: 400000 }] },
    ]);
    expect(second).toMatchObject({ updated: 1, pricesSet: 1, unitPricesSet: 0, unitsSkipped: ['ROKOK (SLOP isi 20)'] });
    expect(await units('ROKOK')).toEqual([
      { name: 'BKS', contents: 1, tiers: [{ minQty: 1, price: 22000 }] },
      { name: 'SLOP', contents: 10, tiers: [{ minQty: 1, price: 205000 }] },
    ]);
    // File tanpa satuan besar tidak menghapus satuan yang sudah ada.
    await send([{ code: 'ROKOK', name: 'ROKOK', unit: 'BKS', price: 23000 }]);
    expect(await units('ROKOK')).toHaveLength(2);
  });
  it('finds one product from a scanned barcode or code for quick price changes', async () => {
    await upsertOwner(db, 'Pak Owner', 'scan@toko.id', 'rahasia123');
    const ok = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'scan@toko.id', password: 'rahasia123' } });
    const web = { authorization: `Bearer ${ok.json().token}` };
    const scan = async (kode: string) =>
      (await app.inject({ method: 'GET', url: `/web-api/barang/scan?kode=${encodeURIComponent(kode)}`, headers: web })).json().product;

    expect(await scan('089686010947')).toMatchObject({
      id: productId,
      price: 3500,
      isActive: true,
      hasOtherPrices: true,
      scannedUnit: { name: 'PCS', contents: 1 },
    });
    // Barcode dus menunjuk barang yang sama, tapi satuannya dikenali sebagai dus.
    expect(await scan('189686010944')).toMatchObject({ id: productId, price: 3500, scannedUnit: { name: 'DUS', contents: 40 } });
    // Hanya yang persis sama, bukan sebagian.
    expect(await scan('08968601')).toBeNull();
    const id = (await db.query<{ id: string }>(`INSERT INTO products (code, name) VALUES ('A5677A', 'Kue Kacang') RETURNING id`)).rows[0]!.id;
    await db.query(`INSERT INTO product_units (product_id, name, contents) VALUES ($1, 'PCS', 1)`, [id]);
    expect(await scan('a5677a')).toMatchObject({ id, price: null, hasOtherPrices: false });
    expect((await app.inject({ method: 'GET', url: '/web-api/barang/scan?kode=', headers: web })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/web-api/barang/scan?kode=1' })).statusCode).toBe(401);
  });
  it('lets the owner add and edit a product with units and wholesale prices', async () => {
    await upsertOwner(db, 'Pak Owner', 'ubah@toko.id', 'rahasia123');
    const ok = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'ubah@toko.id', password: 'rahasia123' } });
    const web = { authorization: `Bearer ${ok.json().token}` };

    const created = await app.inject({
      method: 'POST',
      url: '/web-api/barang',
      headers: web,
      payload: {
        code: '8990000000017',
        name: 'Kopi Sachet',
        category: 'kopi',
        cost: 1200,
        isActive: true,
        units: [{ name: 'pcs', contents: 1, barcode: '8990000000017', tiers: [{ minQty: 1, price: 1500 }] }],
      },
    });
    expect(created.statusCode).toBe(200);
    const product = created.json();
    expect(product).toMatchObject({ category: 'KOPI', cost: 1200, stock: 0, units: [{ name: 'PCS', contents: 1 }] });

    // Ubah: nama, tambah harga grosir, tambah satuan RENTENG isi 10.
    const pcs = product.units[0];
    const edited = await app.inject({
      method: 'PUT',
      url: `/web-api/barang/${product.id}`,
      headers: web,
      payload: {
        ...product,
        name: 'Kopi Sachet 20g',
        units: [
          { ...pcs, tiers: [{ minQty: 1, price: 1500 }, { minQty: 10, price: 1400 }] },
          { name: 'RENTENG', contents: 10, barcode: '8990000000024', tiers: [{ minQty: 1, price: 14000 }] },
        ],
      },
    });
    expect(edited.statusCode).toBe(200);
    const saved = edited.json() as Record<string, unknown>;
    expect(edited.json().units).toEqual([
      { id: pcs.id, name: 'PCS', contents: 1, barcode: '8990000000017', tiers: [{ minQty: 1, price: 1500 }, { minQty: 10, price: 1400 }] },
      expect.objectContaining({ name: 'RENTENG', contents: 10, tiers: [{ minQty: 1, price: 14000 }] }),
    ]);

    const catalog = await app.inject({ method: 'GET', url: '/api/catalog', headers: auth });
    const kopi = catalog.json().products.find((p: { id: string }) => p.id === product.id);
    expect(kopi.name).toBe('Kopi Sachet 20g');
    expect(kopi.units.map((u: { name: string }) => u.name)).toEqual(['PCS', 'RENTENG']);

    // Kode kembar, barcode milik barang lain, dan isian salah ditolak dengan pesan jelas.
    const other = (await db.query(`SELECT id, code FROM products WHERE id <> $1 LIMIT 1`, [product.id])).rows[0];
    const sameCode = await app.inject({ method: 'PUT', url: `/web-api/barang/${product.id}`, headers: web, payload: { ...saved, code: other.code } });
    expect(sameCode.statusCode).toBe(409);
    expect(sameCode.json().error).toContain('sudah dipakai');
    const noSmallest = await app.inject({
      method: 'PUT',
      url: `/web-api/barang/${product.id}`,
      headers: web,
      payload: { ...saved, units: [{ name: 'DUS', contents: 40, tiers: [] }] },
    });
    expect(noSmallest.json().error).toContain('satuan terkecil');

    // Sembunyikan: hilang dari kasir.
    await app.inject({ method: 'PUT', url: `/web-api/barang/${product.id}`, headers: web, payload: { ...saved, isActive: false } });
    const after = await app.inject({ method: 'GET', url: '/api/catalog', headers: auth });
    expect(after.json().products.some((p: { id: string }) => p.id === product.id)).toBe(false);
    const hidden = await app.inject({ method: 'GET', url: '/web-api/barang?saring=disembunyikan', headers: web });
    expect(hidden.json()).toMatchObject({ hidden: 1, products: [{ id: product.id }] });

    const categories = await app.inject({ method: 'GET', url: '/web-api/kategori', headers: web });
    expect(categories.json().categories).toContain('KOPI');
  });

  it('applies admin price changes at once, notifies the owner, and lets the owner revert', async () => {
    const sent: { endpoint: string; title: string; body: string }[] = [];
    const pushApp = buildApp(db, {
      deviceKey: KEY,
      webDir: null,
      push: async (target, message) => {
        sent.push({ endpoint: target.endpoint, title: message.title, body: message.body });
        return target.endpoint.endsWith('/hilang') ? 'gone' : 'ok';
      },
    });
    const signIn = async (email: string) => {
      const res = await pushApp.inject({ method: 'POST', url: '/web-api/masuk', payload: { email, password: 'rahasia123' } });
      expect(res.statusCode).toBe(200);
      return { authorization: `Bearer ${res.json().token}` };
    };
    const catalogPcs = async () => {
      const res = await pushApp.inject({ method: 'GET', url: '/api/catalog', headers: auth });
      return res.json().products.find((p: { id: string }) => p.id === productId).units[0].tiers;
    };
    const waitForPush = async (count: number) => {
      for (let i = 0; i < 50 && sent.length < count; i++) await new Promise((r) => setTimeout(r, 20));
    };

    await upsertOwner(db, 'Pak Owner', 'setuju@toko.id', 'rahasia123');
    const owner = await signIn('setuju@toko.id');

    // Admin dari kasir (punya PIN) diberi akses web oleh pemilik.
    const adminId = randomUUID();
    await db.query(`INSERT INTO users (id, name, role, pin_hash) VALUES ($1, 'Bu Admin', 'ADMIN', 'argon2-hash')`, [adminId]);
    const notOwner = await pushApp.inject({ method: 'GET', url: '/web-api/akun-admin', headers: { authorization: 'Bearer salah' } });
    expect(notOwner.statusCode).toBe(401);
    const shortPassword = await pushApp.inject({
      method: 'POST',
      url: '/web-api/akun-admin',
      headers: owner,
      payload: { userId: adminId, email: 'admin@toko.id', password: 'pendek' },
    });
    expect(shortPassword.json().error).toBe('Password minimal 8 huruf.');
    const granted = await pushApp.inject({
      method: 'POST',
      url: '/web-api/akun-admin',
      headers: owner,
      payload: { userId: adminId, email: 'Admin@Toko.id', password: 'rahasia123' },
    });
    expect(granted.json()).toMatchObject({ id: adminId, email: 'admin@toko.id', hasPin: true });
    const admin = await signIn('admin@toko.id');
    expect((await pushApp.inject({ method: 'GET', url: '/web-api/akun-admin', headers: admin })).statusCode).toBe(403);

    // Pemilik menyalakan notifikasi di dua HP; satu sudah dihapus dari HP-nya.
    const key = await pushApp.inject({ method: 'GET', url: '/web-api/notifikasi/kunci', headers: owner });
    expect(key.json().publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    for (const endpoint of ['https://web.push.apple.com/iphone', 'https://fcm.googleapis.com/hilang']) {
      const on = await pushApp.inject({
        method: 'POST',
        url: '/web-api/notifikasi/nyalakan',
        headers: owner,
        payload: { endpoint, keys: { p256dh: 'BPk', auth: 'au' }, origin: 'https://toko.sslip.io' },
      });
      expect(on.statusCode).toBe(200);
    }
    const subject = await db.query(`SELECT subject FROM push_settings`);
    expect(subject.rows[0].subject).toBe('https://toko.sslip.io');

    // Admin mengubah harga eceran PCS: kasir langsung Rp3.700, pemilik dikabari.
    const asked = await pushApp.inject({ method: 'POST', url: `/web-api/barang/${productId}/harga`, headers: admin, payload: { price: 3700, cost: 3000 } });
    expect(asked.json()).toMatchObject({ price: 3700, cost: 3000, pendingPrice: null, hasPending: false });
    expect(await catalogPcs()).toEqual([{ minQty: 1, price: 3700 }, { minQty: 12, price: 3300 }]);
    await waitForPush(2);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ title: 'Harga diubah admin', body: 'Bu Admin mengubah Indomie Goreng 85g: PCS Rp3.500 → Rp3.700 (+1 harga grosir)' });
    // Langganan yang sudah hilang dihapus sesudah kiriman selesai, jadi tunggu sebentar.
    const endpoints = async () => (await db.query(`SELECT endpoint FROM push_subscriptions`)).rows.map((r) => r.endpoint);
    for (let i = 0; i < 50 && (await endpoints()).length > 1; i++) await new Promise((r) => setTimeout(r, 20));
    expect(await endpoints()).toEqual(['https://web.push.apple.com/iphone']);

    // Harga yang sama persis tidak membuat catatan atau notifikasi baru.
    await pushApp.inject({ method: 'POST', url: `/web-api/barang/${productId}/harga`, headers: admin, payload: { price: 3700 } });
    expect((await db.query(`SELECT count(*)::int AS n FROM price_change_requests`)).rows[0].n).toBe(1);

    // Perubahan kedua sebelum dicek digabung: harga lama tetap Rp3.500 (yang terakhir dilihat pemilik).
    await pushApp.inject({ method: 'POST', url: `/web-api/barang/${productId}/harga`, headers: admin, payload: { price: 3800 } });
    expect(await catalogPcs()).toEqual([{ minQty: 1, price: 3800 }, { minQty: 12, price: 3300 }]);
    const pending = await pushApp.inject({ method: 'GET', url: '/web-api/persetujuan', headers: owner });
    expect(pending.json().pending).toBe(1);
    const request = pending.json().requests[0];
    expect(request).toMatchObject({ name: 'Indomie Goreng 85g', requestedBy: 'Bu Admin', status: 'PENDING', cost: 3000 });
    expect(request.next[0].tiers).toEqual([{ minQty: 1, price: 3800 }, { minQty: 12, price: 3300 }]);
    expect(request.before[0].tiers[0]).toEqual({ minQty: 1, price: 3500 });

    // Admin tidak bisa menandai sendiri.
    const selfApprove = await pushApp.inject({ method: 'POST', url: '/web-api/persetujuan/setujui', headers: admin, payload: { ids: [request.id] } });
    expect(selfApprove.statusCode).toBe(403);

    // Pemilik menekan Oke: harga tetap, catatan selesai.
    const approved = await pushApp.inject({ method: 'POST', url: '/web-api/persetujuan/setujui', headers: owner, payload: { ids: [request.id] } });
    expect(approved.json()).toEqual({ decided: 1, pending: 0 });
    expect(await catalogPcs()).toEqual([{ minQty: 1, price: 3800 }, { minQty: 12, price: 3300 }]);
    const again = await pushApp.inject({ method: 'POST', url: '/web-api/persetujuan/setujui', headers: owner, payload: { ids: [request.id] } });
    expect(again.json().decided).toBe(0);

    // Admin mengubah harga DUS lewat formulir lengkap: langsung berlaku, lalu pemilik mengembalikan.
    const detail = (await pushApp.inject({ method: 'GET', url: `/web-api/barang/${productId}`, headers: admin })).json();
    const draft = {
      code: detail.code,
      name: 'Indomie Goreng 85 g',
      category: detail.category,
      cost: detail.cost,
      isActive: true,
      units: detail.units.map((u: { name: string; contents: number; tiers: unknown[] }) =>
        u.name === 'DUS' ? { ...u, tiers: [{ minQty: 1, price: 152000 }] } : u,
      ),
    };
    const saved = await pushApp.inject({ method: 'PUT', url: `/web-api/barang/${productId}`, headers: admin, payload: draft });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().name).toBe('Indomie Goreng 85 g');
    expect(saved.json().units.find((u: { name: string }) => u.name === 'DUS').tiers).toEqual([{ minQty: 1, price: 152000 }]);
    expect(saved.json().pending).toBeUndefined();
    const reverted = await pushApp.inject({ method: 'POST', url: '/web-api/persetujuan/tolak', headers: owner, payload: { ids: 'semua' } });
    expect(reverted.json()).toEqual({ decided: 1, pending: 0 });
    const catalog = await pushApp.inject({ method: 'GET', url: '/api/catalog', headers: auth });
    const dus = catalog.json().products.find((p: { id: string }) => p.id === productId).units[1];
    expect(dus.tiers).toEqual([{ minQty: 1, price: 150000 }]);

    // Admin mengimpor harga: langsung berlaku; harga dari pemilik menggantikan catatan.
    const imported = await pushApp.inject({
      method: 'POST',
      url: '/web-api/barang/impor',
      headers: admin,
      payload: { items: [{ code: '089686010947', name: 'Indomie Goreng 85 g', unit: 'PCS', price: 3900 }, { code: 'KOPI1', name: 'KOPI', unit: 'PCS', price: 2000 }] },
    });
    expect(imported.json()).toMatchObject({ created: 1, updated: 1, pricesSet: 2, pricesRequested: 0 });
    const kopi = (await pushApp.inject({ method: 'GET', url: '/web-api/barang?q=kopi1', headers: owner })).json().products[0];
    expect(kopi).toMatchObject({ price: 2000, pendingPrice: null });
    await pushApp.inject({ method: 'POST', url: `/web-api/barang/${kopi.id}/harga`, headers: owner, payload: { price: 2500 } });
    const left = await pushApp.inject({ method: 'GET', url: '/web-api/persetujuan', headers: owner });
    expect(left.json().requests.map((r: { name: string }) => r.name)).toEqual(['Indomie Goreng 85 g']);
    const history = await pushApp.inject({ method: 'GET', url: '/web-api/persetujuan?status=riwayat', headers: admin });
    expect(history.json().requests.map((r: { status: string }) => r.status)).toEqual(
      expect.arrayContaining(['APPROVED', 'REJECTED', 'REPLACED']),
    );
    await waitForPush(5);
    expect(sent.at(-1)!.title).toBe('2 harga diubah admin, belum dicek');

    // Ajuan lama dari sebelum aturan baru (belum diterapkan): baru dipakai saat pemilik Oke.
    await db.query(`UPDATE price_change_requests SET status = 'APPROVED' WHERE status = 'PENDING'`);
    const pcsUnit = detail.units.find((u: { name: string }) => u.name === 'PCS');
    await db.query(
      `INSERT INTO price_change_requests (product_id, requested_by, new_prices, old_prices, applied) VALUES ($1, $2, $3, $4, FALSE)`,
      [productId, adminId, JSON.stringify([{ unitId: pcsUnit.id, unit: 'PCS', contents: 1, tiers: [{ minQty: 1, price: 4000 }] }]), JSON.stringify([])],
    );
    const legacy = (await pushApp.inject({ method: 'GET', url: '/web-api/barang?q=indomie', headers: owner })).json().products[0];
    expect(legacy).toMatchObject({ price: 3900, pendingPrice: 4000, hasPending: true });
    await pushApp.inject({ method: 'POST', url: '/web-api/persetujuan/setujui', headers: owner, payload: { ids: 'semua' } });
    expect((await catalogPcs())[0]).toEqual({ minQty: 1, price: 4000 });

    const audit = await db.query(`SELECT action, approved_by FROM audit_log WHERE action IN ('APPROVE_PRICE', 'REVERT_PRICE') ORDER BY id`);
    expect(audit.rows.map((r) => r.action)).toEqual(['APPROVE_PRICE', 'REVERT_PRICE', 'APPROVE_PRICE']);
    expect(audit.rows[0].approved_by).toBeTruthy();

    // Cabut akses web admin: sesinya langsung keluar.
    await pushApp.inject({ method: 'POST', url: `/web-api/akun-admin/${adminId}/cabut`, headers: owner });
    expect((await pushApp.inject({ method: 'GET', url: '/web-api/saya', headers: admin })).statusCode).toBe(401);
    await pushApp.close();
  });

  it('records stock in, a stock count, and lists what to buy', async () => {
    await upsertOwner(db, 'Pak Owner', 'stok@toko.id', 'rahasia123');
    const ok = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'stok@toko.id', password: 'rahasia123' } });
    const web = { authorization: `Bearer ${ok.json().token}` };
    const dus = await db.query<{ id: string }>(`SELECT id FROM product_units WHERE name = 'DUS'`);

    // Laku 90 pcs dalam 30 hari = 3/hari. Stok 480 - 90 = 390: cukup lama, belum perlu dibeli.
    const sold = sale({
      createdAt: new Date(Date.now() - 86_400_000).toISOString(),
      items: [{ productId, productName: 'Indomie Goreng 85g', unitName: 'PCS', unitContents: 1, qty: 90, baseQty: 90,
        unitPrice: 3300, subtotal: 297000, isWholesale: true }],
      total: 297000, payments: [{ method: 'CASH', amount: 297000 }], cashReceived: 297000, change: 0,
    });
    await app.inject({ method: 'POST', url: '/api/sales/sync', headers: auth, payload: { sales: [sold] } });
    let list = await app.inject({ method: 'GET', url: '/web-api/stok/beli', headers: web });
    expect(list.json().items).toEqual([]);

    // Dihitung: tinggal 10 pcs (hilang 380). Sekarang perlu dibeli.
    const counted = await app.inject({ method: 'POST', url: '/web-api/stok/hitung', headers: web,
      payload: { items: [{ productId, counted: 10 }] } });
    expect(counted.json().results[0]).toMatchObject({ before: 390, counted: 10, difference: -380, value: -380 * 2900 });
    list = await app.inject({ method: 'GET', url: '/web-api/stok/beli', headers: web });
    expect(list.json().items[0]).toMatchObject({ name: 'Indomie Goreng 85g', stock: 10, reason: 'cepat-habis', suggest: 32 });

    // Penjualan sebelum dihitung yang baru terkirim tidak mengurangi stok lagi.
    await app.inject({ method: 'POST', url: '/api/sales/sync', headers: auth,
      payload: { sales: [sale({ createdAt: new Date(Date.now() - 3_600_000).toISOString() })] } });
    expect((await db.query(`SELECT stock FROM products WHERE id = $1`, [productId])).rows[0].stock).toBe(10);

    // Datang 2 dus @ 124.000 (3.100/pcs): stok 10 + 80 = 90, modal (10x2900 + 248000) / 90.
    const received = await app.inject({ method: 'POST', url: '/web-api/stok/masuk', headers: web,
      payload: { supplier: 'Sales Indofood', items: [{ productId, unitId: dus.rows[0]!.id, qty: 2, unitCost: 124000 }] } });
    expect(received.statusCode).toBe(200);
    expect(received.json()).toMatchObject({ items: 1, totalCost: 248000 });
    const after = (await db.query(`SELECT stock, avg_cost FROM products WHERE id = $1`, [productId])).rows[0];
    expect(after).toEqual({ stock: 90, avg_cost: Math.round((10 * 2900 + 248000) / 90) });
    const receipts = await app.inject({ method: 'GET', url: '/web-api/stok/masuk', headers: web });
    expect(receipts.json().receipts[0]).toMatchObject({ supplier: 'Sales Indofood', items: [{ qty: 2, unit: 'DUS', unitCost: 124000 }] });

    // Batas minimum manual 100: masuk daftar lagi walau stok cukup untuk 30 hari.
    list = await app.inject({ method: 'GET', url: '/web-api/stok/beli', headers: web });
    expect(list.json().items).toEqual([]);
    await app.inject({ method: 'POST', url: `/web-api/barang/${productId}/batas-stok`, headers: web, payload: { minStock: 100 } });
    list = await app.inject({ method: 'GET', url: '/web-api/stok/beli', headers: web });
    expect(list.json().items[0]).toMatchObject({ reason: 'di-bawah-batas', minStock: 100 });

    const counts = await app.inject({ method: 'GET', url: '/web-api/stok/hitung', headers: web });
    expect(counts.json().counts[0]).toMatchObject({ name: 'Indomie Goreng 85g', difference: -380, by: 'Pak Owner' });

    const bad = await app.inject({ method: 'POST', url: '/web-api/stok/masuk', headers: web,
      payload: { items: [{ productId, unitId: randomUUID(), qty: 1 }] } });
    expect(bad.statusCode).toBe(400);
  });

  it('saves profit rules and an invoice with stock in and new selling prices', async () => {
    await upsertOwner(db, 'Pak Owner', 'faktur@toko.id', 'rahasia123');
    const signIn = async (email: string) => {
      const res = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email, password: 'rahasia123' } });
      return { authorization: `Bearer ${res.json().token}` };
    };
    const owner = await signIn('faktur@toko.id');
    const units = (await db.query<{ id: string; name: string }>(`SELECT id, name FROM product_units WHERE product_id = $1`, [productId])).rows;
    const pcs = units.find((u) => u.name === 'PCS')!.id;
    const dus = units.find((u) => u.name === 'DUS')!.id;

    // Pengaturan bawaan dan aturan untung.
    const setup = await app.inject({ method: 'GET', url: '/web-api/harga/kalkulator', headers: owner });
    expect(setup.json()).toMatchObject({ rounding: 500, ppnPercent: 11, rules: [] });
    await app.inject({ method: 'POST', url: '/web-api/harga/untung', headers: owner, payload: { kind: 'DEFAULT', percent: 20 } });
    await app.inject({ method: 'POST', url: '/web-api/harga/untung', headers: owner, payload: { kind: 'CATEGORY', ref: 'Mi Instan', percent: 12.5 } });
    await app.inject({ method: 'POST', url: '/web-api/harga/untung', headers: owner, payload: { kind: 'SUPPLIER', ref: ' PT  Puji Surya ', percent: 16 } });
    await app.inject({ method: 'POST', url: '/web-api/harga/untung', headers: owner, payload: { kind: 'PRODUCT', ref: productId, percent: 25 } });
    const removed = await app.inject({ method: 'POST', url: '/web-api/harga/untung', headers: owner, payload: { kind: 'PRODUCT', ref: productId, percent: null } });
    expect(removed.json().rules).toEqual([
      { kind: 'CATEGORY', ref: 'Mi Instan', percent: 12.5, label: 'Mi Instan' },
      { kind: 'DEFAULT', ref: null, percent: 20, label: null },
      { kind: 'SUPPLIER', ref: 'pt puji surya', percent: 16, label: 'PT Puji Surya' },
    ]);
    const badCategory = await app.inject({ method: 'POST', url: '/web-api/harga/untung', headers: owner, payload: { kind: 'CATEGORY', ref: 'Tidak Ada', percent: 10 } });
    expect(badCategory.statusCode).toBe(400);
    const settings = await app.inject({ method: 'POST', url: '/web-api/harga/pengaturan', headers: owner, payload: { rounding: 1000, ppnPercent: 11 } });
    expect(settings.json().rounding).toBe(1000);

    // Pemilik menyimpan faktur: 2 DUS @124.000, diskon 2%, PPN 11% belum termasuk; harga baru langsung berlaku.
    const saved = await app.inject({
      method: 'POST',
      url: '/web-api/harga/faktur',
      headers: owner,
      payload: {
        supplier: 'PT Puji Surya',
        addStock: true,
        ppnMode: 'PPN_EXCLUDED',
        ppnPercent: 11,
        items: [{ productId, unitId: dus, qty: 2, price: 124000, discounts: [2], cut: 0, prices: [{ unitId: pcs, price: 4000 }, { unitId: dus, price: 150000 }] }],
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ items: 1, pricesChanged: 1 });
    const product = (await db.query(`SELECT stock, avg_cost FROM products WHERE id = $1`, [productId])).rows[0];
    // Modal per PCS faktur = 124.000 x 2 x 0,98 x 1,11 / 80 = 3.372; rata-rata dengan 480 PCS lama @2.900.
    expect(product).toEqual({ stock: 560, avg_cost: 2967 });
    const catalog = await app.inject({ method: 'GET', url: '/api/catalog', headers: auth });
    expect(catalog.json().products.find((p: { id: string }) => p.id === productId).units[0].tiers).toEqual([
      { minQty: 1, price: 4000 },
      { minQty: 12, price: 3300 },
    ]);
    const receipts = await app.inject({ method: 'GET', url: '/web-api/stok/masuk', headers: owner });
    expect(receipts.json().receipts[0].items[0]).toMatchObject({ qty: 2, unit: 'DUS', unitCost: 134887, calc: { discounts: [2], costPerBase: 3372 } });
    expect((await db.query(`SELECT count(*)::int AS n FROM price_change_requests`)).rows[0].n).toBe(0);

    // Admin hanya menghitung harga (tanpa stok): harga langsung berlaku, dicatat untuk dicek pemilik.
    const adminId = randomUUID();
    await db.query(`INSERT INTO users (id, name, role) VALUES ($1, 'Bu Admin', 'ADMIN')`, [adminId]);
    await app.inject({ method: 'POST', url: '/web-api/akun-admin', headers: owner, payload: { userId: adminId, email: 'adm@toko.id', password: 'rahasia123' } });
    const admin = await signIn('adm@toko.id');
    const onlyPrice = await app.inject({
      method: 'POST',
      url: '/web-api/harga/faktur',
      headers: admin,
      payload: { addStock: false, ppnMode: 'NO_PPN', ppnPercent: 0, items: [{ productId, unitId: pcs, qty: 1, price: 3000, discounts: [], cut: 0, prices: [{ unitId: pcs, price: 3800 }] }] },
    });
    expect(onlyPrice.json()).toEqual({ receiptId: null, items: 1, pricesChanged: 1 });
    expect((await db.query(`SELECT stock FROM products WHERE id = $1`, [productId])).rows[0].stock).toBe(560);
    const checks = await app.inject({ method: 'GET', url: '/web-api/persetujuan', headers: owner });
    expect(checks.json().requests[0].before[0].tiers[0]).toEqual({ minQty: 1, price: 4000 });

    // Potongan lebih besar dari harga ditolak dengan nama barangnya.
    const tooMuch = await app.inject({
      method: 'POST',
      url: '/web-api/harga/faktur',
      headers: owner,
      payload: { addStock: true, ppnMode: 'NO_PPN', ppnPercent: 0, items: [{ productId, unitId: pcs, qty: 1, price: 3000, discounts: [], cut: 3000, prices: [] }] },
    });
    expect(tooMuch.statusCode).toBe(400);
    expect(tooMuch.json().error).toContain('Indomie Goreng 85g');
  });

  it('lets the owner delete an admin everywhere while keeping the history', async () => {
    await upsertOwner(db, 'Pak Owner', 'hapus@toko.id', 'rahasia123');
    const login = async (email: string) =>
      (await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email, password: 'rahasia123' } })).json().token;
    const owner = { authorization: `Bearer ${await login('hapus@toko.id')}` };
    const first = randomUUID();
    const second = randomUUID();
    await db.query(
      `INSERT INTO users (id, name, role, pin_hash) VALUES ($1, 'Bu Sari', 'ADMIN', 'h1'), ($2, 'Pak Budi', 'ADMIN', 'h2')`,
      [first, second],
    );
    await app.inject({ method: 'POST', url: '/web-api/akun-admin', headers: owner, payload: { userId: first, email: 'sari@toko.id', password: 'rahasia123' } });
    const sari = { authorization: `Bearer ${await login('sari@toko.id')}` };
    const listed = await app.inject({ method: 'GET', url: '/web-api/akun-admin', headers: owner });
    expect(listed.json().admins.find((a: { id: string }) => a.id === first)).toMatchObject({ email: 'sari@toko.id', pendingRequests: 0 });
    expect(listed.json().admins.find((a: { id: string }) => a.id === first).lastLogin).toBeTruthy();

    expect((await app.inject({ method: 'POST', url: `/web-api/akun-admin/${second}/hapus`, headers: sari })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/web-api/akun-admin/${first}/hapus`, headers: owner })).json()).toEqual({ ok: true });
    expect((await app.inject({ method: 'GET', url: '/web-api/saya', headers: sari })).statusCode).toBe(401);
    const after = await app.inject({ method: 'GET', url: '/web-api/akun-admin', headers: owner });
    expect(after.json().admins.map((a: { name: string }) => a.name)).toEqual(['Pak Budi']);

    // PC kasir menerima bahwa admin ini tidak aktif lagi; kiriman lama dari kasir tidak menghidupkannya.
    const users = await app.inject({ method: 'GET', url: '/api/kasir/pengguna', headers: auth });
    expect(users.json().users.find((u: { id: string }) => u.id === first).isActive).toBe(false);
    const resent = await app.inject({
      method: 'POST',
      url: '/api/kasir/sync',
      headers: auth,
      payload: { users: [{ id: first, name: 'Bu Sari', role: 'ADMIN', isActive: true, createdAt: '2026-12-10T01:00:00.000Z' }] },
    });
    expect(resent.json().users).toEqual([first]);
    const still = await db.query(`SELECT is_active FROM users WHERE id = $1`, [first]);
    expect(still.rows[0].is_active).toBe(false);

    // Admin kasir terakhir tidak boleh dihapus.
    const last = await app.inject({ method: 'POST', url: `/web-api/akun-admin/${second}/hapus`, headers: owner });
    expect(last.statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/web-api/akun-admin/${first}/hapus`, headers: owner })).statusCode).toBe(404);
  });

  it('lets the owner delete a cashier everywhere, but not while the cashier holds a shift', async () => {
    await upsertOwner(db, 'Pak Owner', 'kasir@toko.id', 'rahasia123');
    const owner = { authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'kasir@toko.id', password: 'rahasia123' } })).json().token}` };
    const siti = randomUUID();
    const ani = randomUUID();
    await db.query(`INSERT INTO users (id, name, role, pin_hash) VALUES ($1, 'Siti', 'KASIR', 'h1'), ($2, 'Ani', 'KASIR', 'h2')`, [siti, ani]);
    await db.query(`INSERT INTO shifts (cashier_id, opened_at, opening_cash) VALUES ($1, now(), 0)`, [ani]);

    const listed = (await app.inject({ method: 'GET', url: '/web-api/karyawan-kasir', headers: owner })).json().kasir;
    expect(listed.map((k: { name: string; shiftOpen: boolean }) => [k.name, k.shiftOpen])).toEqual([['Ani', true], ['Siti', false]]);

    const busy = await app.inject({ method: 'POST', url: `/web-api/karyawan-kasir/${ani}/hapus`, headers: owner });
    expect(busy.statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/web-api/karyawan-kasir/${siti}/hapus`, headers: owner })).json()).toEqual({ ok: true });
    const after = (await app.inject({ method: 'GET', url: '/web-api/karyawan-kasir', headers: owner })).json().kasir;
    expect(after.map((k: { name: string }) => k.name)).toEqual(['Ani']);
    expect((await app.inject({ method: 'POST', url: `/web-api/karyawan-kasir/${siti}/hapus`, headers: owner })).statusCode).toBe(404);

    // PC kasir menerima bahwa PIN Siti tidak berlaku lagi; kiriman lama tidak menghidupkannya.
    const users = (await app.inject({ method: 'GET', url: '/api/kasir/pengguna', headers: auth })).json().users;
    expect(users.find((u: { id: string }) => u.id === siti).isActive).toBe(false);
    await app.inject({ method: 'POST', url: '/api/kasir/sync', headers: auth,
      payload: { users: [{ id: siti, name: 'Siti', role: 'KASIR', isActive: true, createdAt: '2026-12-10T01:00:00.000Z' }] } });
    expect((await db.query(`SELECT is_active FROM users WHERE id = $1`, [siti])).rows[0].is_active).toBe(false);
  });

  it('deletes trial data but keeps products, prices, accounts and paired PCs', async () => {
    await upsertOwner(db, 'Pak Owner', 'reset@toko.id', 'rahasia123');
    const ok = await app.inject({ method: 'POST', url: '/web-api/masuk', payload: { email: 'reset@toko.id', password: 'rahasia123' } });
    const web = { authorization: `Bearer ${ok.json().token}` };
    const dus = (await db.query<{ id: string }>(`SELECT id FROM product_units WHERE name = 'DUS'`)).rows[0]!.id;
    await app.inject({ method: 'POST', url: '/web-api/harga/untung', headers: web, payload: { kind: 'DEFAULT', percent: 20 } });
    await db.query(`INSERT INTO kasir_pcs (number) VALUES (2)`);

    // Percobaan: kasir berjualan, barang datang mengubah modal, stok dihitung.
    const kasirId = randomUUID();
    const shiftId = randomUUID();
    const shift = { id: shiftId, cashierId: kasirId, openedAt: new Date(Date.now() - 3_600_000).toISOString(), openingCounted: 100000,
      openingExpected: null, openingReason: null, closedAt: null, countedNotes: null, countedCash: null, expectedCash: null,
      closingReason: null, approvedBy: null, leftInDrawer: null };
    const movement = { id: randomUUID(), shiftId, direction: 'OUT', amount: 5000, reason: 'Coba', createdAt: new Date(Date.now() - 1_800_000).toISOString() };
    const trialSale = sale({ cashierId: kasirId, shiftId, createdAt: new Date(Date.now() - 1_800_000).toISOString() });
    const trial = {
      users: [{ id: kasirId, name: 'Siti', role: 'KASIR', isActive: true, createdAt: '2026-12-11T00:00:00+08:00' }],
      shifts: [shift], cashMovements: [movement], sales: [trialSale],
    };
    expect((await app.inject({ method: 'POST', url: '/api/kasir/sync', headers: auth, payload: trial })).json().rejected).toEqual([]);
    await app.inject({ method: 'POST', url: '/web-api/stok/masuk', headers: web,
      payload: { items: [{ productId, unitId: dus, qty: 1, unitCost: 160000 }] } });
    await app.inject({ method: 'POST', url: '/web-api/stok/hitung', headers: web, payload: { items: [{ productId, counted: 7 }] } });
    expect((await db.query(`SELECT avg_cost FROM products WHERE id = $1`, [productId])).rows[0].avg_cost).not.toBe(2900);
    const before = (await app.inject({ method: 'GET', url: '/api/catalog/versi', headers: auth })).json();
    expect(before.reset).toBeNull();

    const { counts, reset } = await resetTrialData(db);
    expect(counts).toMatchObject({ sales: 1, shifts: 1, cashMovements: 1, stockReceipts: 1, productsWithStock: 1, costsRestored: 1 });

    for (const table of ['sales', 'sale_items', 'shifts', 'cash_movements', 'stock_receipts', 'stock_movements', 'audit_log']) {
      expect((await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, table).toBe(0);
    }
    expect((await db.query(`SELECT stock, counted_at, avg_cost FROM products WHERE id = $1`, [productId])).rows[0])
      .toEqual({ stock: 0, counted_at: null, avg_cost: 2900 });
    expect((await db.query(`SELECT count(*)::int AS n FROM price_tiers`)).rows[0].n).toBe(3);
    expect((await db.query(`SELECT count(*)::int AS n FROM users`)).rows[0].n).toBe(2);
    expect((await db.query(`SELECT count(*)::int AS n FROM profit_rules`)).rows[0].n).toBe(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM kasir_pcs`)).rows[0].n).toBe(1);
    // Web pemilik masih masuk dengan sesi yang sama.
    expect((await app.inject({ method: 'GET', url: '/web-api/stok/beli', headers: web })).statusCode).toBe(200);

    // PC kasir mendapat tanda hapus, dan versi barang naik supaya stok diambil ulang.
    const after = (await app.inject({ method: 'GET', url: '/api/catalog/versi', headers: auth })).json();
    expect(after.reset).toEqual(reset);
    expect(after.version).toBeGreaterThan(before.version);

    // Kiriman ulang data percobaan diterima tetapi tidak disimpan; penjualan baru tetap masuk.
    const newShift = { ...shift, id: randomUUID(), openedAt: new Date(Date.now() + 1000).toISOString() };
    const newSale = sale({ cashierId: kasirId, shiftId: newShift.id, createdAt: new Date(Date.now() + 2000).toISOString() });
    const lateMovement = { ...movement, id: randomUUID(), createdAt: new Date(Date.now() + 1000).toISOString() };
    const res = (await app.inject({ method: 'POST', url: '/api/kasir/sync', headers: auth,
      payload: { ...trial, shifts: [shift, newShift], cashMovements: [movement, lateMovement], sales: [trialSale, newSale] } })).json();
    expect(res).toMatchObject({ sales: [trialSale.id, newSale.id], cashMovements: [movement.id, lateMovement.id], rejected: [] });
    expect((await db.query(`SELECT id FROM sales`)).rows).toEqual([{ id: newSale.id }]);
    expect((await db.query(`SELECT id FROM shifts`)).rows).toEqual([{ id: newShift.id }]);
    expect((await db.query(`SELECT count(*)::int AS n FROM cash_movements`)).rows[0].n).toBe(0);
  });
});
