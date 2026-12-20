import type { Product, ReceiptStore } from '@tm/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createBackend, type KasirBackend, type Shift, type StaffStatus } from './backend';
import { SalesScreen } from './sales/SalesScreen';
import { useSync } from './sync';
import { CloseShiftScreen } from './staff/CloseShiftScreen';
import { LoginScreen } from './staff/LoginScreen';
import { SetupAdminScreen } from './staff/SetupAdminScreen';

interface Loaded {
  catalog: Product[];
  store: ReceiptStore;
}

/**
 * Alur aplikasi kasir: (pertama kali) buat admin -> masuk dan buka shift ->
 * jualan -> tutup shift -> kembali ke layar masuk.
 */
export function App({ backend: injected }: { backend?: KasirBackend }) {
  const backend = useMemo(() => injected ?? createBackend(), [injected]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [status, setStatus] = useState<StaffStatus | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(() => {
    backend.staffStatus().then(setStatus, (err: unknown) => setError(String(err)));
  }, [backend]);

  const sync = useSync(
    backend,
    (catalog) => setLoaded((prev) => (prev ? { ...prev, catalog } : prev)),
    refreshStatus,
    () => {
      // Data percobaan dihapus di server: shift yang terbuka juga terhapus, kembali ke layar masuk.
      setClosing(false);
      setShift(null);
      refreshStatus();
    },
  );

  useEffect(() => {
    Promise.all([backend.loadCatalog(), backend.getStore(), backend.staffStatus()])
      .then(([catalog, store, staff]) => {
        setLoaded({ catalog, store });
        setStatus(staff);
      })
      .catch((err: unknown) => setError(String(err)));
  }, [backend]);

  if (error) {
    return (
      <div className="splash">
        <p>Data kasir gagal dibuka: {error}</p>
        <p className="hint">Tutup aplikasi lalu buka lagi. Bila masih gagal, hubungi admin.</p>
      </div>
    );
  }
  if (!loaded || !status) return <div className="splash">Membuka data barang...</div>;

  const banner =
    backend.kind === 'demo' ? (
      <div className="demo-banner">Mode demo: data contoh, struk tidak dicetak</div>
    ) : backend.usesSampleData() ? (
      <div className="demo-banner">Mode coba: barang contoh. Data toko asli masuk setelah tersambung ke server.</div>
    ) : null;

  let screen;
  if (!status.hasAdmin) {
    screen = (
      <SetupAdminScreen
        backend={backend}
        onDone={refreshStatus}
        onPaired={() => {
          refreshStatus();
          sync.restart();
        }}
      />
    );
  } else if (!shift) {
    screen = (
      <LoginScreen
        key={status.currentShift?.id ?? 'baru'}
        backend={backend}
        status={status}
        storeName={loaded.store.name}
        demoHint={backend.kind === 'demo' ? 'Mode demo: PIN Admin 1234, PIN Siti 1111.' : undefined}
        onReady={setShift}
        onStatusChange={refreshStatus}
        onServerChange={sync.restart}
        onStoreChange={(store) => setLoaded((prev) => (prev ? { ...prev, store } : prev))}
      />
    );
  } else {
    screen = (
      <>
        {/* Saat tutup shift keranjang sudah pasti kosong, jadi layar jualan dilepas
            agar tidak merebut fokus dari kolom hitung uang. */}
        {!closing && (
          <SalesScreen
            key={shift.id}
            backend={backend}
            catalog={loaded.catalog}
            store={loaded.store}
            cashier={{ id: shift.cashierId, name: shift.cashierName }}
            shiftId={shift.id}
            onCloseShift={() => setClosing(true)}
          sync={backend.kind === 'tauri' ? { state: sync.state, push: () => void sync.push() } : undefined}
          />
        )}
        {closing && (
          <CloseShiftScreen
            backend={backend}
            shift={shift}
            admins={status.users.filter((u) => u.role === 'ADMIN')}
            onCancel={() => setClosing(false)}
            onClosed={() => {
              setClosing(false);
              setShift(null);
              refreshStatus();
              void sync.push();
            }}
          />
        )}
      </>
    );
  }

  return (
    <div className="app-shell">
      {banner}
      {screen}
    </div>
  );
}
