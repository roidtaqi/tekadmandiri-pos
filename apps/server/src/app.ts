import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AccountError,
  adminAccountBody,
  deleteAdmin,
  deleteKasir,
  listAdmins,
  listKasir,
  revokeAdminWebLogin,
  saveAdminWebLogin,
} from './accounts';
import { approvalMessage, decideApprovals, decideBody, listApprovals, listApprovalsQuery, pendingCount } from './approvals';
import { LoginGuard, login, logout, sessionUser, type WebUser } from './auth';
import { catalogVersion, loadCatalog } from './catalog';
import type { Db } from './db';
import { currentReset } from './reset';
import { kasirSyncBody, receiveFromKasir } from './kasirSync';
import { createPairingCode, kasirUsers, pairBody, pairWithCode } from './pairing';
import {
  draftSchema,
  getProduct,
  listCategories,
  type MadeRequest,
  ProductError,
  saveProduct,
  exportProducts, importBody, importProducts, listProducts, listQuery, priceBody, scanProduct, scanQuery, setPrice } from './products';
import { invoiceBody, pricingSetup, ruleBody, saveInvoice, saveRule, saveSettings, settingsBody } from './pricing';
import { isSubscribed, notify, subscribe, subscribeBody, unsubscribe, vapidKeys, webPushSender, type PushSender } from './push';
import { salesOfDay, summary, type Period } from './reports';
import { recordSale, saleSchema } from './sales';
import {
  countBody,
  countStock,
  minStockBody,
  receiveBody,
  receiveStock,
  recentCounts,
  recentReceipts,
  reorderList,
  setMinStock,
  StockError,
} from './stock';

const syncBody = z.object({ sales: z.array(z.unknown()).max(500) });

export interface AppOptions {
  /** Kunci rahasia PC kasir. Tanpa ini, semua /api ditolak. Default: env KASIR_DEVICE_KEY. */
  deviceKey?: string;
  /** Folder hasil build web pemilik. Default: apps/web/dist bila ada. */
  webDir?: string | null;
  /** Pengirim notifikasi HP. Default: web push sungguhan. */
  push?: PushSender;
}

declare module 'fastify' {
  interface FastifyRequest {
    webUser?: WebUser;
  }
}

const PAIR_URL = '/api/kasir/pasang';
const DEFAULT_WEB_DIR = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const loginBody = z.object({ email: z.string().max(200), password: z.string().max(200) });
const periodQuery = z.object({ period: z.enum(['hari', '7hari', 'bulan']).default('hari') });
const dayQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

