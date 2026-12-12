import { describe, expect, it, vi } from 'vitest';
import { createDemoBackend, demoProducts } from './backend/demo';
import type { SaleRecord } from './backend';
import { pullCatalog, pushOnce, testConnection } from './sync';

function sale(id: string): SaleRecord {
  return {
    id,
    createdAt: '2026-12-12T02:00:00.000Z',
    cashierId: 'k1',
    cashierName: 'Siti',
    items: [],
    total: 0,
    payments: [],
    cashReceived: 0,
    change: 0,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function backendWithServer() {
  const backend = createDemoBackend();
  await backend.saveSyncSettings({
    serverUrl: 'https://pos.contoh.id/',
    deviceKey: 'kunci',
    adminId: 'demo-admin',
    adminPin: '1234',
  });
  await backend.saveSale(sale('a'));
  await backend.saveSale(sale('b'));
  return backend;
}

describe('kirim ke server', () => {
  it('does nothing until the admin sets the server address', async () => {
    const backend = createDemoBackend();
    await backend.saveSale(sale('a'));
    const fetchFn = vi.fn();
    expect(await pushOnce(backend, fetchFn)).toEqual({ kind: 'off', pending: 1 });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('sends the outbox with the device key and marks what the server stored', async () => {
    const backend = await backendWithServer();
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      return json({ users: [], shifts: [], cashMovements: [], sales: body.sales.map((s: SaleRecord) => s.id), rejected: [] });
    });
    expect(await pushOnce(backend, fetchFn as typeof fetch)).toEqual({ kind: 'ok', pending: 0 });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://pos.contoh.id/api/kasir/sync');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer kunci');
    expect(await backend.pendingSales()).toBe(0);
  });

  it('keeps data queued when offline or the key is wrong', async () => {
    const backend = await backendWithServer();
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await pushOnce(backend, offline as typeof fetch)).toEqual({ kind: 'offline', pending: 2 });
    const wrongKey = vi.fn(async () => json({ error: 'x' }, 401));
    expect(await pushOnce(backend, wrongKey as typeof fetch)).toMatchObject({ kind: 'error', pending: 2 });
    expect(await backend.pendingSales()).toBe(2);
  });

  it('reports rows the server rejected and stops instead of looping', async () => {
    const backend = await backendWithServer();
    const fetchFn = vi.fn(async () =>
      json({ users: [], shifts: [], cashMovements: [], sales: ['a'], rejected: [{ kind: 'sale', id: 'b', error: 'x' }] }),
    );
    const state = await pushOnce(backend, fetchFn as typeof fetch);
    expect(state).toMatchObject({ kind: 'error', pending: 1 });
    expect(fetchFn.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('replaces the catalog only when the server has products', async () => {
    const backend = await backendWithServer();
    expect(await pullCatalog(backend, (async () => json({ products: [] })) as typeof fetch)).toBeNull();
    const fresh = [{ ...demoProducts[0]!, name: 'Nama Baru' }];
    expect(await pullCatalog(backend, (async () => json({ products: fresh })) as typeof fetch)).toEqual(fresh);
    expect(await backend.loadCatalog()).toEqual(fresh);
  });

  it('leaves out products that have no price yet', async () => {
    const backend = await backendWithServer();
    const priced = { ...demoProducts[0]!, name: 'Ada Harga' };
    const unpriced = { ...demoProducts[1]!, units: demoProducts[1]!.units.map((unit) => ({ ...unit, tiers: [] })) };
    expect(await pullCatalog(backend, (async () => json({ products: [unpriced] })) as typeof fetch)).toBeNull();
    expect(await pullCatalog(backend, (async () => json({ products: [priced, unpriced] })) as typeof fetch)).toEqual([priced]);
  });

  it('tests the connection before saving', async () => {
    const ok = (async () => json({ products: [] })) as typeof fetch;
    expect(await testConnection({ serverUrl: 'https://pos.contoh.id', deviceKey: 'k' }, ok)).toBeNull();
    const denied = (async () => json({}, 401)) as typeof fetch;
    expect(await testConnection({ serverUrl: 'https://pos.contoh.id', deviceKey: 'k' }, denied)).toContain('Kunci');
  });
});
