import { barcodeCandidates } from '@tm/core';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, SessionExpired } from './api';
import { loadBarcodeReader } from './barcodeReader';
import type { ScannedProduct } from './pages/QuickPrice';
import { useBackCloses } from './useBackCloses';

// Zoom dan senter belum ada di tipe bawaan TypeScript.
type CameraCapabilities = MediaTrackCapabilities & { zoom?: { min: number; max: number }; torch?: boolean };
type CameraSetting = MediaTrackConstraintSet & { zoom?: number; torch?: boolean };

const setCamera = (track: MediaStreamTrack, setting: CameraSetting) => track.applyConstraints({ advanced: [setting] });

/** Lebar gambar yang diperiksa; lebih besar dari ini hanya memperlambat HP. */
const MAX_WIDTH = 1280;
/** Barcode tak terdaftar yang masih di depan kamera tidak dicari ulang terus-menerus. */
const REPEAT_AFTER_MS = 3000;

function cameraError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError')
    return 'Kamera belum diizinkan. Izinkan kamera untuk halaman ini di pengaturan HP atau browser, lalu coba lagi.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Kamera tidak ditemukan di perangkat ini.';
  if (name === 'NotReadableError') return 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu, lalu coba lagi.';
  return 'Kamera tidak bisa dibuka. Periksa internet, lalu coba lagi.';
}

async function findProduct(code: string): Promise<ScannedProduct | null> {
  for (const candidate of barcodeCandidates(code)) {
    const { product } = await api<{ product: ScannedProduct | null }>(`barang/scan?kode=${encodeURIComponent(candidate)}`);
    if (product) return product;
  }
  return null;
}

