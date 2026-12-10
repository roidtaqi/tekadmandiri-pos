import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { loadCatalog } from './catalog';
import type { Db } from './db';
import { recordSale, saleSchema } from './sales';

const syncBody = z.object({ sales: z.array(z.unknown()).max(500) });

export function buildApp(db: Db): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });

  app.get('/health', async () => {
    await db.query('SELECT 1');
    return { ok: true };
  });

  // TODO(tahap 1, PR berikutnya): login PIN kasir + token perangkat kasir.
  app.get('/api/catalog', async () => ({ products: await loadCatalog(db), at: new Date().toISOString() }));

  /** Sinkronisasi antrean transaksi dari PC kasir. Setiap transaksi dinilai sendiri. */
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
