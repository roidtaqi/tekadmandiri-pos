import {
  addItem,
  buildBarcodeIndex,
  buildReceipt,
  buildSearchIndex,
  changeQty,
  emptyCart,
  formatRupiah,
  nextTier,
  parseScanInput,
  removeLine,
  setQty,
  summarizeCart,
  type Cart,
  type PaymentResult,
  type ReceiptData,
  type Product,
  type ReceiptStore,
} from '@tm/core';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Cashier, KasirBackend, SaleRecord } from '../backend';
import { CashOutDialog } from '../staff/CashOutDialog';
import type { SyncState } from '../sync';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { playError, playOk } from '../ui/sound';
import { HeldDialog, type HeldCart } from './HeldDialog';
import { PaymentDialog } from './PaymentDialog';
import { PriceCheckDialog } from './PriceCheckDialog';
import { QtyDialog, qtyWarning } from './QtyDialog';
import { SearchDialog, type SearchChoice } from './SearchDialog';

type Dialog =
  | { kind: 'none' }
  | { kind: 'search'; query: string; qty: number }
  | { kind: 'priceSearch'; query: string }
  | { kind: 'price'; product: Product; unitIndex: number }
  | { kind: 'qty'; key: string }
  | { kind: 'pay' }
  | { kind: 'held' }
  | { kind: 'confirmClear' }
  | { kind: 'confirmRemove'; key: string }
  | { kind: 'confirmQty'; product: Product; unitIndex: number; qty: number; warning: string }
  | { kind: 'cashOut' };

interface Notice {
  tone: 'error' | 'info';
  text: string;
  /** Keranjang sebelum barang dihapus, untuk tombol Batalkan. */
  undo?: Cart;
}

interface Finished {
  receiptNumber: string;
  total: number;
  change: number;
  cashReceived: number;
}

interface SalesScreenProps {
  backend: KasirBackend;
  catalog: Product[];
  store: ReceiptStore;
  cashier: Cashier;
  /** Shift yang sedang terbuka; setiap transaksi dicatat ke shift ini. */
  shiftId?: string;
  /** Dipanggil saat kasir menekan Tutup Shift (F10) dan keranjang sudah kosong. */
  onCloseShift?: () => void;
  /** Keadaan kiriman ke server; push() mengirim segera (dipanggil setelah transaksi). */
  sync?: { state: SyncState; push: () => void };
  now?: () => Date;
}

const MAX_HELD = 5;
/** Di peringatan hapus barang, menekan Backspace atau Delete sekali lagi berarti "ya, hapus". */
const REMOVE_KEYS = ['Backspace', 'Delete'];

