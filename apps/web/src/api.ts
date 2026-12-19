const TOKEN_KEY = 'tm-web-token';

export class SessionExpired extends Error {}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/** Memanggil /web-api di server yang sama. Sesi habis = kembali ke layar masuk. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const response = await fetch(`/web-api/${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== 'masuk') {
    setToken(null);
    throw new SessionExpired('Silakan masuk lagi.');
  }
  if (!response.ok) throw new Error(body.error ?? `Server menolak (kode ${response.status}).`);
  return body as T;
}

export type Period = 'hari' | '7hari' | 'bulan';

export interface CashierRow {
  shiftId: string;
  name: string;
  openedAt: string;
  closedAt: string | null;
  transactions: number;
  total: number;
  difference: number | null;
  reason: string | null;
}

export interface Summary {
  period: Period;
  from: string;
  to: string;
  now: string;
  lastSync: string | null;
  total: number;
  count: number;
  average: number;
  grossProfit: number | null;
  compare: { label: string; total: number } | null;
  payments: { method: 'CASH' | 'QRIS' | 'TRANSFER'; amount: number }[];
  daily: { date: string; total: number }[];
  cashiers: CashierRow[];
  topProducts: { name: string; qty: number; unit: string; total: number }[];
  cashOut: { total: number; items: { createdAt: string; amount: number; reason: string; cashier: string }[] };
}

export interface SaleRow {
  id: string;
  receiptNumber: string;
  time: string;
  cashier: string;
  total: number;
  status: 'PAID' | 'VOID';
  methods: string[];
  items: { name: string; qty: number; unit: string; subtotal: number }[];
}

export interface WebUser {
  id: string;
  name: string;
  role: 'PEMILIK' | 'ADMIN';
}

export interface UnitPrices {
  unitId: string;
  unit: string;
  contents: number;
  tiers: { minQty: number; price: number }[];
}

/** Ajuan perubahan harga dari admin. */
export interface ApprovalRequest {
  id: string;
  productId: string;
  code: string;
  name: string;
  /** Modal per satuan terkecil. */
  cost: number;
  requestedBy: string;
  createdAt: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REPLACED';
  /** true = harga sudah dipakai kasir; false = ajuan lama (sebelum 19 Des 2026) yang menunggu persetujuan. */
  applied: boolean;
  decidedBy: string | null;
  decidedAt: string | null;
  next: UnitPrices[];
  before: UnitPrices[];
  current: UnitPrices[];
}
