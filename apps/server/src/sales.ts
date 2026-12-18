import { z } from 'zod';
import { withTransaction, type Db } from './db';

const rupiah = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const saleSchema = z
  .object({
    id: z.uuid(),
    receiptNumber: z.string().min(1).max(40),
    createdAt: z.iso.datetime({ offset: true }),
    shiftId: z.uuid().optional(),
    cashierId: z.string().min(1),
    cashierName: z.string().min(1),
    items: z
      .array(
        z.object({
          productId: z.string().min(1),
          productName: z.string().min(1),
          unitName: z.string().min(1),
          unitContents: z.number().int().positive(),
          qty: z.number().int().positive(),
          baseQty: z.number().int().positive(),
          unitPrice: rupiah,
          subtotal: rupiah,
          isWholesale: z.boolean(),
        }),
      )
      .min(1),
    total: rupiah,
    payments: z.array(z.object({ method: z.enum(['CASH', 'QRIS', 'TRANSFER']), amount: rupiah.positive() })),
    cashReceived: rupiah,
    change: rupiah,
  })
  .superRefine((sale, ctx) => {
    const itemsTotal = sale.items.reduce((sum, item) => sum + item.subtotal, 0);
    if (itemsTotal !== sale.total) ctx.addIssue({ code: 'custom', message: 'Total tidak sama dengan jumlah subtotal.' });
    const paid = sale.payments.reduce((sum, p) => sum + p.amount, 0);
    if (paid !== sale.total) ctx.addIssue({ code: 'custom', message: 'Pembayaran tidak sama dengan total.' });
    for (const item of sale.items) {
      if (item.qty * item.unitPrice !== item.subtotal) {
        ctx.addIssue({ code: 'custom', message: `Subtotal ${item.productName} tidak cocok.` });
      }
      if (item.qty * item.unitContents !== item.baseQty) {
        ctx.addIssue({ code: 'custom', message: `Jumlah satuan terkecil ${item.productName} tidak cocok.` });
      }
    }
  });

export type SaleInput = z.infer<typeof saleSchema>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Menerima transaksi dari kasir. Idempoten: id yang sudah ada dilewati,
 * sehingga kasir boleh mengirim ulang antrean offline kapan saja.
 * Stok berkurang dan modal saat terjual dicatat untuk laporan laba.
 */
export async function recordSale(db: Db, sale: SaleInput): Promise<'created' | 'duplicate'> {
  return withTransaction(db, async (client) => {
    const inserted = await client.query(
      `INSERT INTO sales (id, receipt_number, shift_id, cashier_id, cashier_name, created_at, total, cash_received, change)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO NOTHING`,
      [
        sale.id,
        sale.receiptNumber,
        sale.shiftId ?? null,
        UUID.test(sale.cashierId) ? sale.cashierId : null,
        sale.cashierName,
        sale.createdAt,
        sale.total,
        sale.cashReceived,
        sale.change,
      ],
    );
    if (inserted.rowCount === 0) return 'duplicate';

    for (const item of sale.items) {
      const productId = UUID.test(item.productId) ? item.productId : null;
      const product = productId
        ? await client.query<{ avg_cost: number; applied: number }>(
            // Penjualan yang terjadi sebelum stok terakhir dihitung (terkirim terlambat) sudah
            // tidak ada di rak saat dihitung, jadi tidak mengurangi stok lagi.
            `UPDATE products SET
               stock = stock - CASE WHEN counted_at > $3 THEN 0 ELSE $2 END, updated_at = now()
             WHERE id = $1
             RETURNING avg_cost, CASE WHEN counted_at > $3 THEN 0 ELSE $2 END AS applied`,
            [productId, item.baseQty, sale.createdAt],
          )
        : null;
      const found = product?.rows[0];
      await client.query(
        `INSERT INTO sale_items (sale_id, product_id, product_name, unit_name, unit_contents, qty, base_qty,
           unit_price, subtotal, is_wholesale, cost)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          sale.id,
          found ? productId : null,
          item.productName,
          item.unitName,
          item.unitContents,
          item.qty,
          item.baseQty,
          item.unitPrice,
          item.subtotal,
          item.isWholesale,
          found ? found.avg_cost * item.baseQty : 0,
        ],
      );
      if (found && Number(found.applied) > 0) {
        await client.query(
          `INSERT INTO stock_movements (product_id, qty_change, reason, ref_id) VALUES ($1, $2, 'SALE', $3)`,
          [productId, -Number(found.applied), sale.receiptNumber],
        );
      }
    }

    for (const payment of sale.payments) {
      await client.query(`INSERT INTO sale_payments (sale_id, method, amount) VALUES ($1, $2, $3)`, [
        sale.id,
        payment.method,
        payment.amount,
      ]);
    }
    return 'created';
  });
}
