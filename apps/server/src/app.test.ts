import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createPool, type Db } from './db';
import { migrate } from './migrate';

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
    app = buildApp(db, { deviceKey: KEY });
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  beforeEach(async () => {
    await db.query('TRUNCATE sales, cash_movements, shifts, users, stock_movements, price_tiers, product_units, products, categories CASCADE');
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
});
