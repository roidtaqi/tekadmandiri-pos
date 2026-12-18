import { api } from './api';

/**
 * Notifikasi HP lewat web push.
 * iPhone (iOS 16.4 ke atas) hanya bisa bila web ini dipasang di Layar Utama dan dibuka dari ikonnya.
 */
export type PushState =
  | 'tidak-didukung'
  | 'pasang-dulu' // iPhone/iPad: belum dibuka dari ikon di Layar Utama
  | 'diblokir' // izin ditolak; harus dinyalakan dari Pengaturan HP
  | 'mati'
  | 'menyala';

export function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js');
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return isIos() && !isStandalone() ? 'pasang-dulu' : 'tidak-didukung';
  if (Notification.permission === 'denied') return 'diblokir';
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (!sub || Notification.permission !== 'granted') return 'mati';
  // Pastikan server juga masih mengenal HP ini (misalnya setelah keluar-masuk akun).
  const { subscribed } = await api<{ subscribed: boolean }>('notifikasi/status', {
    method: 'POST',
    body: JSON.stringify({ endpoint: sub.endpoint }),
  });
  return subscribed ? 'menyala' : 'mati';
}

/** Harus dipanggil dari ketukan tombol (syarat iPhone untuk meminta izin). */
export async function turnOn(): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'diblokir' : 'mati';
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const { publicKey } = await api<{ publicKey: string }>('notifikasi/kunci');
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const json = sub.toJSON();
  await api('notifikasi/nyalakan', {
    method: 'POST',
    body: JSON.stringify({ endpoint: sub.endpoint, keys: json.keys, origin: location.origin }),
  });
  return 'menyala';
}

export async function turnOff(): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('notifikasi/matikan', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) });
    await sub.unsubscribe();
  }
  return 'mati';
}

export async function sendTest(): Promise<number> {
  const { sent } = await api<{ sent: number }>('notifikasi/tes', { method: 'POST' });
  return sent;
}