function sameKey(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildApp(db: Db, options: AppOptions = {}): FastifyInstance {
  const deviceKey = options.deviceKey ?? process.env.KASIR_DEVICE_KEY ?? '';
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test', bodyLimit: 10 * 1024 * 1024 });
  const push = options.push ?? webPushSender;

  /** Hanya pemilik. Mengirim 403 dan mengembalikan false untuk admin. */
  const ownerOnly = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (request.webUser?.role === 'PEMILIK') return true;
    void reply.code(403).send({ error: 'Hanya pemilik yang bisa melakukan ini.' });
    return false;
  };

  /** Setelah admin mengajukan harga: kabari HP pemilik. Tidak ditunggu, gagal pun tidak apa-apa. */
  const tellOwner = (request: FastifyRequest, made: MadeRequest[]) => {
    if (made.length === 0) return;
    void pendingCount(db)
      .then((total) => {
        const message = approvalMessage(made, request.webUser!.name, total);
        return message ? notify(db, push, message) : 0;
      })
      .catch((error: unknown) => request.log.warn({ error }, 'notifikasi persetujuan harga gagal'));
  };

  // Aplikasi kasir (Tauri) memanggil dari asal yang berbeda. Tidak ada cookie;
  // izin cukup lewat kunci perangkat di header, jadi semua asal boleh.
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    if (request.method === 'OPTIONS') return reply.code(204).send();
    if (request.url.startsWith('/web-api/') && !request.url.startsWith('/web-api/masuk')) {
      const token = (request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const user = await sessionUser(db, token);
      if (!user) return reply.code(401).send({ error: 'Silakan masuk lagi.' });
      request.webUser = user;
      return;
    }
    if (!request.url.startsWith('/api/')) return;
    // Memasang PC baru memakai kode sambung, bukan kunci perangkat.
    if (request.url === PAIR_URL) return;
    if (!deviceKey) return reply.code(503).send({ error: 'Server belum diatur: KASIR_DEVICE_KEY kosong.' });
    const given = (request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!sameKey(given, deviceKey)) return reply.code(401).send({ error: 'Kunci perangkat salah.' });
  });

  app.get('/health', async () => {
    await db.query('SELECT 1');
    return { ok: true };
  });

  app.get('/api/catalog', async () => {
    // Versi dibaca dulu: bila harga berubah di tengah, kasir melihat versi baru dan mengambil lagi.
    const version = await catalogVersion(db);
    return { products: await loadCatalog(db), version, at: new Date().toISOString() };
  });

  /** Ditanya PC kasir tiap beberapa detik; daftar lengkap hanya diambil bila nomornya berubah. */
  /** reset: tanda data percobaan dihapus; PC kasir ikut menghapus salinannya (lihat reset.ts). */
  app.get('/api/catalog/versi', async () => ({ version: await catalogVersion(db), reset: await currentReset(db) }));

  /** Antrean lengkap dari PC kasir: akun, shift, kas keluar/masuk, transaksi. */
  app.post('/api/kasir/sync', async (request, reply) => {
    const body = kasirSyncBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Format kiriman tidak valid.' });
    const result = await receiveFromKasir(db, body.data);
    if (result.rejected.length > 0) request.log.warn({ rejected: result.rejected }, 'sebagian kiriman kasir ditolak');
    return result;
  });

  /** Daftar akun kasir/admin (dengan hash PIN) supaya semua PC kasir punya akun yang sama. */
  app.get('/api/kasir/pengguna', async () => ({ users: await kasirUsers(db) }));

  /** PC kasir baru menukar kode 6 angka dari web pemilik dengan kunci perangkat. */
  app.post(PAIR_URL, async (request, reply) => {
    if (!deviceKey) return reply.code(503).send({ error: 'Server belum diatur: KASIR_DEVICE_KEY kosong.' });
    const body = pairBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Kode harus 6 angka.' });
    const paired = await pairWithCode(db, body.data.code, deviceKey);
    if (!paired) {
      return reply.code(401).send({ error: 'Kode salah atau sudah tidak berlaku. Minta kode baru di web pemilik.' });
    }
    return paired;
  });

  /** Sinkronisasi antrean transaksi saja (versi awal). Setiap transaksi dinilai sendiri. */
  app.post('/api/sales/sync', async (request, reply) => {
    const body = syncBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Format kiriman tidak valid.' });

    const results: { id: string | null; status: 'created' | 'duplicate' | 'rejected'; error?: string }[] = [];
    for (const raw of body.data.sales) {
      const parsed = saleSchema.safeParse(raw);
      const id = typeof raw === 'object' && raw && 'id' in raw && typeof raw.id === 'string' ? raw.id : null;
      if (!parsed.success) {
        results.push({ id, status: 'rejected', error: parsed.error.issues.map((i) => i.message).join('; ') });
        continue;
      }
      results.push({ id, status: await recordSale(db, parsed.data) });
    }
    return { results };
  });

  // ---- Web pemilik ----
  const guard = new LoginGuard();

  app.post('/web-api/masuk', async (request, reply) => {
    const body = loginBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Isi email dan password.' });
    const result = await login(db, guard, body.data.email, body.data.password);
    if (result === 'locked') return reply.code(429).send({ error: 'Terlalu banyak salah. Coba lagi 5 menit lagi.' });
    if (result === 'wrong') return reply.code(401).send({ error: 'Email atau password salah.' });
    return result;
  });

  app.post('/web-api/keluar', async (request) => {
    await logout(db, (request.headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
    return { ok: true };
  });

  app.get('/web-api/saya', async (request) => request.webUser);

  /** Kode 6 angka untuk memasang PC kasir baru. Berlaku 10 menit. */
  app.post('/web-api/pc-kasir/kode', async (request) => createPairingCode(db, request.webUser!.id));

  app.get('/web-api/ringkasan', async (request, reply) => {
    const query = periodQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Periode tidak dikenal.' });
    return summary(db, query.data.period as Period);
  });

  app.get('/web-api/penjualan', async (request, reply) => {
    const query = dayQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Tanggal tidak valid.' });
    return { sales: await salesOfDay(db, query.data.date) };
  });

  app.get('/web-api/barang', async (request, reply) => {
    const query = listQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Pencarian tidak valid.' });
    return listProducts(db, query.data);
  });

  // Ubah Harga Cepat: satu barang dari hasil scan. Tidak ketemu bukan kesalahan, jadi tetap 200.
  app.get('/web-api/barang/scan', async (request, reply) => {
    const query = scanQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Kode tidak valid.' });
    return { product: await scanProduct(db, query.data.kode) };
  });

  app.get('/web-api/barang/ekspor', async () => ({ products: await exportProducts(db) }));

  app.post('/web-api/barang/impor', async (request, reply) => {
    const body = importBody.safeParse(request.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      const row = typeof issue?.path[1] === 'number' ? ` (barang ke-${issue.path[1] + 1})` : '';
      return reply.code(400).send({ error: `Data barang tidak valid${row}.` });
    }
    const made: MadeRequest[] = [];
    const outcome = await importProducts(db, body.data, request.webUser!, made);
    tellOwner(request, made);
    return outcome;
  });

  app.get('/web-api/kategori', async () => ({ categories: await listCategories(db) }));

  app.get('/web-api/barang/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const product = z.uuid().safeParse(id).success ? await getProduct(db, id) : null;
    if (!product) return reply.code(404).send({ error: 'Barang tidak ditemukan.' });
    return product;
  });

  const saveFromWeb = async (request: FastifyRequest, reply: FastifyReply, id?: string) => {
    const body = draftSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Isian barang tidak valid.' });
    try {
      const made: MadeRequest[] = [];
      const saved = await saveProduct(db, body.data, request.webUser!, id, made);
      tellOwner(request, made);
      return saved;
    } catch (error) {
      if (error instanceof ProductError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  };

  app.post('/web-api/barang', (request, reply) => saveFromWeb(request, reply));

  app.put('/web-api/barang/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!z.uuid().safeParse(id).success) return reply.code(404).send({ error: 'Barang tidak ditemukan.' });
    return saveFromWeb(request, reply, id);
  });

  app.post('/web-api/barang/:id/harga', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = priceBody.safeParse(request.body);
    if (!z.uuid().safeParse(id).success || !body.success) {
      return reply.code(400).send({ error: 'Harga jual harus angka rupiah lebih dari 0.' });
    }
    const made: MadeRequest[] = [];
    const product = await setPrice(db, id, body.data, request.webUser!, made);
    if (!product) return reply.code(404).send({ error: 'Barang tidak ditemukan.' });
    tellOwner(request, made);
    return product;
  });

  // ---- Persetujuan harga (pemilik memutuskan; admin hanya melihat) ----

  app.get('/web-api/persetujuan', async (request, reply) => {
    const query = listApprovalsQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Pilihan tidak dikenal.' });
    return listApprovals(db, query.data.status);
  });

  app.get('/web-api/persetujuan/jumlah', async () => ({ pending: await pendingCount(db) }));

  for (const [path, approve] of [
    ['setujui', true],
    ['tolak', false],
  ] as const) {
    app.post(`/web-api/persetujuan/${path}`, async (request, reply) => {
      if (!ownerOnly(request, reply)) return reply;
      const body = decideBody.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: 'Pilih ajuan yang mau diputuskan.' });
      const decided = await decideApprovals(db, request.webUser!.id, approve, body.data.ids);
      return { decided, pending: await pendingCount(db) };
    });
  }

  // ---- Notifikasi HP (web push) ----

  app.get('/web-api/notifikasi/kunci', async () => ({ publicKey: (await vapidKeys(db)).publicKey }));

  app.post('/web-api/notifikasi/status', async (request, reply) => {
    const body = z.object({ endpoint: z.string().max(1000) }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Data notifikasi tidak valid.' });
    return { subscribed: await isSubscribed(db, request.webUser!.id, body.data.endpoint) };
  });

  app.post('/web-api/notifikasi/nyalakan', async (request, reply) => {
    const body = subscribeBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Data notifikasi dari HP tidak valid.' });
    await subscribe(db, request.webUser!.id, body.data);
    return { ok: true };
  });

  app.post('/web-api/notifikasi/matikan', async (request, reply) => {
    const body = z.object({ endpoint: z.string().max(1000) }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Data notifikasi tidak valid.' });
    await unsubscribe(db, request.webUser!.id, body.data.endpoint);
    return { ok: true };
  });

  /** Kirim notifikasi percobaan ke HP sendiri, untuk memastikan notifikasi sampai. */
  app.post('/web-api/notifikasi/tes', async (request) => {
    const sent = await notify(
      db,
      push,
      { title: 'Notifikasi menyala', body: 'Anda akan dikabari bila ada harga yang menunggu persetujuan.', url: '/#persetujuan' },
      { userId: request.webUser!.id },
    );
    return { sent };
  });

  // ---- Akun admin untuk web (hanya pemilik) ----

  app.get('/web-api/akun-admin', async (request, reply) => {
    if (!ownerOnly(request, reply)) return reply;
    return { admins: await listAdmins(db) };
  });

  app.post('/web-api/akun-admin', async (request, reply) => {
    if (!ownerOnly(request, reply)) return reply;
    const body = adminAccountBody.safeParse(request.body);
    if (!body.success) {
      const field = body.error.issues[0]?.path[0];
      const message =
        field === 'password' ? 'Password minimal 8 huruf.' : field === 'email' ? 'Email tidak valid.' : 'Isian akun admin tidak valid.';
      return reply.code(400).send({ error: message });
    }
    try {
      return await saveAdminWebLogin(db, body.data, request.webUser!.id);
    } catch (error) {
      if (error instanceof AccountError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  });

  app.post('/web-api/akun-admin/:id/cabut', async (request, reply) => {
    if (!ownerOnly(request, reply)) return reply;
    const { id } = request.params as { id: string };
    if (!z.uuid().safeParse(id).success || !(await revokeAdminWebLogin(db, id, request.webUser!.id))) {
      return reply.code(404).send({ error: 'Admin tidak ditemukan.' });
    }
    return { ok: true };
  });

  app.post('/web-api/akun-admin/:id/hapus', async (request, reply) => {
    if (!ownerOnly(request, reply)) return reply;
    const { id } = request.params as { id: string };
    const result = z.uuid().safeParse(id).success ? await deleteAdmin(db, id, request.webUser!.id) : 'not-found';
    if (result === 'not-found') return reply.code(404).send({ error: 'Admin tidak ditemukan.' });
    if (result === 'last-kasir-admin') {
      return reply.code(409).send({
        error: 'Ini satu-satunya admin di aplikasi kasir. Tambahkan admin lain di aplikasi kasir dulu, baru hapus yang ini.',
      });
    }
    return { ok: true };
  });

  // ---- Karyawan kasir (hanya pemilik) ----

  app.get('/web-api/karyawan-kasir', async (request, reply) => {
    if (!ownerOnly(request, reply)) return reply;
    return { kasir: await listKasir(db) };
  });

  app.post('/web-api/karyawan-kasir/:id/hapus', async (request, reply) => {
    if (!ownerOnly(request, reply)) return reply;
    const { id } = request.params as { id: string };
    const result = z.uuid().safeParse(id).success ? await deleteKasir(db, id, request.webUser!.id) : 'not-found';
    if (result === 'not-found') return reply.code(404).send({ error: 'Kasir tidak ditemukan.' });
    if (result === 'shift-open') {
      return reply.code(409).send({ error: 'Kasir ini masih memegang shift. Tutup shift-nya dulu di PC kasir, baru hapus.' });
    }
    return { ok: true };
  });

  // ---- Stok: barang datang, hitung stok, perlu dibeli ----

  const stockError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof StockError) return reply.code(error.status).send({ error: error.message });
    throw error;
  };

  app.post('/web-api/stok/masuk', async (request, reply) => {
    const body = receiveBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Isian barang datang tidak valid. Jumlah harus angka 1 atau lebih.' });
    try {
      return await receiveStock(db, body.data, request.webUser!.id);
    } catch (error) {
      return stockError(reply, error);
    }
  });

  app.get('/web-api/stok/masuk', async () => ({ receipts: await recentReceipts(db) }));

  app.post('/web-api/stok/hitung', async (request, reply) => {
    const body = countBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Hasil hitung harus angka 0 atau lebih.' });
    try {
      return { results: await countStock(db, body.data, request.webUser!.id) };
    } catch (error) {
      return stockError(reply, error);
    }
  });

  app.get('/web-api/stok/hitung', async () => ({ counts: await recentCounts(db) }));

  app.get('/web-api/stok/beli', async () => ({ items: await reorderList(db) }));

  app.post('/web-api/barang/:id/batas-stok', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = minStockBody.safeParse(request.body);
    if (!z.uuid().safeParse(id).success || !body.success) {
      return reply.code(400).send({ error: 'Batas minimum harus angka 0 atau lebih.' });
    }
    if (!(await setMinStock(db, id, body.data.minStock, request.webUser!.id))) {
      return reply.code(404).send({ error: 'Barang tidak ditemukan.' });
    }
    return { ok: true };
  });

  // ---- Kalkulator harga jual (admin dan pemilik) ----

  app.get('/web-api/harga/kalkulator', async () => pricingSetup(db));

  app.post('/web-api/harga/untung', async (request, reply) => {
    const body = ruleBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Persen untung harus lebih dari 0 dan kurang dari 100.' });
    try {
      await saveRule(db, body.data, request.webUser!.id);
      return pricingSetup(db);
    } catch (error) {
      return stockError(reply, error);
    }
  });

  app.post('/web-api/harga/pengaturan', async (request, reply) => {
    const body = settingsBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Pembulatan harus 100, 500, atau 1.000, dan PPN di bawah 100%.' });
    await saveSettings(db, body.data);
    return pricingSetup(db);
  });

  app.post('/web-api/harga/faktur', async (request, reply) => {
    const body = invoiceBody.safeParse(request.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      const row = issue?.path[0] === 'items' && typeof issue.path[1] === 'number' ? ` (barang ke-${issue.path[1] + 1})` : '';
      return reply.code(400).send({ error: `Isian faktur tidak valid${row}. Harga dan jumlah harus angka lebih dari 0.` });
    }
    try {
      const made: MadeRequest[] = [];
      const outcome = await saveInvoice(db, body.data, request.webUser!, made);
      tellOwner(request, made);
      return outcome;
    } catch (error) {
      return stockError(reply, error);
    }
  });

  // Tampilan web pemilik (hasil build apps/web) dilayani dari server yang sama.
  const webDir = options.webDir === undefined ? DEFAULT_WEB_DIR : options.webDir;
  if (webDir && existsSync(webDir)) {
    app.register(fastifyStatic, { root: webDir, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/') && !request.url.startsWith('/web-api/')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Tidak ditemukan.' });
    });
  }

  return app;
}
