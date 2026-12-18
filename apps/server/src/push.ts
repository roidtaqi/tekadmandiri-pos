import { generateVAPIDKeys, sendNotification } from 'web-push';
import { z } from 'zod';
import type { Db } from './db';

/** Isi notifikasi HP. `url` dibuka saat notifikasi diketuk. */
export interface PushMessage {
  title: string;
  body: string;
  url: string;
  /** Notifikasi dengan tag sama saling menggantikan, supaya HP tidak penuh. */
  tag?: string;
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Pengirim notifikasi. Di tes diganti tiruan; di server memakai web push sungguhan. */
export type PushSender = (target: PushTarget, message: PushMessage, keys: VapidKeys) => Promise<'ok' | 'gone'>;

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export const subscribeBody = z.object({
  endpoint: z.url().startsWith('https://').max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  /** location.origin web pemilik, misalnya https://202-155-14-129.sslip.io */
  origin: z.url().startsWith('https://').max(200).optional(),
});

export const webPushSender: PushSender = async (target, message, keys) => {
  try {
    await sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(message),
      {
        vapidDetails: keys,
        // Pesan disimpan layanan push sampai 1 hari bila HP sedang mati.
        TTL: 24 * 60 * 60,
        urgency: 'high',
        ...(message.tag ? { topic: message.tag } : {}),
      },
    );
    return 'ok';
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    // 404/410 = HP sudah mematikan notifikasi atau aplikasi dihapus.
    if (status === 404 || status === 410) return 'gone';
    throw error;
  }
};

/** Kunci VAPID server; dibuat sekali lalu disimpan di database. */
export async function vapidKeys(db: Db): Promise<VapidKeys> {
  const { rows } = await db.query<{ public_key: string; private_key: string; subject: string }>(
    `SELECT public_key, private_key, subject FROM push_settings`,
  );
  if (rows[0]) return { publicKey: rows[0].public_key, privateKey: rows[0].private_key, subject: rows[0].subject };
  const fresh = generateVAPIDKeys();
  const subject = process.env.PUSH_SUBJECT ?? 'mailto:pos@tekadmandiri.invalid';
  await db.query(
    `INSERT INTO push_settings (public_key, private_key, subject) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
    [fresh.publicKey, fresh.privateKey, subject],
  );
  return vapidKeys(db);
}

export async function subscribe(db: Db, userId: string, body: z.infer<typeof subscribeBody>): Promise<void> {
  await db.query(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    [body.endpoint, userId, body.keys.p256dh, body.keys.auth],
  );
  // Apple menolak pengirim tanpa alamat yang jelas; pakai alamat web pemilik yang sebenarnya.
  if (body.origin && !process.env.PUSH_SUBJECT) {
    await vapidKeys(db);
    await db.query(`UPDATE push_settings SET subject = $1`, [body.origin]);
  }
}

export async function unsubscribe(db: Db, userId: string, endpoint: string): Promise<void> {
  await db.query(`DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2`, [endpoint, userId]);
}

export async function isSubscribed(db: Db, userId: string, endpoint: string): Promise<boolean> {
  const { rowCount } = await db.query(`SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2`, [
    endpoint,
    userId,
  ]);
  return (rowCount ?? 0) > 0;
}

/**
 * Mengirim notifikasi ke HP pengguna yang dipilih (default: semua pemilik).
 * Gagal kirim tidak pernah menggagalkan pekerjaan utama; hanya dicatat.
 */
export async function notify(
  db: Db,
  send: PushSender,
  message: PushMessage,
  who: { userId?: string; role?: 'PEMILIK' } = { role: 'PEMILIK' },
): Promise<number> {
  const { rows } = await db.query<PushTarget>(
    `SELECT s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN users u ON u.id = s.user_id
     WHERE u.is_active AND ($1::uuid IS NULL OR u.id = $1) AND ($2::text IS NULL OR u.role = $2)`,
    [who.userId ?? null, who.role ?? null],
  );
  if (rows.length === 0) return 0;
  const keys = await vapidKeys(db);
  let sent = 0;
  await Promise.all(
    rows.map(async (target) => {
      try {
        const result = await send(target, message, keys);
        if (result === 'gone') await db.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [target.endpoint]);
        else sent += 1;
      } catch (error) {
        console.warn('Notifikasi HP gagal dikirim:', error instanceof Error ? error.message : error);
      }
    }),
  );
  return sent;
}
