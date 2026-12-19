import type { Product } from '@tm/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DataReset, KasirBackend, Pairing, RemoteUser, Synced, SyncSettings } from './backend';

/**
 * Alamat server bawaan, ditanam saat installer dibuat (lihat
 * .github/workflows/release-kasir.yml). Kosong saat dijalankan tanpa itu;
 * admin lalu mengetiknya sendiri.
 */
export const DEFAULT_SERVER_URL: string = (import.meta.env.VITE_SERVER_URL ?? '').trim().replace(/\/+$/, '');

/** Keadaan kiriman ke server, ditampilkan di bilah atas layar jualan. */
export type SyncState =
  | { kind: 'off'; pending: number }
  | { kind: 'ok'; pending: number }
  | { kind: 'offline'; pending: number }
  | { kind: 'error'; pending: number; message: string };

/** Satu kiriman tidak pernah lebih dari ini putaran, agar tidak berputar terus. */
const MAX_ROUNDS = 20;
const TIMEOUT_MS = 20_000;

type Fetch = typeof fetch;

function authHeaders(settings: SyncSettings): Record<string, string> {
  return { Authorization: `Bearer ${settings.deviceKey}`, 'Content-Type': 'application/json' };
}

async function call(fetchFn: Fetch, url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function httpError(status: number): string {
  if (status === 401) return 'Kunci perangkat salah. Minta admin memeriksa Pengaturan Server.';
  if (status === 503) return 'Server belum diatur.';
  return `Server menolak (kode ${status}).`;
}

class HttpError extends Error {}

/**
 * Mengirim semua data yang belum terkirim, sedikit demi sedikit. Data yang
 * sudah diterima server ditandai terkirim. Kiriman ulang aman (idempoten).
 */
export async function pushOnce(backend: KasirBackend, fetchFn: Fetch = fetch): Promise<SyncState> {
  const settings = await backend.syncSettings();
  if (!settings.serverUrl) return { kind: 'off', pending: await backend.pendingSales() };
  let pending = await backend.pendingSales();
  let rejected = 0;
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const outbox = await backend.syncOutbox();
      const size = outbox.users.length + outbox.shifts.length + outbox.cashMovements.length + outbox.sales.length;
      if (size === 0) break;
      const response = await call(fetchFn, `${settings.serverUrl}/api/kasir/sync`, {
        method: 'POST',
        headers: authHeaders(settings),
        body: JSON.stringify(outbox),
      });
      if (!response.ok) throw new HttpError(httpError(response.status));
      const result = (await response.json()) as Synced & { rejected?: unknown[] };
      rejected = result.rejected?.length ?? 0;
      const before = pending;
      pending = await backend.markSynced(result);
      // Tidak ada yang berkurang (sisanya ditolak server): berhenti, coba lagi nanti.
      if (pending >= before) break;
    }
  } catch (error) {
    if (error instanceof HttpError) return { kind: 'error', pending, message: error.message };
    return { kind: 'offline', pending };
  }
  if (rejected > 0) {
    return { kind: 'error', pending, message: `${rejected} data ditolak server. Hubungi admin.` };
  }
  return { kind: 'ok', pending };
}

/** Daftar barang dari server beserta nomor versinya (lihat checkCatalogVersion). */
export interface PulledCatalog {
  products: Product[];
  /** null bila server lama belum mengirim nomor versi. */
  version: number | null;
}

/** Mengambil daftar barang dan harga terbaru dari server. null bila tidak bisa. */
export async function pullCatalog(backend: KasirBackend, fetchFn: Fetch = fetch): Promise<PulledCatalog | null> {
  const settings = await backend.syncSettings();
  if (!settings.serverUrl) return null;
  try {
    const response = await call(fetchFn, `${settings.serverUrl}/api/catalog`, { headers: authHeaders(settings) });
    if (!response.ok) return null;
    const { products, version } = (await response.json()) as { products: Product[]; version?: unknown };
    // Server belum berisi barang: tetap pakai salinan yang ada.
    if (!Array.isArray(products) || products.length === 0) return null;
    await backend.replaceCatalog(products);
    return { products, version: typeof version === 'number' ? version : null };
  } catch {
    return null;
  }
}

