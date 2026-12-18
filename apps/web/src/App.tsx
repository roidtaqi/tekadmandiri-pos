import { useEffect, useState } from 'react';
import { api, getToken, setToken, type WebUser } from './api';
import { LoginPage } from './pages/LoginPage';
import { MorePage } from './pages/MorePage';
import { ProductsPage } from './pages/ProductsPage';
import { SalesPage } from './pages/SalesPage';
import { ShiftPage } from './pages/ShiftPage';
import { StockPage } from './pages/StockPage';
import { SummaryPage } from './pages/SummaryPage';

type Tab = 'ringkasan' | 'penjualan' | 'barang' | 'stok' | 'shift' | 'lainnya';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'ringkasan', label: 'Ringkasan', icon: 'M3 12 12 4l9 8M5 10v10h14V10' },
  { id: 'penjualan', label: 'Penjualan', icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
  { id: 'barang', label: 'Barang', icon: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8' },
  { id: 'stok', label: 'Stok', icon: 'M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5' },
  { id: 'shift', label: 'Shift & Kas', icon: 'M3 7h18v12H3zM3 11h18M7 15h3' },
  { id: 'lainnya', label: 'Lainnya', icon: 'M5 12h.5M12 12h.5M19 12h.5' },
];

function tabFromHash(): Tab {
  const id = location.hash.slice(1);
  return TABS.some((t) => t.id === id) ? (id as Tab) : 'ringkasan';
}

/** Web pemilik: dirancang untuk HP dulu (menu di bawah), melebar di laptop (menu di samping). */
export function App() {
  const [user, setUser] = useState<WebUser | null>(null);
  const [checking, setChecking] = useState(() => !!getToken());
  const [tab, setTab] = useState<Tab>(tabFromHash);

  useEffect(() => {
    if (!getToken()) return;
    api<WebUser>('saya')
      .then(setUser, () => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const signOut = () => {
    void api('keluar', { method: 'POST' }).catch(() => undefined);
    setToken(null);
    setUser(null);
  };
  const onExpired = () => {
    setToken(null);
    setUser(null);
  };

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
      <nav className="tabs" aria-label="Menu">
        <div className="tabs-brand">Tekad Mandiri</div>
        {TABS.map((t) => (
          <a key={t.id} href={`#${t.id}`} className={`tab ${tab === t.id ? 'active' : ''}`} aria-current={tab === t.id}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={t.icon} />
            </svg>
            {t.label}
          </a>
        ))}
      </nav>
      <main className="content">
        {tab === 'ringkasan' && <SummaryPage onExpired={onExpired} />}
        {tab === 'penjualan' && <SalesPage onExpired={onExpired} />}
        {tab === 'barang' && <ProductsPage onExpired={onExpired} />}
        {tab === 'stok' && <StockPage onExpired={onExpired} />}
        {tab === 'shift' && <ShiftPage onExpired={onExpired} />}
        {tab === 'lainnya' && <MorePage user={user} onSignOut={signOut} />}
      </main>
    </div>
  );
}
