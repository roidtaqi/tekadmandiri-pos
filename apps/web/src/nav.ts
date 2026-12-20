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
 *
 * Jendela isian (mis. Ubah barang) juga memakai satu langkah riwayat di
 * alamat yang sama, jadi tombol kembali menutupnya dulu tanpa pindah menu.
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

/** overlay = berapa jendela isian yang sedang terbuka di halaman ini. */
type NavState = { tmNav: true; level: Level; overlay?: number };

function isNavState(state: unknown): state is NavState {
  return typeof state === 'object' && state !== null && (state as NavState).tmNav === true;
}

export interface Nav {
  /** Buka halaman, riwayatnya diatur sesuai aturan di atas. */
  go(page: string): void;
  /** Kembali satu langkah; kalau sudah di beranda, buka `fallback`. */
  back(fallback: string): void;
  /**
   * Jendela isian dibuka: tombol kembali akan memanggil `close`.
   * Kembalikan fungsi untuk dipanggil saat jendela ditutup lewat tombolnya sendiri.
   */
  overlay(close: () => void): () => void;
  stop(): void;
}

let active: Nav | null = null;
/** Pengatur riwayat yang sedang berjalan (null sebelum aplikasi siap). */
export const activeNav = () => active;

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
  const overlaysNow = () => (isNavState(history.state) ? (history.state.overlay ?? 0) : 0);
  // Jendela isian yang terbuka, urut dari yang paling bawah.
  const open: { close: () => void }[] = [];
  let tidying = false;
  // Jendela ditutup lewat tombolnya sendiri: buang langkah riwayatnya juga.
  // Ditunda sebentar supaya beberapa jendela yang tertutup bersamaan dibuang sekaligus.
  const tidy = () =>
    queueMicrotask(() => {
      const extra = overlaysNow() - open.length;
      if (tidying || extra <= 0) return;
      tidying = true;
      backThen(extra, () => (tidying = false));
    });

  // Pertama dibuka (mis. dari notifikasi langsung ke #persetujuan):
  // pasang Ringkasan di bawahnya supaya kembali tidak langsung keluar.
  // Kalau hanya dimuat ulang, riwayatnya sudah tertata, jadi dibiarkan.
  if (isNavState(history.state) && overlaysNow() > 0) {
    // Dimuat ulang saat jendela isian terbuka: jendelanya sudah hilang, buang langkahnya.
    tidy();
  } else if (!isNavState(history.state)) {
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
    // Tombol kembali menutup jendela isian yang paling atas.
    const keep = overlaysNow();
    while (open.length > keep) open.pop()!.close();
    // Alamat diketik sendiri: tandai tingkatnya supaya hitungan tetap benar.
    if (!isNavState(history.state)) replace(current(), Math.min(pages.level(current()), 1) as Level);
    onPage(current());
  };
  window.addEventListener('popstate', onPop);

  const go = (page: string): void => {
    if (page === current()) return;
    // Ada jendela isian terbuka: tutup dulu, baru pindah halaman.
    if (overlaysNow() > 0) return backThen(overlaysNow(), () => go(page));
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

  const overlay = (close: () => void) => {
    const entry = { close };
    open.push(entry);
    const state = isNavState(history.state) ? history.state : { tmNav: true as const, level: levelNow() };
    history.pushState({ ...state, overlay: open.length } satisfies NavState, '', location.href);
    return () => {
      const at = open.indexOf(entry);
      if (at < 0) return; // sudah ditutup oleh tombol kembali
      open.splice(at, 1);
      tidy();
    };
  };

  active = {
    go,
    back,
    overlay,
    stop: () => {
      window.removeEventListener('popstate', onPop);
      active = null;
    },
  };
  return active;
}
