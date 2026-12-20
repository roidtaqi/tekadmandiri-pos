import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getToken, setToken, type WebUser } from './api';
import { startNav } from './nav';
import { AdminPage } from './pages/AdminPage';
import { KasirStaffPage } from './pages/KasirStaffPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { LoginPage } from './pages/LoginPage';
import { MorePage } from './pages/MorePage';
import { ProfitPage } from './pages/ProfitPage';
import { ProductsPage } from './pages/ProductsPage';
import { SalesPage } from './pages/SalesPage';
import { ShiftPage } from './pages/ShiftPage';
import { StockPage } from './pages/StockPage';
import { SummaryPage } from './pages/SummaryPage';

type Tab = 'ringkasan' | 'penjualan' | 'barang' | 'stok' | 'persetujuan' | 'shift' | 'lainnya';
/** Halaman tanpa tombol menu sendiri; tombol menu induknya yang menyala. */
type Page = Tab | 'admin' | 'kasir' | 'untung';
const PARENT: Record<'admin' | 'kasir' | 'untung', Tab> = { admin: 'lainnya', kasir: 'lainnya', untung: 'stok' };

// short: label di menu bawah HP (bisa digeser ke samping); label lengkap di laptop.
const TABS: { id: Tab; label: string; short?: string; icon: string }[] = [
  { id: 'ringkasan', label: 'Ringkasan', icon: 'M3 12 12 4l9 8M5 10v10h14V10' },
  { id: 'penjualan', label: 'Penjualan', short: 'Jualan', icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
  { id: 'barang', label: 'Barang', icon: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8' },
  { id: 'stok', label: 'Stok', icon: 'M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5' },
  { id: 'persetujuan', label: 'Harga dari Admin', short: 'Cek', icon: 'M9 12l2 2 4-4M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18' },
  { id: 'shift', label: 'Shift & Kas', short: 'Shift', icon: 'M3 7h18v12H3zM3 11h18M7 15h3' },
  { id: 'lainnya', label: 'Lainnya', icon: 'M5 12h.5M12 12h.5M19 12h.5' },
];

function pageFromHash(id: string): Page {
  if (id === 'admin' || id === 'kasir' || id === 'untung') return id;
  return TABS.some((t) => t.id === id) ? (id as Tab) : 'ringkasan';
}
const tabFromHash = () => pageFromHash(location.hash.slice(1));

const NAV_PAGES = {
  home: 'ringkasan',
  fromHash: pageFromHash,
  level: (page: string) => (page === 'ringkasan' ? 0 : page in PARENT ? 2 : 1),
  parent: (page: string) => PARENT[page as keyof typeof PARENT] ?? 'lainnya',
} as const;

/**
 * Semua tautan #halaman di web pemilik lewat sini supaya tombol kembali HP
 * tidak menumpuk riwayat (lihat nav.ts). Tautan dengan data-back="ya"
 * (tombol Kembali di halaman dalam) mundur ke halaman tempat ia dibuka.
 */
function useNav(setPage: (page: Page) => void) {
  useEffect(() => {
    const nav = startNav(NAV_PAGES, (page) => setPage(page as Page));
    setPage(tabFromHash());
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.('a[href^="#"]');
      if (!(link instanceof HTMLAnchorElement)) return;
      event.preventDefault();
      const page = pageFromHash(link.getAttribute('href')!.slice(1));
      if (link.dataset.back === 'ya') nav.back(page);
      else nav.go(page);
    };
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('click', onClick);
      nav.stop();
    };
  }, [setPage]);
}

