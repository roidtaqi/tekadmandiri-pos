import type { Product, ReceiptStore } from '@tm/core';
import { useEffect, useMemo, useState } from 'react';
import { createBackend, type Cashier, type KasirBackend } from './backend';
import { SalesScreen } from './sales/SalesScreen';

interface Loaded {
  catalog: Product[];
  store: ReceiptStore;
}

// Sementara: login kasir (pilih nama + PIN) dan buka shift menyusul di PR berikutnya.
const DEMO_CASHIER: Cashier = { id: 'kasir-demo', name: 'Kasir Demo' };

export function App({ backend: injected }: { backend?: KasirBackend }) {
  const backend = useMemo(() => injected ?? createBackend(), [injected]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([backend.loadCatalog(), backend.getStore()])
      .then(([catalog, store]) => setLoaded({ catalog, store }))
      .catch((err: unknown) => setError(String(err)));
  }, [backend]);

  if (error) {
    return (
      <div className="splash">
        <p>Data barang gagal dibuka: {error}</p>
        <p className="hint">Tutup aplikasi lalu buka lagi. Bila masih gagal, hubungi admin.</p>
      </div>
    );
  }
  if (!loaded) return <div className="splash">Membuka data barang...</div>;

  return (
    <div className="app-shell">
      {backend.kind === 'demo' && <div className="demo-banner">Mode demo: data contoh, struk tidak dicetak</div>}
      {backend.kind === 'tauri' && backend.usesSampleData() && (
        <div className="demo-banner">Mode coba: barang contoh. Data toko asli masuk setelah tersambung ke server.</div>
      )}
      <SalesScreen backend={backend} catalog={loaded.catalog} store={loaded.store} cashier={DEMO_CASHIER} />
    </div>
  );
}
