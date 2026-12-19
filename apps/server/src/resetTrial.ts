// Menghapus data percobaan sebelum toko mulai memakai aplikasi.
// Di VPS: tmpos-hapus-percobaan (membuat cadangan database dulu).
import { createInterface } from 'node:readline';
import { createPool } from './db';
import { migrate } from './migrate';
import { countTrialData, resetTrialData, type TrialCounts } from './reset';

function show(c: TrialCounts): string {
  return [
    `  Penjualan (struk)            : ${c.sales}`,
    `  Shift                        : ${c.shifts}`,
    `  Kas masuk/keluar             : ${c.cashMovements}`,
    `  Barang datang                : ${c.stockReceipts}`,
    `  Riwayat stok                 : ${c.stockMovements}`,
    `  Riwayat perubahan harga      : ${c.priceChanges}`,
    `  Catatan siapa mengubah apa   : ${c.auditLog}`,
    `  Barang yang stoknya jadi 0   : ${c.productsWithStock}`,
    `  Modal dikembalikan (sebelum barang datang percobaan): ${c.costsRestored}`,
  ].join('\n');
}

const db = createPool();
try {
  await migrate(db);
  console.log('Data percobaan yang akan DIHAPUS:');
  console.log(show(await countTrialData(db)));
  console.log('\nTetap disimpan: barang, harga, satuan, kategori, persen untung, pengaturan toko,');
  console.log('akun pemilik/admin/kasir, PC kasir yang tersambung, dan notifikasi HP.\n');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((resolve) => rl.question('Ketik HAPUS (huruf besar) untuk lanjut: ', resolve));
  rl.close();
  if (answer.trim() !== 'HAPUS') {
    console.log('Dibatalkan. Tidak ada yang dihapus.');
  } else {
    const { reset } = await resetTrialData(db);
    console.log(`\nSelesai. Data percobaan sudah dihapus (${new Date(reset.at).toLocaleString('id-ID')}).`);
    console.log('PC kasir yang menyala dan tersambung akan ikut membersihkan datanya dalam beberapa detik,');
    console.log('lalu kembali ke layar masuk. Kasir buka shift baru seperti biasa.');
  }
} catch (error) {
  console.error(`Gagal: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