export function SalesScreen({
  backend,
  catalog,
  store,
  cashier,
  shiftId,
  onCloseShift,
  sync,
  now = () => new Date(),
}: SalesScreenProps) {
  const [cart, setCart] = useState<Cart>(emptyCart);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>({ kind: 'none' });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [scanText, setScanText] = useState('');
  const [held, setHeld] = useState<HeldCart[]>([]);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [busy, setBusy] = useState(false);
  /** Struk transaksi terakhir, untuk F3 Cetak Ulang. printed=false bila cetakan pertama gagal. */
  const [lastReceipt, setLastReceipt] = useState<{ data: ReceiptData; printed: boolean } | null>(null);
  const reprintingRef = useRef(false);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [clock, setClock] = useState(now);
  const scanRef = useRef<HTMLInputElement>(null);
  // Penjaga agar Enter dua kali cepat tidak menyimpan transaksi dua kali.
  const savingRef = useRef(false);
  const lineRefs = useRef(new Map<string, HTMLTableRowElement>());

  const barcodeIndex = useMemo(() => buildBarcodeIndex(catalog), [catalog]);
  const searchIndex = useMemo(() => buildSearchIndex(catalog), [catalog]);
  const summary = useMemo(() => summarizeCart(cart), [cart]);
  const selected = summary.lines.find((line) => line.key === selectedKey) ?? null;

  const focusScan = useCallback(() => {
    requestAnimationFrame(() => {
      // Jangan merebut fokus dari dialog yang sedang terbuka.
      if (!document.querySelector('[aria-modal="true"]')) scanRef.current?.focus();
    });
  }, []);

  const closeDialog = useCallback(() => {
    setDialog({ kind: 'none' });
    focusScan();
  }, [focusScan]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(now()), 30_000);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [now]);

  useEffect(() => {
    if (selectedKey) lineRefs.current.get(selectedKey)?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedKey, cart]);

  const updateCart = (next: Cart) => {
    setCart(next);
    setSelectedKey(next.lastKey);
  };

  /** Menghapus barang, dengan kesempatan membatalkan lewat tombol atau Ctrl+Z. */
  const removeWithUndo = (next: Cart, text: string) => {
    const before = cart;
    updateCart(next);
    setNotice({ tone: 'info', text: `${text} Salah hapus? Tekan Batalkan.`, undo: before });
  };

  /** Kurangi satu. Bila tinggal 1, barang akan hilang dari keranjang: tanya dulu seperti Backspace. */
  const decreaseQty = (key: string) => {
    const line = cart.lines.find((item) => item.key === key);
    if (!line) return;
    if (line.qty <= 1) askRemove(key);
    else updateCart(changeQty(cart, key, -1));
  };

  /** Hapus satu baris barang: selalu lewat peringatan dulu (Backspace, Delete, atau tombol Hapus). */
  const askRemove = (key: string) => {
    setSelectedKey(key);
    setDialog({ kind: 'confirmRemove', key });
  };

  const undoRemoval = () => {
    if (!notice?.undo) return;
    updateCart(notice.undo);
    setNotice(null);
    focusScan();
  };

  const startNewIfFinished = () => {
    if (finished) setFinished(null);
  };

  /** Mengembalikan true bila jumlahnya perlu dipastikan dulu (kotak konfirmasi dibuka). */
  const addToCart = (product: Product, unitIndex: number, qty = 1, checked = false): boolean => {
    startNewIfFinished();
    const unit = product.units[unitIndex]!;
    // Barang tanpa harga tetap bisa dicari, tapi tidak boleh masuk keranjang.
    if (unit.tiers.length === 0) {
      playError();
      setNotice({
        tone: 'error',
        text: `${product.name} (${unit.name}) belum punya harga, jadi tidak bisa dijual. Panggil admin untuk mengisi harga.`,
      });
      return false;
    }
    // Jumlah besar dari "12*scan" perlu dipastikan dulu, sama seperti di Ubah Jumlah.
    if (!checked && qty > 1) {
      const already = cart.lines.find((line) => line.key === `${product.id}:${unitIndex}`)?.qty ?? 0;
      const warning = qtyWarning(already + qty, unit.name, unit.contents, product.stock);
      if (warning) {
        setDialog({ kind: 'confirmQty', product, unitIndex, qty, warning });
        return true;
      }
    }
    updateCart(addItem(cart, product, unitIndex, qty));
    playOk();
    setNotice(null);
    return false;
  };

  const handleScan = () => {
    const { qty, code, hasQty } = parseScanInput(scanText);
    if (hasQty && code === '') {
      // Kasir baru mengetik "12*": tunggu barangnya di-scan.
      if (qty === 0) setScanText('');
      return;
    }
    setScanText('');
    if (code === '') {
      if (finished) setFinished(null);
      return;
    }
    if (qty === 0) {
      playError();
      setNotice({ tone: 'error', text: 'Jumlah sebelum tanda * harus 1 sampai 9999.' });
      return;
    }
    const match = barcodeIndex.get(code);
    if (match) {
      addToCart(match.product, match.unitIndex, qty);
      return;
    }
    if (/^\d+$/.test(code)) {
      playError();
      setNotice({ tone: 'error', text: `Barcode ${code} tidak ditemukan. Tekan F2 untuk cari berdasarkan nama.` });
      return;
    }
    // Kasir mengetik nama di kolom scan: langsung buka pencarian.
    setDialog({ kind: 'search', query: code, qty });
  };

  const holdCart = () => {
    if (cart.lines.length > 0) {
      if (held.length >= MAX_HELD) {
        playError();
        setNotice({ tone: 'error', text: `Sudah ada ${MAX_HELD} transaksi ditahan. Selesaikan salah satu dulu.` });
        return;
      }
      setHeld([...held, { id: crypto.randomUUID(), heldAt: now(), cart }]);
      updateCart(emptyCart);
      setNotice({ tone: 'info', text: 'Transaksi ditahan. Tekan F6 saat keranjang kosong untuk melanjutkan.' });
    } else if (held.length > 0) {
      setDialog({ kind: 'held' });
    } else {
      setNotice({ tone: 'info', text: 'Tidak ada transaksi yang ditahan.' });
    }
  };

  const requestCloseShift = () => {
    if (!onCloseShift) return;
    if (cart.lines.length > 0 || held.length > 0) {
      playError();
      setNotice({
        tone: 'error',
        text: 'Masih ada belanjaan di keranjang atau transaksi ditahan. Selesaikan atau hapus dulu sebelum tutup shift.',
      });
      return;
    }
    onCloseShift();
  };

  const openPayment = () => {
    if (summary.lines.length === 0) {
      playError();
      setNotice({ tone: 'error', text: 'Keranjang masih kosong. Scan barang dulu.' });
      return;
    }
    if (summary.missingPrice.length > 0) {
      playError();
      setNotice({
        tone: 'error',
        text: `${summary.missingPrice[0]!.product.name} belum punya harga. Hapus barang itu atau panggil admin.`,
      });
      return;
    }
    setDialog({ kind: 'pay' });
  };

  const finishSale = async (payment: PaymentResult) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setBusy(true);
    const createdAt = now();
    const sale: SaleRecord = {
      id: crypto.randomUUID(),
      ...(shiftId ? { shiftId } : {}),
      createdAt: createdAt.toISOString(),
      cashierId: cashier.id,
      cashierName: cashier.name,
      items: summary.lines.map((line) => ({
        productId: line.product.id,
        productName: line.product.name,
        unitName: line.unitName,
        unitContents: line.product.units[line.unitIndex]!.contents,
        qty: line.qty,
        baseQty: line.baseQty,
        unitPrice: line.unitPrice,
        subtotal: line.subtotal,
        isWholesale: line.isWholesale,
      })),
      total: summary.total,
      payments: payment.parts,
      cashReceived: payment.cashReceived,
      change: payment.change,
    };

    let receiptNumber: string;
    try {
      ({ receiptNumber } = await backend.saveSale(sale));
    } catch (error) {
      savingRef.current = false;
      setBusy(false);
      playError();
      setNotice({ tone: 'error', text: `Transaksi gagal disimpan: ${String(error)}. Coba tekan Selesai lagi.` });
      return;
    }

    updateCart(emptyCart);
    setDialog({ kind: 'none' });
    setFinished({ receiptNumber, total: sale.total, change: sale.change, cashReceived: sale.cashReceived });
    savingRef.current = false;
    setBusy(false);
    focusScan();

    const receiptData: ReceiptData = {
      store,
      receiptNumber,
      cashierName: cashier.name,
      createdAt,
      items: sale.items.map((item) => ({ ...item, name: item.productName })),
      total: sale.total,
      payments: sale.payments,
      cashReceived: sale.cashReceived,
      change: sale.change,
    };
    setLastReceipt({ data: receiptData, printed: false });
    try {
      const drawerProblem = await backend.printReceipt(buildReceipt(receiptData), payment.opensDrawer);
      setLastReceipt({ data: receiptData, printed: true });
      if (drawerProblem) {
        playError();
        setNotice({ tone: 'error', text: `${drawerProblem}. Buka laci dengan kunci, lalu beri tahu admin.` });
      } else {
        setNotice(null);
      }
    } catch (error) {
      playError();
      setNotice({
        tone: 'error',
        text: `Transaksi tersimpan, tetapi struk gagal dicetak (${String(error)}). Cek printer, lalu tekan F3 untuk cetak ulang.`,
      });
    }
    backend.pendingSales().then(setPending, () => undefined);
    sync?.push();
  };

  /** F3: cetak lagi struk transaksi terakhir, tanpa membuka laci. */
  const reprintReceipt = async () => {
    if (reprintingRef.current) return;
    if (!lastReceipt) {
      playError();
      setNotice({ tone: 'error', text: 'Belum ada transaksi yang selesai di shift ini, jadi belum ada struk untuk dicetak ulang.' });
      return;
    }
    reprintingRef.current = true;
    const { data, printed } = lastReceipt;
    try {
      // Bila cetakan pertama gagal, struk ini adalah struk asli, jadi tanpa tulisan CETAK ULANG.
      await backend.printReceipt(buildReceipt({ ...data, reprint: printed }), false);
      setLastReceipt({ data, printed: true });
      setNotice({ tone: 'info', text: `Struk ${data.receiptNumber} sudah dicetak ulang.` });
    } catch (error) {
      playError();
      setNotice({ tone: 'error', text: `Struk gagal dicetak (${String(error)}). Cek printer, lalu tekan F3 lagi.` });
    } finally {
      reprintingRef.current = false;
    }
  };

  const onScanKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleScan();
    }
  };

  // Tombol keyboard berlaku saat tidak ada dialog terbuka.
  useEffect(() => {
    if (dialog.kind !== 'none') return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      const keys: Record<string, () => void> = {
        F2: () => setDialog({ kind: 'search', query: '', qty: 1 }),
        F3: () => void reprintReceipt(),
        F4: () => {
          if (selected) setDialog({ kind: 'qty', key: selected.key });
        },
        F6: holdCart,
        F8: openPayment,
        F9: () => setDialog({ kind: 'priceSearch', query: '' }),
        F10: requestCloseShift,
      };
      if (shiftId) keys.F7 = () => setDialog({ kind: 'cashOut' });
      const scanEmpty = (scanRef.current?.value ?? '') === '';
      // Backspace, Delete, + dan - (baris atas) hanya untuk barang terpilih bila kolom scan kosong.
      if (scanEmpty && selected) {
        keys.Backspace = () => askRemove(selected.key);
        keys.Delete = () => askRemove(selected.key);
        keys['+'] = () => updateCart(changeQty(cart, selected.key, 1));
        keys['-'] = () => decreaseQty(selected.key);
      }
      // + dan - di numpad selalu mengubah jumlah barang terpilih, walau kolom scan sedang berisi tulisan.
      if (selected && (event.code === 'NumpadAdd' || event.code === 'NumpadSubtract')) {
        event.preventDefault();
        if (event.code === 'NumpadAdd') updateCart(changeQty(cart, selected.key, 1));
        // Menahan tombol minus tidak boleh membuka peringatan hapus berulang kali.
        else if (!(event.repeat && selected.qty <= 1)) decreaseQty(selected.key);
        return;
      }
      if (notice?.undo && event.ctrlKey && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        undoRemoval();
        return;
      }
      // Esc: kosongkan dulu tulisan di kolom scan; bila sudah kosong, tanya hapus semua keranjang.
      keys.Escape = () => {
        if (!scanEmpty) setScanText('');
        else if (cart.lines.length > 0) setDialog({ kind: 'confirmClear' });
      };
      if (summary.lines.length > 0) {
        const index = summary.lines.findIndex((line) => line.key === selectedKey);
        keys.ArrowUp = () => setSelectedKey(summary.lines[Math.max(0, index - 1)]!.key);
        keys.ArrowDown = () => setSelectedKey(summary.lines[Math.min(summary.lines.length - 1, index + 1)]!.key);
      }
      const action = keys[event.key];
      // Tombol yang ditahan tidak boleh membuka peringatan berkali-kali.
      const removes = event.key === '-' && selected !== null && selected.qty <= 1;
      if (action && event.repeat && (event.key === 'Escape' || event.key === 'F3' || event.key === 'Backspace' || event.key === 'Delete' || removes)) {
        event.preventDefault();
        return;
      }
      if (action) {
        event.preventDefault();
        action();
        return;
      }
      // Ketikan apa pun (termasuk scanner) selalu masuk ke kolom scan.
      if (document.activeElement !== scanRef.current && event.key.length === 1 && !event.ctrlKey && !event.altKey) {
        scanRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const removeLineItem =
    dialog.kind === 'confirmRemove' ? summary.lines.find((line) => line.key === dialog.key) : undefined;
  const scanParsed = parseScanInput(scanText);
  const pendingQty = scanParsed.hasQty && scanParsed.code === '' && scanParsed.qty > 0 ? scanParsed.qty : null;
  const qtyLine = dialog.kind === 'qty' ? summary.lines.find((line) => line.key === dialog.key) : undefined;

  return (
    <div className="kasir">
      <header className="topbar">
        <input
          ref={scanRef}
          className="scan-input"
          autoFocus
          aria-label="Scan barcode"
          placeholder="Scan barcode di sini, atau ketik nama barang lalu Enter"
          value={scanText}
          onChange={(event) => setScanText(event.target.value)}
          onKeyDown={onScanKeyDown}
          onBlur={() => {
            if (dialog.kind === 'none') focusScan();
          }}
        />
        <div className="topbar-info">
          <span className="cashier">Kasir: {cashier.name}</span>
          <span className="clock">{clock.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
          {sync ? (
            <SyncPill state={sync.state} />
          ) : (
            <span className={`status ${online ? 'online' : 'offline'}`}>
              {online ? '● Online' : `● Offline${pending > 0 ? `, ${pending} transaksi menunggu dikirim` : ''}`}
            </span>
          )}
          {shiftId && (
            <button type="button" className="btn btn-topbar" onClick={() => setDialog({ kind: 'cashOut' })}>
              <kbd>F7</kbd> Kas Keluar
            </button>
          )}
          <button type="button" className="btn btn-topbar" disabled={!onCloseShift} onClick={requestCloseShift}>
            <kbd>F10</kbd> Tutup Shift
          </button>
        </div>
      </header>

      {pendingQty && (
        <div className="notice notice-info" role="status" data-testid="pending-qty">
          Jumlah {pendingQty}: sekarang scan barangnya, atau ketik namanya lalu Enter. Esc untuk batal.
        </div>
      )}
      {notice && !pendingQty && (
        <div className={`notice notice-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          {notice.text}
          {notice.undo && (
            <button type="button" className="btn btn-grey btn-undo" onClick={undoRemoval}>
              <kbd>Ctrl+Z</kbd> Batalkan
            </button>
          )}
        </div>
      )}

      <main className="body">
        <section className="cart" aria-label="Keranjang">
          {finished && summary.lines.length === 0 ? (
            <div className="finished" data-testid="finished">
              <p>Transaksi selesai. Struk {finished.receiptNumber}</p>
              {finished.change > 0 ? (
                <>
                  <span>Kembalian</span>
                  <strong>{formatRupiah(finished.change)}</strong>
                </>
              ) : (
                <strong>Uang pas</strong>
              )}
              <p className="hint">Scan barang berikutnya untuk transaksi baru.</p>
              <button type="button" className="btn btn-grey" onClick={() => void reprintReceipt()}>
                <kbd>F3</kbd> Cetak Ulang Struk
              </button>
            </div>
          ) : summary.lines.length === 0 ? (
            <div className="empty-cart">
              <p>Keranjang kosong</p>
              <p className="hint">Scan barcode barang, atau tekan F2 untuk cari nama barang.</p>
              {held.length > 0 && <p className="hint">Ada {held.length} transaksi ditahan. Tekan F6 untuk melanjutkan.</p>}
            </div>
          ) : (
            <table className="cart-table">
              <thead>
                <tr>
                  <th className="col-no">No</th>
                  <th>Nama barang</th>
                  <th className="col-qty">Jumlah</th>
                  <th className="num">Harga</th>
                  <th className="num">Subtotal</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {summary.lines.map((line, i) => {
                  const unit = line.product.units[line.unitIndex]!;
                  const hint = nextTier(unit, line.qty);
                  return (
                    <tr
                      key={line.key}
                      ref={(el) => {
                        if (el) lineRefs.current.set(line.key, el);
                        else lineRefs.current.delete(line.key);
                      }}
                      className={line.key === selectedKey ? 'selected' : ''}
                      onClick={() => setSelectedKey(line.key)}
                      data-testid="cart-line"
                    >
                      <td className="col-no">{i + 1}</td>
                      <td>
                        <div className="line-name">{line.product.name}</div>
                        <div className="line-meta">
                          {line.isWholesale && <span className="badge-grosir">Harga grosir</span>}
                          {!line.hasPrice && <span className="badge-error">Belum ada harga</span>}
                          {hint && line.hasPrice && (
                            <span className="tier-hint">
                              Beli {hint.minQty} {line.unitName}: {formatRupiah(hint.price)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="col-qty">
                        <div className="qty">
                          <button
                            type="button"
                            className="btn btn-qty"
                            aria-label={`Kurangi ${line.product.name}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              decreaseQty(line.key);
                            }}
                          >
                            −
                          </button>
                          <button
                            type="button"
                            className="qty-value"
                            aria-label={`Jumlah ${line.product.name}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedKey(line.key);
                              setDialog({ kind: 'qty', key: line.key });
                            }}
                          >
                            {line.qty} {line.unitName}
                          </button>
                          <button
                            type="button"
                            className="btn btn-qty"
                            aria-label={`Tambah ${line.product.name}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              updateCart(changeQty(cart, line.key, 1));
                            }}
                          >
                            +
                          </button>
                        </div>
                      </td>
                      <td className="num">{line.hasPrice ? formatRupiah(line.unitPrice) : '-'}</td>
                      <td className="num strong">{formatRupiah(line.subtotal)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-red-line btn-small"
                          aria-label={`Hapus ${line.product.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            askRemove(line.key);
                          }}
                        >
                          Hapus
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {summary.lines.length > 0 && (
            <p className="cart-keys">
              <kbd>↑</kbd>
              <kbd>↓</kbd> pilih barang · <kbd>+</kbd>
              <kbd>−</kbd> tambah/kurangi · <kbd>Backspace</kbd> hapus · <kbd>Esc</kbd> hapus semua
            </p>
          )}
        </section>

        <aside className="side">
          <div className="total-box">
            <span>Total belanja · {summary.itemCount} barang</span>
            <strong data-testid="total">{formatRupiah(summary.total)}</strong>
          </div>
          <button type="button" className="btn btn-green btn-pay" onClick={openPayment}>
            <kbd>F8</kbd> BAYAR
          </button>
          <button type="button" className="btn btn-grey" onClick={() => setDialog({ kind: 'search', query: '', qty: 1 })}>
            <kbd>F2</kbd> Cari Barang
          </button>
          <button
            type="button"
            className="btn btn-grey"
            disabled={!selected}
            onClick={() => selected && setDialog({ kind: 'qty', key: selected.key })}
          >
            <kbd>F4</kbd> Ubah Jumlah
          </button>
          <button type="button" className="btn btn-grey" onClick={holdCart}>
            <kbd>F6</kbd> {cart.lines.length === 0 && held.length > 0 ? `Lanjutkan (${held.length})` : 'Tahan Dulu'}
          </button>
          <button type="button" className="btn btn-grey" onClick={() => setDialog({ kind: 'priceSearch', query: '' })}>
            <kbd>F9</kbd> Cek Harga
          </button>
          <div className="side-spacer" />
          <button
            type="button"
            className="btn btn-red-line"
            disabled={cart.lines.length === 0}
            onClick={() => setDialog({ kind: 'confirmClear' })}
          >
            <kbd>Esc</kbd> Hapus Semua
          </button>
        </aside>
      </main>

      {dialog.kind === 'search' && (
        <SearchDialog
          title="Cari Barang"
          index={searchIndex}
          initialQuery={dialog.query}
          onClose={closeDialog}
          onChoose={(choice: SearchChoice) => {
            if (!addToCart(choice.product, choice.unitIndex, dialog.qty)) closeDialog();
          }}
        />
      )}
      {dialog.kind === 'priceSearch' && (
        <SearchDialog
          title="Cek Harga: cari barang"
          index={searchIndex}
          initialQuery={dialog.query}
          onClose={closeDialog}
          onChoose={(choice) => setDialog({ kind: 'price', product: choice.product, unitIndex: choice.unitIndex })}
        />
      )}
      {dialog.kind === 'price' && (
        <PriceCheckDialog
          product={dialog.product}
          unitIndex={dialog.unitIndex}
          onClose={closeDialog}
          onAdd={(unitIndex) => {
            addToCart(dialog.product, unitIndex);
            closeDialog();
          }}
        />
      )}
      {dialog.kind === 'cashOut' && shiftId && (
        <CashOutDialog
          backend={backend}
          shiftId={shiftId}
          onClose={closeDialog}
          onDone={(amount, reason) => {
            setNotice({ tone: 'info', text: `Kas keluar ${formatRupiah(amount)} untuk "${reason}" sudah dicatat.` });
            closeDialog();
          }}
        />
      )}
      {dialog.kind === 'confirmClear' && (
        <ConfirmDialog
          title="Kosongkan keranjang?"
          message={`Semua ${summary.itemCount} barang (${formatRupiah(summary.total)}) akan dihapus dari keranjang.`}
          confirmLabel="Ya, kosongkan"
          onClose={closeDialog}
          onConfirm={() => {
            removeWithUndo(emptyCart, 'Keranjang dikosongkan.');
            closeDialog();
          }}
        />
      )}
      {dialog.kind === 'confirmRemove' && removeLineItem && (
        <ConfirmDialog
          title="Hapus barang ini?"
          message={
            <>
              <p>
                <strong>{removeLineItem.product.name}</strong> ({removeLineItem.qty} {removeLineItem.unitName},{' '}
                {formatRupiah(removeLineItem.subtotal)}) akan dihapus dari keranjang.
              </p>
              <p className="confirm-warning">Sisihkan barangnya dari meja supaya tidak ter-scan lagi.</p>
            </>
          }
          confirmLabel="Ya, hapus"
          confirmKeys={REMOVE_KEYS}
          confirmKeyLabel="Backspace"
          onClose={closeDialog}
          onConfirm={() => {
            removeWithUndo(removeLine(cart, removeLineItem.key), `${removeLineItem.product.name} dihapus.`);
            closeDialog();
          }}
        />
      )}
      {dialog.kind === 'confirmQty' && (
        <ConfirmDialog
          title="Jumlahnya sudah benar?"
          message={
            <p>
              <strong>{dialog.product.name}</strong>: {dialog.warning}
            </p>
          }
          confirmLabel={`Ya, masukkan ${dialog.qty} ${dialog.product.units[dialog.unitIndex]!.name}`}
          onClose={closeDialog}
          onConfirm={() => {
            addToCart(dialog.product, dialog.unitIndex, dialog.qty, true);
            closeDialog();
          }}
        />
      )}
      {dialog.kind === 'qty' && qtyLine && (
        <QtyDialog
          productName={qtyLine.product.name}
          unitName={qtyLine.unitName}
          unitContents={qtyLine.product.units[qtyLine.unitIndex]!.contents}
          stock={qtyLine.product.stock}
          initialQty={qtyLine.qty}
          onClose={closeDialog}
          onSave={(qty) => {
            if (qty === 0) removeWithUndo(removeLine(cart, qtyLine.key), `${qtyLine.product.name} dihapus.`);
            else updateCart(setQty(cart, qtyLine.key, qty));
            closeDialog();
          }}
        />
      )}
      {dialog.kind === 'pay' && (
        <PaymentDialog total={summary.total} busy={busy} onClose={closeDialog} onFinish={(payment) => void finishSale(payment)} />
      )}
      {dialog.kind === 'held' && (
        <HeldDialog
          held={held}
          onClose={closeDialog}
          onResume={(id) => {
            const item = held.find((entry) => entry.id === id);
            if (!item) return;
            setHeld(held.filter((entry) => entry.id !== id));
            startNewIfFinished();
            updateCart(item.cart);
            setNotice(null);
            closeDialog();
          }}
        />
      )}
    </div>
  );
}

/** Tanda kiriman ke server di bilah atas. Kasir cukup melihat warna dan angkanya. */
function SyncPill({ state }: { state: SyncState }) {
  const waiting = state.pending > 0 ? `, ${state.pending} menunggu dikirim` : '';
  if (state.kind === 'off') {
    return <span className="status off">● Belum tersambung server</span>;
  }
  if (state.kind === 'offline') {
    return <span className="status offline">● Offline{waiting}</span>;
  }
  if (state.kind === 'error') {
    return (
      <span className="status warn" title={state.message}>
        ● Gagal kirim{waiting}
      </span>
    );
  }
  return <span className="status online">● Online{waiting}</span>;
}
