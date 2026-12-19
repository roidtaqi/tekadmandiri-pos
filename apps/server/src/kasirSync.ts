import { z } from 'zod';
import type { Db } from './db';
import { currentReset } from './reset';
import { recordSale, saleSchema } from './sales';

const rupiah = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const time = z.iso.datetime({ offset: true });

const userSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(60),
  role: z.enum(['KASIR', 'ADMIN']),
  isActive: z.boolean(),
  createdAt: time,
  /** Hash Argon2 PIN (bukan PIN asli), supaya PC kasir lain bisa memakai akun yang sama. */
  pinHash: z.string().startsWith('$argon2').max(200).optional(),
});

const shiftSchema = z.object({
  id: z.uuid(),
  cashierId: z.uuid(),
  openedAt: time,
  openingCounted: rupiah,
  openingExpected: rupiah.nullable(),
  openingReason: z.string().max(500).nullable(),
  closedAt: time.nullable(),
  countedNotes: z.record(z.string(), z.number().int().nonnegative()).nullable(),
  countedCash: rupiah.nullable(),
  expectedCash: rupiah.nullable(),
  closingReason: z.string().max(500).nullable(),
  approvedBy: z.uuid().nullable(),
  leftInDrawer: rupiah.nullable(),
});

const movementSchema = z.object({
  id: z.uuid(),
  shiftId: z.uuid(),
  direction: z.enum(['IN', 'OUT']),
  amount: rupiah.positive(),
  reason: z.string().trim().min(1).max(500),
  createdAt: time,
});

export const kasirSyncBody = z.object({
  users: z.array(z.unknown()).max(200).default([]),
  shifts: z.array(z.unknown()).max(200).default([]),
  cashMovements: z.array(z.unknown()).max(1000).default([]),
  sales: z.array(z.unknown()).max(500).default([]),
});

export interface Rejected {
  kind: 'user' | 'shift' | 'cashMovement' | 'sale';
  id: string | null;
  error: string;
}

export interface KasirSyncResult {
  /** id yang sudah tersimpan di server (baru atau kiriman ulang). Kasir menandainya terkirim. */
  users: string[];
  shifts: { id: string; closed: boolean }[];
  cashMovements: string[];
  sales: string[];
  rejected: Rejected[];
}

function idOf(raw: unknown): string | null {
  return typeof raw === 'object' && raw && 'id' in raw && typeof raw.id === 'string' ? raw.id : null;
}

function issues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || 'data'}: ${i.message}`).join('; ');
}

/**
 * Menerima antrean dari PC kasir. Urutan penting: akun, shift, kas, lalu
 * transaksi. Setiap baris dinilai sendiri; satu baris rusak tidak menahan
 * yang lain. Semua idempoten, sehingga kiriman ulang aman.
 */
export async function receiveFromKasir(db: Db, body: z.infer<typeof kasirSyncBody>): Promise<KasirSyncResult> {
  const result: KasirSyncResult = { users: [], shifts: [], cashMovements: [], sales: [], rejected: [] };
  // Data percobaan dari sebelum dihapus (tmpos-hapus-percobaan) dianggap sudah
  // diterima tetapi tidak disimpan, supaya tidak masuk lagi ke laporan.
  const reset = await currentReset(db);
  const resetAt = reset ? Date.parse(reset.at) : null;
  const beforeReset = (at: string) => resetAt !== null && Date.parse(at) < resetAt;
  const skippedShifts = new Set<string>();

  for (const raw of body.users) {
    const parsed = userSchema.safeParse(raw);
    if (!parsed.success) {
      result.rejected.push({ kind: 'user', id: idOf(raw), error: issues(parsed.error) });
      continue;
    }
    const u = parsed.data;
    await db.query(
      `INSERT INTO users (id, name, role, is_active, created_at, pin_hash, synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, role = excluded.role,
         is_active = excluded.is_active AND users.deleted_at IS NULL, pin_hash = COALESCE(excluded.pin_hash, users.pin_hash), synced_at = now()`,
      [u.id, u.name, u.role, u.isActive, u.createdAt, u.pinHash ?? null],
    );
    result.users.push(u.id);
  }

  for (const raw of body.shifts) {
    const parsed = shiftSchema.safeParse(raw);
    if (!parsed.success) {
      result.rejected.push({ kind: 'shift', id: idOf(raw), error: issues(parsed.error) });
      continue;
    }
    const s = parsed.data;
    if (beforeReset(s.openedAt)) {
      skippedShifts.add(s.id);
      result.shifts.push({ id: s.id, closed: s.closedAt !== null });
      continue;
    }
    try {
      // Shift yang sudah tutup di server tidak boleh dibuka lagi oleh kiriman lama.
      await db.query(
        `INSERT INTO shifts (id, cashier_id, opened_at, opening_cash, opening_expected, opening_reason, closed_at,
           counted_notes, counted_cash, expected_cash, difference_reason, approved_by, left_in_drawer)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO UPDATE SET closed_at = excluded.closed_at, counted_notes = excluded.counted_notes,
           counted_cash = excluded.counted_cash, expected_cash = excluded.expected_cash,
           difference_reason = excluded.difference_reason, approved_by = excluded.approved_by,
           left_in_drawer = excluded.left_in_drawer, received_at = now()
         WHERE shifts.closed_at IS NULL`,
        [
          s.id,
          s.cashierId,
          s.openedAt,
          s.openingCounted,
          s.openingExpected,
          s.openingReason,
          s.closedAt,
          s.countedNotes ? JSON.stringify(s.countedNotes) : null,
          s.countedCash,
          s.expectedCash,
          s.closingReason,
          s.approvedBy,
          s.leftInDrawer,
        ],
      );
      result.shifts.push({ id: s.id, closed: s.closedAt !== null });
    } catch (error) {
      result.rejected.push({ kind: 'shift', id: s.id, error: String(error) });
    }
  }

  for (const raw of body.cashMovements) {
    const parsed = movementSchema.safeParse(raw);
    if (!parsed.success) {
      result.rejected.push({ kind: 'cashMovement', id: idOf(raw), error: issues(parsed.error) });
      continue;
    }
    const m = parsed.data;
    if (beforeReset(m.createdAt) || skippedShifts.has(m.shiftId)) {
      result.cashMovements.push(m.id);
      continue;
    }
    try {
      await db.query(
        `INSERT INTO cash_movements (id, shift_id, direction, amount, reason, created_at)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
        [m.id, m.shiftId, m.direction, m.amount, m.reason, m.createdAt],
      );
      result.cashMovements.push(m.id);
    } catch (error) {
      result.rejected.push({ kind: 'cashMovement', id: m.id, error: String(error) });
    }
  }

  for (const raw of body.sales) {
    const parsed = saleSchema.safeParse(raw);
    if (!parsed.success) {
      result.rejected.push({ kind: 'sale', id: idOf(raw), error: issues(parsed.error) });
      continue;
    }
    const sale = parsed.data;
    if (beforeReset(sale.createdAt) || (sale.shiftId && skippedShifts.has(sale.shiftId))) {
      result.sales.push(sale.id);
      continue;
    }
    try {
      await recordSale(db, parsed.data);
      result.sales.push(parsed.data.id);
    } catch (error) {
      result.rejected.push({ kind: 'sale', id: parsed.data.id, error: String(error) });
    }
  }

  return result;
}
