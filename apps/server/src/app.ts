import { timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { loadCatalog } from './catalog';
import type { Db } from './db';
import { kasirSyncBody, receiveFromKasir } from './kasirSync';
import { recordSale, saleSchema } from './sales';

const syncBody = z.object({ sales: z.array(z.unknown()).max(500) });

export interface AppOptions {
  /** Kunci rahasia PC kasir. Tanpa ini, semua /api ditolak. Default: env KASIR_DEVICE_KEY. */
  deviceKey?: string;
}

function sameKey(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildApp(db: Db, options: AppOptions = {}): FastifyInstance {
  const deviceKey = options.deviceKey ?? process.env.KASIR_DEVICE_KEY ?? '';
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test', bodyLimit: 10 * 1024 * 1024 });

  // Aplikasi kasir (Tauri) memanggil dari asal yang berbeda. Tidak ada cookie;
  // izin cukup lewat kunci perangkat di header, jadi semua asal boleh.
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (request.method === 'OPTIONS') return reply.code(204).send();
    if (!request.url.startsWith('/api/')) return;
    if (!deviceKey) return reply.code(503).send({ error: 'Server belum diatur: KASIR_DEVICE_KEY kosong.' });
    const given = (request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!sameKey(given, deviceKey)) return reply.code(401).send({ error: 'Kunci perangkat salah.' });
  });

  app.get('/health', async () => {
    await db.query('SELECT 1');
    return { ok: true };
  });

  app.get('/api/catalog', async () => ({ products: await loadCatalog(db), at: new Date().toISOString() }));

  /** Antrean lengkap dari PC kasir: akun, shift, kas keluar/masuk, transaksi. */
  app.post('/api/kasir/sync', async (request, reply) => {
    const body = kasirSyncBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Format kiriman tidak valid.' });
    const result = await receiveFromKasir(db, body.data);
    if (result.rejected.length > 0) request.log.warn({ rejected: result.rejected }, 'sebagian kiriman kasir ditolak');
    return result;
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

  return app;
}