/**
 * Menanyakan nomor versi daftar barang ke server (jawaban sangat kecil).
 * Nomor ini naik setiap kali harga, nama, barcode, atau satuan berubah.
 * null bila server tidak bisa dihubungi atau belum mengenal nomor versi.
 */
export async function checkCatalogVersion(backend: KasirBackend, fetchFn: Fetch = fetch): Promise<number | null> {
  return (await checkServer(backend, fetchFn))?.version ?? null;
}

/** Jawaban kecil yang ditanyakan tiap 10 detik. */
export interface ServerCheck {
  version: number | null;
  /** Tanda data percobaan sudah dihapus di server; null bila belum pernah. */
  reset: DataReset | null;
}

function isDataReset(value: unknown): value is DataReset {
  return (
    typeof value === 'object' && value !== null &&
    typeof (value as DataReset).id === 'string' && typeof (value as DataReset).at === 'string'
  );
}

/** Menanyakan nomor versi daftar barang dan tanda hapus data percobaan. null bila server tidak bisa dihubungi. */
export async function checkServer(backend: KasirBackend, fetchFn: Fetch = fetch): Promise<ServerCheck | null> {
  const settings = await backend.syncSettings();
  if (!settings.serverUrl) return null;
  try {
    const response = await call(fetchFn, `${settings.serverUrl}/api/catalog/versi`, { headers: authHeaders(settings) });
    if (!response.ok) return null;
    const { version, reset } = (await response.json()) as { version?: unknown; reset?: unknown };
    return { version: typeof version === 'number' ? version : null, reset: isDataReset(reset) ? reset : null };
  } catch {
    return null;
  }
}

/**
 * Menyalin akun kasir/admin terbaru dari server (dibuat di PC kasir lain).
 * Mengembalikan banyak akun yang berubah; 0 bila tidak bisa atau tidak ada.
 */
export async function pullUsers(backend: KasirBackend, fetchFn: Fetch = fetch): Promise<number> {
  const settings = await backend.syncSettings();
  if (!settings.serverUrl) return 0;
  try {
    const response = await call(fetchFn, `${settings.serverUrl}/api/kasir/pengguna`, { headers: authHeaders(settings) });
    if (!response.ok) return 0;
    const { users } = (await response.json()) as { users: RemoteUser[] };
    if (!Array.isArray(users) || users.length === 0) return 0;
    return await backend.mergeUsers(users);
  } catch {
    return 0;
  }
}

/**
 * Memasang PC baru: menukar kode 6 angka dari web pemilik dengan kunci
 * perangkat dan daftar akun, lalu menyimpannya. Mengembalikan pesan bila gagal.
 */
