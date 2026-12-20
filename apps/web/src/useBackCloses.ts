import { useEffect, useRef } from 'react';
import { activeNav } from './nav';

/**
 * Selama `open` benar, tombol kembali HP menutup jendela isian ini
 * (memanggil `close`) dan tetap di menu yang sama.
 */
export function useBackCloses(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    return activeNav()?.overlay(() => closeRef.current());
  }, [open]);
}
