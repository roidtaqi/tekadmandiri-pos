import { useEffect, useRef, useState } from 'react';

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * Angka naik pelan dari nilai sebelumnya ke nilai baru (sekitar setengah detik).
 * Hanya dipakai untuk angka besar di Ringkasan. Bila HP diatur "Kurangi Gerakan",
 * angka langsung tampil tanpa animasi.
 */
export function useCountUp(target: number, duration = 600): number {
  const [shown, setShown] = useState(() => (reduceMotion() ? target : 0));
  const fromRef = useRef(shown);
  fromRef.current = shown;

  useEffect(() => {
    const from = fromRef.current;
    if (from === target || reduceMotion()) {
      setShown(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(from + (target - from) * eased));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);

  return shown;
}