export async function pairWithCode(
  backend: KasirBackend,
  serverUrl: string,
  code: string,
  fetchFn: Fetch = fetch,
): Promise<string | null> {
  const url = serverUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(url)) return 'Alamat server harus diawali https://';
  if (!/^\d{6}$/.test(code)) return 'Kode harus 6 angka.';
  let response: Response;
  try {
    response = await call(fetchFn, `${url}/api/kasir/pasang`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
  } catch {
    return 'Server tidak bisa dihubungi. Periksa internet toko dan alamat server.';
  }
  if (response.status === 401) return 'Kode salah atau sudah tidak berlaku. Minta kode baru di web pemilik.';
  if (!response.ok) return httpError(response.status);
  const body = (await response.json()) as Omit<Pairing, 'serverUrl'>;
  try {
    await backend.applyPairing({ ...body, serverUrl: url });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return null;
}

/** Mencoba alamat dan kunci sebelum disimpan. Mengembalikan pesan untuk admin. */
export async function testConnection(settings: SyncSettings, fetchFn: Fetch = fetch): Promise<string | null> {
  const url = settings.serverUrl.trim().replace(/\/+$/, '');
  try {
    const response = await call(fetchFn, `${url}/api/catalog`, {
      headers: authHeaders({ serverUrl: url, deviceKey: settings.deviceKey.trim() }),
    });
    return response.ok ? null : httpError(response.status);
  } catch {
    return 'Server tidak bisa dihubungi. Periksa alamatnya dan internet toko.';
  }
}

const PUSH_EVERY_MS = 20_000;
/** Seberapa sering kasir menanyakan apakah harga/barang berubah. */
export const PRICE_CHECK_EVERY_MS = 10_000;
const CATALOG_EVERY_MS = 5 * 60_000;

/**
 * Kirim otomatis di latar belakang: tiap 20 detik dan segera setelah ada
 * transaksi baru. Tiap 10 detik kasir menanyakan nomor versi daftar barang;
 * bila harga berubah, daftar barang langsung diambil ulang. Daftar barang
 * (termasuk stok) dan akun kasir tetap diambil lengkap saat mulai dan tiap 5 menit.
 * Bila server memberi tanda data percobaan sudah dihapus, PC ini ikut menghapus
 * penjualan/shift/kas percobaannya lalu memanggil onDataReset (kembali ke layar masuk).
 */
export function useSync(
  backend: KasirBackend,
  onCatalog: (products: Product[]) => void,
  onUsersChanged: () => void = () => {},
  onDataReset: () => void = () => {},
) {
  const [state, setState] = useState<SyncState>({ kind: 'off', pending: 0 });
  const running = useRef(false);
  const again = useRef(false);
  const onCatalogRef = useRef(onCatalog);
  onCatalogRef.current = onCatalog;
  const onUsersRef = useRef(onUsersChanged);
  onUsersRef.current = onUsersChanged;
  const onResetRef = useRef(onDataReset);
  onResetRef.current = onDataReset;

  const push = useCallback(async () => {
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    try {
      do {
        again.current = false;
        setState(await pushOnce(backend));
      } while (again.current);
    } catch (error) {
      setState({ kind: 'error', pending: 0, message: String(error) });
    } finally {
      running.current = false;
    }
  }, [backend]);

  /** Versi daftar barang yang terakhir diambil; null = belum tahu, ambil lengkap. */
  const knownVersion = useRef<number | null>(null);
  const pulling = useRef(false);

  const pullProducts = useCallback(async () => {
    if (pulling.current) return;
    pulling.current = true;
    try {
      const pulled = await pullCatalog(backend);
      if (!pulled) return;
      knownVersion.current = pulled.version;
      onCatalogRef.current(pulled.products);
    } finally {
      pulling.current = false;
    }
  }, [backend]);

  const refreshCatalog = useCallback(async () => {
    await pullProducts();
    if ((await pullUsers(backend)) > 0) onUsersRef.current();
  }, [backend, pullProducts]);

  const checkPrices = useCallback(async () => {
    if (pulling.current) return;
    const check = await checkServer(backend);
    if (!check) return;
    if (check.reset) {
      try {
        if ((await backend.applyDataReset(check.reset)) > 0) onResetRef.current();
      } catch (error) {
        setState({ kind: 'error', pending: 0, message: `Gagal menghapus data percobaan: ${String(error)}` });
      }
    }
    if (check.version !== null && check.version !== knownVersion.current) await pullProducts();
  }, [backend, pullProducts]);

  useEffect(() => {
    void checkPrices();
    void push();
    void refreshCatalog();
    const pushTimer = window.setInterval(() => void push(), PUSH_EVERY_MS);
    const catalogTimer = window.setInterval(() => void refreshCatalog(), CATALOG_EVERY_MS);
    const priceTimer = window.setInterval(() => void checkPrices(), PRICE_CHECK_EVERY_MS);
    const online = () => {
      void push();
      void checkPrices();
    };
    window.addEventListener('online', online);
    return () => {
      window.clearInterval(pushTimer);
      window.clearInterval(catalogTimer);
      window.clearInterval(priceTimer);
      window.removeEventListener('online', online);
    };
  }, [push, refreshCatalog, checkPrices]);

  /** Dipanggil setelah pengaturan server diubah. */
  const restart = useCallback(() => {
    void push();
    void refreshCatalog();
  }, [push, refreshCatalog]);

  return { state, push, restart };
}