/** Bagian tengah gambar kamera yang terlihat di layar (setinggi bingkai, dengan sedikit kelonggaran). */
function grabFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): ImageData | null {
  const { videoWidth, videoHeight, clientWidth, clientHeight } = video;
  if (!videoWidth || !clientWidth || !clientHeight) return null;
  // Video memenuhi layar (object-fit: cover), jadi sebagian tepinya terpotong.
  const scale = Math.max(clientWidth / videoWidth, clientHeight / videoHeight);
  const width = clientWidth / scale;
  const height = (clientHeight / scale) * 0.5;
  const shrink = Math.min(1, MAX_WIDTH / width);
  canvas.width = Math.round(width * shrink);
  canvas.height = Math.round(height * shrink);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(video, (videoWidth - width) / 2, (videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** Tombol "Scan" yang membuka kamera HP. `onFound` dipanggil dengan barang yang barcodenya terbaca. */
export function CameraScanButton({
  onFound,
  onExpired,
}: {
  onFound: (product: ScannedProduct) => void;
  onExpired: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-green scan-button" aria-label="Scan barcode dengan kamera" onClick={() => setOpen(true)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M8 8v8M12 8v8M16 8v8" />
        </svg>
        Scan
      </button>
      {open && (
        <CameraScreen
          onClose={() => setOpen(false)}
          onExpired={onExpired}
          onFound={(product) => {
            setOpen(false);
            onFound(product);
          }}
        />
      )}
    </>
  );
}

function CameraScreen({
  onFound,
  onClose,
  onExpired,
}: {
  onFound: (product: ScannedProduct) => void;
  onClose: () => void;
  onExpired: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [hasTorch, setHasTorch] = useState(false);
  const [torch, setTorch] = useState(false);
  // Pemanggil boleh memberi fungsi baru tiap tampil tanpa menyalakan ulang kamera.
  const handlers = useRef({ onFound, onClose, onExpired });
  handlers.current = { onFound, onClose, onExpired };
  useBackCloses(true, onClose);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const canvas = document.createElement('canvas');
    let previous: string | null = null;
    let missed = { code: '', at: 0 };

    const scan = async (read: Awaited<ReturnType<typeof loadBarcodeReader>>) => {
      const image = video.current && grabFrame(video.current, canvas);
      const code = image ? await read(image) : null;
      if (stopped) return;
      // Dua gambar berturut-turut harus terbaca sama, supaya salah baca tidak lolos.
      const sure = code !== null && code === previous;
      previous = code;
      if (sure && !(code === missed.code && Date.now() - missed.at < REPEAT_AFTER_MS)) {
        try {
          const product = await findProduct(code);
          if (stopped) return;
          if (product) {
            navigator.vibrate?.(80);
            handlers.current.onFound(product);
            return;
          }
          setNotice(`Barcode ${code} belum ada di daftar barang.`);
        } catch (err) {
          if (stopped) return;
          if (err instanceof SessionExpired) {
            handlers.current.onExpired();
            return;
          }
          setNotice('Barang tidak bisa dicari. Periksa internet, lalu arahkan lagi.');
        }
        missed = { code, at: Date.now() };
      }
      timer = window.setTimeout(() => run(read), 80);
    };
    const run = (read: Awaited<ReturnType<typeof loadBarcodeReader>>) => {
      scan(read).catch((err: unknown) => {
        if (!stopped) setFailed(cameraError(err));
      });
    };

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setFailed('Browser ini tidak bisa membuka kamera. Buka web ini lewat alamat https di Safari atau Chrome.');
        return;
      }
      const reader = loadBarcodeReader();
      // Bila kamera ditolak lebih dulu, kegagalan unduh pembaca tidak perlu dilaporkan lagi.
      reader.catch(() => undefined);
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      const camera = stream.getVideoTracks()[0]!;
      if (stopped) {
        camera.stop();
        return;
      }
      track.current = camera;
      const able = (camera.getCapabilities?.() ?? {}) as CameraCapabilities;
      setHasTorch(able.torch === true);
      // Diperbesar 2x: iPhone baru tidak bisa fokus dari dekat, jadi HP dipegang agak jauh.
      if (able.zoom && able.zoom.max >= 2) await setCamera(camera, { zoom: 2 }).catch(() => undefined);
      if (stopped || !video.current) return;
      video.current.srcObject = stream;
      await video.current.play();
      const read = await reader;
      if (stopped) return;
      setReady(true);
      run(read);
    };
    start().catch((err: unknown) => {
      stream?.getTracks().forEach((t) => t.stop());
      if (!stopped) setFailed(cameraError(err));
    });

    // HP dikunci atau pindah aplikasi: iPhone membekukan kamera, jadi layar ini ditutup saja.
    const onHide = () => document.hidden && handlers.current.onClose();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHide);
      stream?.getTracks().forEach((t) => t.stop());
      track.current = null;
    };
  }, [attempt]);

  const retry = () => {
    setFailed(null);
    setNotice(null);
    setReady(false);
    setTorch(false);
    setAttempt((n) => n + 1);
  };

  const toggleTorch = async () => {
    if (!track.current) return;
    try {
      await setCamera(track.current, { torch: !torch });
      setTorch(!torch);
    } catch {
      setHasTorch(false);
    }
  };

  return createPortal(
    <div
      className="camera"
      role="dialog"
      aria-modal="true"
      aria-label="Scan barcode"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') onClose();
      }}
    >
      <video ref={video} className="camera-video" playsInline muted />
      {!failed && <div className="camera-frame" aria-hidden="true" />}
      <div className="camera-text" role="status">
        {failed ? (
          <p className="camera-notice">{failed}</p>
        ) : (
          <>
            {notice && <p className="camera-notice">{notice}</p>}
            <p>{ready ? 'Arahkan barcode ke dalam kotak. Kalau buram, jauhkan HP sedikit.' : 'Membuka kamera...'}</p>
          </>
        )}
      </div>
      <div className="camera-actions">
        {failed && (
          <button type="button" className="btn btn-green" onClick={retry}>
            Coba lagi
          </button>
        )}
        {!failed && hasTorch && (
          <button type="button" className="btn btn-grey" aria-pressed={torch} onClick={() => void toggleTorch()}>
            {torch ? 'Matikan senter' : 'Nyalakan senter'}
          </button>
        )}
        <button type="button" className="btn btn-grey" autoFocus onClick={onClose}>
          Tutup
        </button>
      </div>
    </div>,
    document.body,
  );
}
