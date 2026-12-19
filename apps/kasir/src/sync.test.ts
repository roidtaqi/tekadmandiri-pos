import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createDemoBackend, demoProducts } from './backend/demo';
import type { SaleRecord } from './backend';
import { checkCatalogVersion, pairWithCode, PRICE_CHECK_EVERY_MS, pullCatalog, pullUsers, pushOnce, testConnection, useSync } from './sync';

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
    expect(await pullCatalog(backend, (async () => json({ products: fresh, version: 7 })) as typeof fetch)).toEqual({
      products: fresh,
      version: 7,
    });
    expect(await backend.loadCatalog()).toEqual(fresh);
    // Server lama tanpa nomor versi tetap bisa dipakai.
    expect((await pullCatalog(backend, (async () => json({ products: fresh })) as typeof fetch))?.version).toBeNull();
  });

  it('asks the server for the catalog version number', async () => {
    const backend = await backendWithServer();
    const fetchFn = vi.fn(async () => json({ version: 12 }));
    expect(await checkCatalogVersion(backend, fetchFn as typeof fetch)).toBe(12);
    expect(fetchFn).toHaveBeenCalledWith('https://pos.contoh.id/api/catalog/versi', expect.anything());
    expect(await checkCatalogVersion(backend, (async () => json({}, 404)) as typeof fetch)).toBeNull();
    expect(await checkCatalogVersion(backend, (async () => { throw new TypeError('offline'); }) as typeof fetch)).toBeNull();
  });

  it('downloads the full catalog within seconds after a price change, and only then', async () => {
    vi.useFakeTimers();
    const backend = await backendWithServer();
    let version = 1;
    let price = 3500;
    const catalogCalls: number[] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/catalog/versi')) return json({ version });
      if (url.endsWith('/api/catalog')) {
        catalogCalls.push(version);
        const product = demoProducts[0]!;
        const units = product.units.map((u, i) => (i === 0 ? { ...u, tiers: [{ minQty: 1, price }] } : u));
        return json({ products: [{ ...product, units }], version });
      }
      if (url.endsWith('/api/kasir/pengguna')) return json({ users: [] });
      return json({ stored: { users: [], shifts: [], cashMovements: [], sales: [] }, rejected: [] });
    });
    const onCatalog = vi.fn();
    try {
      renderHook(() => useSync(backend, onCatalog));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(catalogCalls).toEqual([1]);

      // Tidak ada perubahan: hanya nomor versi yang ditanyakan.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PRICE_CHECK_EVERY_MS * 3);
      });
      expect(catalogCalls).toEqual([1]);

      // Pemilik mengubah harga: kasir mengambil daftar baru pada pengecekan berikutnya.
      version = 2;
      price = 3700;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PRICE_CHECK_EVERY_MS);
      });
      expect(catalogCalls).toEqual([1, 2]);
      const latest = onCatalog.mock.lastCall![0] as typeof demoProducts;
      expect(latest[0]!.units[0]!.tiers).toEqual([{ minQty: 1, price: 3700 }]);
    } finally {
      fetchMock.mockRestore();
      vi.useRealTimers();
    }
  });

  it('clears trial sales once after the server deletes trial data, then goes back to login', async () => {
    vi.useFakeTimers();
    const backend = await backendWithServer();
    let reset: { id: string; at: string } | null = null;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/catalog/versi')) return json({ version: 1, reset });
      if (url.endsWith('/api/catalog')) return json({ products: demoProducts, version: 1 });
      if (url.endsWith('/api/kasir/pengguna')) return json({ users: [] });
      return json({ users: [], shifts: [], cashMovements: [], sales: [], rejected: [] }, 500);
    });
    const onReset = vi.fn();
    try {
      renderHook(() => useSync(backend, vi.fn(), vi.fn(), onReset));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PRICE_CHECK_EVERY_MS);
      });
      expect(onReset).not.toHaveBeenCalled();
      expect(await backend.pendingSales()).toBe(2);

      reset = { id: 'r1', at: '2026-12-19T00:00:00Z' };
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PRICE_CHECK_EVERY_MS * 3);
      });
      expect(onReset).toHaveBeenCalledTimes(1);
      expect(await backend.pendingSales()).toBe(0);
    } finally {
      fetchMock.mockRestore();
      vi.useRealTimers();
    }
  });

  it('tests the connection before saving', async () => {
    const ok = (async () => json({ products: [] })) as typeof fetch;
    expect(await testConnection({ serverUrl: 'https://pos.contoh.id', deviceKey: 'k' }, ok)).toBeNull();
    const denied = (async () => json({}, 401)) as typeof fetch;
    expect(await testConnection({ serverUrl: 'https://pos.contoh.id', deviceKey: 'k' }, denied)).toContain('Kunci');
  });

  it('pairs a new PC with a code and brings the cashiers along', async () => {
    const backend = createDemoBackend(demoProducts, { seedUsers: false });
    const users = [
      { id: 'a1', name: 'Bu Rina', role: 'ADMIN', pinHash: 'demo:9876', isActive: true, createdAt: '2026-12-10T00:00:00Z' },
      { id: 'k1', name: 'Siti', role: 'KASIR', pinHash: 'demo:1111', isActive: true, createdAt: '2026-12-10T00:00:00Z' },
    ];
    const wrong = vi.fn(async () => json({ error: 'x' }, 401));
    expect(await pairWithCode(backend, 'https://pos.contoh.id', '123456', wrong as typeof fetch)).toContain('Kode salah');
    expect(await pairWithCode(backend, 'pos.contoh.id', '123456', wrong as typeof fetch)).toContain('https://');
    expect(wrong).toHaveBeenCalledTimes(1);

    const ok = vi.fn(async () => json({ deviceKey: 'kunci', pcNumber: 2, users }));
    expect(await pairWithCode(backend, 'https://pos.contoh.id/', '123456', ok as typeof fetch)).toBeNull();
    const [url, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://pos.contoh.id/api/kasir/pasang');
    expect(JSON.parse(init.body as string)).toEqual({ code: '123456' });
    expect(await backend.syncSettings()).toEqual({ serverUrl: 'https://pos.contoh.id', deviceKey: 'kunci' });
    expect((await backend.staffStatus()).users.map((u) => u.name)).toEqual(['Bu Rina', 'Siti']);
    expect(await backend.verifyPin('k1', '1111')).toMatchObject({ name: 'Siti' });

    // Kasir baru dari PC lain ikut turun saat berkala.
    const more = [...users, { ...users[1]!, id: 'k2', name: 'Budi', pinHash: 'demo:2222' }];
    expect(await pullUsers(backend, (async () => json({ users: more })) as typeof fetch)).toBe(1);
    expect(await pullUsers(backend, (async () => json({ users: more })) as typeof fetch)).toBe(0);
  });
});