/** Web pemilik: dirancang untuk HP dulu (menu di bawah), melebar di laptop (menu di samping). */
export function App() {
  const [user, setUser] = useState<WebUser | null>(null);
  const [checking, setChecking] = useState(() => !!getToken());
  const [tab, setTab] = useState<Page>(tabFromHash);
  const activeTab: Tab = tab === 'admin' || tab === 'kasir' || tab === 'untung' ? PARENT[tab] : tab;
  // Jumlah harga dari admin yang belum dicek pemilik, tampil sebagai angka merah di menu.
  const [pending, setPending] = useState(0);

  useEffect(() => {
    if (!user) return;
    const load = () =>
      api<{ pending: number }>('persetujuan/jumlah').then(
        (r) => setPending(r.pending),
        () => undefined,
      );
    void load();
    const timer = window.setInterval(load, 60_000);
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user]);

  useEffect(() => {
    if (!getToken()) return;
    api<WebUser>('saya')
      .then(setUser, () => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  useNav(setTab);

  const signOut = () => {
    void api('keluar', { method: 'POST' }).catch(() => undefined);
    setToken(null);
    setUser(null);
  };
  const onExpired = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  const { navRef, edges } = useTabScroller(activeTab, !!user);

  if (checking) return <div className="splash">Membuka...</div>;
  if (!user) {
    return (
      <LoginPage
        onLogin={(token, who) => {
          setToken(token);
          setUser(who);
        }}
      />
    );
  }

  return (
    <div className="shell">
      <div className="tabs-bar">
      <nav ref={navRef} className={`tabs ${edges.left ? 'more-left' : ''} ${edges.right ? 'more-right' : ''}`} aria-label="Menu">
        <div className="tabs-brand">Tekad Mandiri</div>
        {TABS.map((t) => (
          <a key={t.id} href={`#${t.id}`} className={`tab ${activeTab === t.id ? 'active' : ''}`} aria-current={activeTab === t.id}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={t.icon} />
            </svg>
            <span className="tab-pill" aria-hidden="true" />
            <span className="tab-label">{t.label}</span>
            {t.short && <span className="tab-short">{t.short}</span>}
            {t.id === 'persetujuan' && pending > 0 && (
              <span className="tab-badge" aria-label={`${pending} belum dicek`}>
                {pending > 99 ? '99+' : pending}
              </span>
            )}
          </a>
        ))}
      </nav>
      </div>
      <main key={tab} className="content page-enter">
        {tab === 'ringkasan' && <SummaryPage onExpired={onExpired} />}
        {tab === 'penjualan' && <SalesPage onExpired={onExpired} />}
        {tab === 'barang' && <ProductsPage onExpired={onExpired} role={user.role} />}
        {tab === 'persetujuan' && <ApprovalsPage user={user} onExpired={onExpired} onCount={setPending} />}
        {tab === 'stok' && <StockPage onExpired={onExpired} />}
        {tab === 'shift' && <ShiftPage onExpired={onExpired} />}
        {tab === 'lainnya' && <MorePage user={user} onSignOut={signOut} />}
        {tab === 'untung' && <ProfitPage onExpired={onExpired} />}
        {tab === 'admin' && (user.role === 'PEMILIK' ? <AdminPage onExpired={onExpired} /> : <MorePage user={user} onSignOut={signOut} />)}
        {tab === 'kasir' &&
          (user.role === 'PEMILIK' ? <KasirStaffPage onExpired={onExpired} /> : <MorePage user={user} onSignOut={signOut} />)}
      </main>
    </div>
  );
}

/**
 * Menu bawah HP bisa digeser ke samping. Menu yang aktif digeser ke tengah,
 * dan tepi kiri/kanan memudar selama masih ada menu yang tersembunyi di sana.
 * Di laptop menu tidak bisa digeser, jadi kode ini tidak berbuat apa-apa.
 */
function useTabScroller(active: Tab, ready: boolean) {
  const navRef = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const first = useRef(true);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const update = () => {
      const max = nav.scrollWidth - nav.clientWidth;
      const left = max > 1 && nav.scrollLeft > 4;
      const right = max > 1 && nav.scrollLeft < max - 4;
      setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
    };
    update();
    nav.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      nav.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [ready]);

  useEffect(() => {
    const nav = navRef.current;
    const tab = nav?.querySelector<HTMLElement>('.tab.active');
    if (!nav || !tab || nav.scrollWidth <= nav.clientWidth) return;
    const left = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
    // Saat baru dibuka langsung loncat; saat pindah menu bergeser halus.
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    nav.scrollTo({ left, behavior: first.current || calm ? 'auto' : 'smooth' });
    first.current = false;
  }, [active, ready]);

  return { navRef, edges };
}
