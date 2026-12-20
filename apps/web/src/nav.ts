/**
 * Riwayat tombol "kembali" di web pemilik (terutama di HP / aplikasi terpasang).
 *
 * Riwayatnya sengaja dibuat pendek, paling banyak tiga tingkat:
 *   0 = Ringkasan (beranda)
 *   1 = menu lain di bawah (Penjualan, Barang, Stok, ...)
 *   2 = halaman di dalam menu (mis. Lainnya → Akun Admin)
 *
 * Pindah dari menu ke menu tidak menambah riwayat, jadi dari menu mana pun
 * sekali tekan kembali langsung ke Ringkasan, sekali lagi keluar aplikasi.
 * Dari halaman di dalam menu, kembali dulu ke halaman tempat ia dibuka.
 */

export type Level = 0 | 1 | 2;

export interface NavPages {
  /** Halaman beranda (tingkat 0). */
  home: string;
  /** Halaman dari alamat (#...), atau beranda kalau tidak dikenal. */
  fromHash(hash: string): string;
  level(page: string): Level;
  /** Menu induk untuk halaman tingkat 2. */
  parent(page: string): string;
}

type NavState = { tmNav: true; level: Level };

function isNavState(state: unknown): state is NavState {
  return typeof state === 'object' && state !== null && (state as NavState).tmNav === true;
}

export interface Nav {
  /** Buka halaman, riwayatnya diatur sesuai aturan di atas. */
  go(page: string): void;
  /** Kembali satu langkah; kalau sudah di beranda, buka `fallback`. */
  back(fallback: string): void;
  stop(): void;
}

export function startNav(pages: NavPages, onPage: (page: string) => void): Nav {
  // Langkah yang menunggu selesai mundur (history.go jalan belakangan).
  let afterBack: (() => void) | null = null;

  const current = () => pages.fromHash(location.hash.slice(1));
  const levelNow = (): Level => (isNavState(history.state) ? history.state.level : pages.level(current()));
  const push = (page: string, level: Level) => history.pushState({ tmNav: true, level } satisfies NavState, '', `#${page}`);
  const replace = (page: string, level: Level) =>
    history.replaceState({ tmNav: true, level } satisfies NavState, '', `#${page}`);
  const backThen = (steps: number, then: () => void) => {
    afterBack = then;
    history.go(-steps);
  };

  // Pertama dibuka (mis. dari notifikasi langsung ke #persetujuan):
  // pasang Ringkasan di bawahnya supaya kembali tidak langsung keluar.
  // Kalau hanya dimuat ulang, riwayatnya sudah tertata, jadi dibiarkan.
  if (!isNavState(history.state)) {
    const page = current();
    const level = pages.level(page);
    replace(pages.home, 0);
    if (level >= 1) push(level === 2 ? pages.parent(page) : page, 1);
    if (level === 2) push(page, 2);
  }

  const onPop = () => {
    const then = afterBack;
    afterBack = null;
    then?.();
    // Alamat diketik sendiri: tandai tingkatnya supaya hitungan tetap benar.
    if (!isNavState(history.state)) replace(current(), Math.min(pages.level(current()), 1) as Level);
    onPage(current());
  };
  window.addEventListener('popstate', onPop);

  const go = (page: string) => {
    if (page === current()) return;
    const target = pages.level(page);
    const now = levelNow();
    if (target === 0) {
      if (now > 0) history.go(-now);
      return;
    }
    if (target === 1) {
      if (now === 0) push(page, 1);
      else if (now === 1) replace(page, 1);
      else return backThen(now - 1, () => replace(page, 1));
    } else if (now === 0) {
      push(pages.parent(page), 1);
      push(page, 2);
    } else if (now === 1) push(page, 2);
    else replace(page, 2);
    onPage(page);
  };

  const back = (fallback: string) => {
    if (levelNow() > 0) history.back();
    else go(fallback);
  };

  return { go, back, stop: () => window.removeEventListener('popstate', onPop) };
}
