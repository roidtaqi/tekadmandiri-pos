/**
 * Web admin dan dashboard pemilik. Menu disusun berdasarkan pekerjaan
 * (PRD: Terima Barang, Ubah Harga), bukan berdasarkan tabel database.
 * Halaman-halaman diisi bertahap setelah layar kasir.
 */
const MENU = [
  'Ringkasan Hari Ini',
  'Persetujuan Harga',
  'Laporan Penjualan',
  'Laporan Laba',
  'Kinerja Kasir',
  'Stok',
  'Produk',
  'Impor Produk',
  'Terima Barang',
  'Stok Opname',
  'Pengguna',
  'Pengaturan Struk',
  'Log Audit',
];

export function App() {
  return (
    <div style={{ display: 'flex', minHeight: '100vh', fontFamily: 'system-ui, sans-serif', fontSize: 18 }}>
      <nav style={{ width: 240, background: '#111827', color: 'white', padding: 16 }}>
        <h1 style={{ fontSize: 20 }}>Tekad Mandiri</h1>
        <ul style={{ listStyle: 'none', padding: 0, lineHeight: 2 }}>
          {MENU.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </nav>
      <main style={{ padding: 24 }}>
        <h2>Ringkasan Hari Ini</h2>
        <p>Dashboard pemilik sedang dibangun. Halaman pertama yang menyusul: persetujuan harga dan ringkasan omzet.</p>
      </main>
    </div>
  );
}
