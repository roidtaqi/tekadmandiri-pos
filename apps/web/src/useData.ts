import { useCallback, useEffect, useRef, useState } from 'react';
import { SessionExpired } from './api';

/**
 * Mengambil data dan memperbaruinya tiap menit serta saat aplikasi dibuka
 * lagi dari latar belakang (HP). Data lama tetap tampil saat memperbarui.
 * `key` berubah = ambil ulang (misalnya periode atau tanggal diganti).
 */
export function useData<T>(key: string, load: () => Promise<T>, onExpired: () => void) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;
  const expiredRef = useRef(onExpired);
  expiredRef.current = onExpired;

  const run = useCallback(() => {
    setLoading(true);
    loadRef
      .current()
      .then((value) => {
        setData(value);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof SessionExpired) expiredRef.current();
        else setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    run();
    const timer = window.setInterval(run, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [run, key]);

  return { data, error, loading, reload: run };
}
