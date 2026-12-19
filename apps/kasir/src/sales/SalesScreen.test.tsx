import { receiptToText, type Product } from '@tm/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createDemoBackend, demoProducts, demoStore } from '../backend/demo';
import { SalesScreen } from './SalesScreen';

const INDOMIE = '089686010947';
const INDOMIE_DUS = '189686010944';
const AQUA = '8886008101053';

const UNPRICED: Product = {
  id: 'p-tanpa-harga',
  code: '8990000000999',
  name: 'Sabun Tanpa Harga',
  stock: 0,
  isActive: true,
  units: [{ name: 'PCS', contents: 1, tiers: [] }],
};

function setup(catalog: Product[] = demoProducts) {
  const backend = createDemoBackend();
  const user = userEvent.setup();
  render(
    <SalesScreen
      backend={backend}
      catalog={catalog}
      store={demoStore}
      cashier={{ id: 'k1', name: 'Siti' }}
      now={() => new Date(2026, 11, 10, 9, 0)}
    />,
  );
  const scan = screen.getByLabelText('Scan barcode');
  const scanCode = (code: string) => user.type(scan, `${code}{Enter}`);
  return { backend, user, scan, scanCode };
}

describe('layar penjualan', () => {
  it('starts with the scan field focused', () => {
    const { scan } = setup();
    expect(scan).toHaveFocus();
    expect(screen.getByText('Keranjang kosong')).toBeInTheDocument();
  });

  it('adds scanned items, merges repeats and shows the total', async () => {
    const { scanCode } = setup();
    await scanCode(INDOMIE);
    await scanCode(INDOMIE);
    await scanCode(AQUA);
    const lines = screen.getAllByTestId('cart-line');
    expect(lines).toHaveLength(2);
    expect(within(lines[0]!).getByText('2 PCS')).toBeInTheDocument();
    expect(screen.getByTestId('total')).toHaveTextContent('Rp11.000');
  });

  it('shows products without a price but keeps them out of the cart', async () => {
    const { user, scanCode } = setup([...demoProducts, UNPRICED]);
    await scanCode(UNPRICED.code);
    expect(screen.getByText(/Sabun Tanpa Harga \(PCS\) belum punya harga/)).toBeInTheDocument();
    expect(screen.getByText('Keranjang kosong')).toBeInTheDocument();

    // Tetap muncul di pencarian dengan tanda "Belum ada harga", tapi Enter tidak memasukkannya.
    await scanCode('sabun tanpa');
    const search = await screen.findByRole('dialog', { name: 'Cari Barang' });
    const row = within(search).getByRole('option', { name: /Sabun Tanpa Harga/ });
    expect(row).toHaveTextContent('Belum ada harga');
    expect(row).toHaveClass('no-price');
    await user.keyboard('{Enter}');
    expect(screen.getByText('Keranjang kosong')).toBeInTheDocument();
  });

  it('switches to the wholesale price automatically', async () => {
    const { user, scanCode } = setup();
    await scanCode(INDOMIE);
    await user.click(screen.getByLabelText('Jumlah Indomie Goreng 85g'));
    const qty = within(screen.getByRole('dialog', { name: 'Ubah Jumlah' })).getByRole('textbox');
    await user.clear(qty);
    await user.type(qty, '12{Enter}');
    expect(screen.getByText('Harga grosir')).toBeInTheDocument();
    expect(screen.getByTestId('total')).toHaveTextContent('Rp39.600');
  });

  it('scans a carton barcode as its own unit', async () => {
    const { scanCode } = setup();
    await scanCode(INDOMIE_DUS);
    expect(screen.getByText('1 DUS')).toBeInTheDocument();
    expect(screen.getByTestId('total')).toHaveTextContent('Rp150.000');
  });

  it('explains an unknown barcode with a way out', async () => {
    const { scanCode } = setup();
    await scanCode('999');
    expect(screen.getByRole('alert')).toHaveTextContent('Barcode 999 tidak ditemukan. Tekan F2 untuk cari berdasarkan nama.');
  });

  it('opens search when a name is typed in the scan field', async () => {
    const { user, scanCode } = setup();
    await scanCode('gula');
    const dialog = screen.getByRole('dialog', { name: 'Cari Barang' });
    expect(within(dialog).getByText('Gulaku Gula Pasir 1kg')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('total')).toHaveTextContent('Rp18.500');
  });

  it('removes an item and changes quantity with + and -', async () => {
    const { user, scanCode } = setup();
    await scanCode(AQUA);
    await user.click(screen.getByLabelText('Tambah Aqua Botol 600ml'));
    expect(screen.getByTestId('total')).toHaveTextContent('Rp8.000');
    await user.click(screen.getByLabelText('Hapus Aqua Botol 600ml'));
    await user.click(screen.getByRole('button', { name: /Ya, hapus/ }));
    expect(screen.queryAllByTestId('cart-line')).toHaveLength(0);
  });

  it('pays cash with F8, shows change, saves, prints and opens the drawer', async () => {
    const { backend, user, scanCode } = setup();
    await scanCode(INDOMIE);
    await scanCode(AQUA);
    await user.keyboard('{F8}');
    const dialog = screen.getByRole('dialog', { name: 'Bayar' });
    await user.click(within(dialog).getByRole('button', { name: 'Rp10.000' }));
    expect(within(dialog).getByTestId('change')).toHaveTextContent('Rp2.500');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(backend.printed).toHaveLength(1));
    expect(screen.getByTestId('finished')).toHaveTextContent('Rp2.500');
    expect(backend.sales[0]).toMatchObject({ total: 7_500, cashReceived: 10_000, change: 2_500, cashierName: 'Siti' });
    expect(backend.printed[0]!.openDrawer).toBe(true);
    expect(receiptToText(backend.printed[0]!.lines)).toContain('Kembali                    2.500');
    await waitFor(() => expect(screen.getByLabelText('Scan barcode')).toHaveFocus());
  });

  it('pays QRIS without opening the drawer', async () => {
    const { backend, user, scanCode } = setup();
    await scanCode(AQUA);
    await user.keyboard('{F8}');
    await user.click(screen.getByRole('button', { name: 'QRIS' }));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(backend.printed).toHaveLength(1));
    expect(backend.sales[0]!.payments).toEqual([{ method: 'QRIS', amount: 4_000 }]);
    expect(backend.printed[0]!.openDrawer).toBe(false);
  });

  it('splits short cash with QRIS', async () => {
    const { backend, user, scanCode } = setup();
    await scanCode(INDOMIE_DUS);
    await user.keyboard('{F8}');
    await user.type(screen.getByLabelText('Uang diterima'), '100000');
    const finish = screen.getByRole('button', { name: /Selesai/ });
    expect(finish).toBeDisabled();
    await user.click(within(screen.getByText(/Uang kurang/).parentElement!).getByRole('button', { name: 'QRIS' }));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(backend.sales).toHaveLength(1));
    expect(backend.sales[0]!.payments).toEqual([
      { method: 'CASH', amount: 100_000 },
      { method: 'QRIS', amount: 50_000 },
    ]);
  });

  it('holds a cart and resumes it with F6', async () => {
    const { user, scanCode } = setup();
    await scanCode(AQUA);
    await user.keyboard('{F6}');
    expect(screen.getByText('Keranjang kosong')).toBeInTheDocument();
    await user.keyboard('{F6}');
    await user.click(screen.getByRole('button', { name: 'Lanjutkan belanjaan nomor 1' }));
    expect(screen.getByTestId('total')).toHaveTextContent('Rp4.000');
  });

  it('shows item names and the full list of the chosen held cart', async () => {
    const { user, scanCode } = setup();
    await scanCode(AQUA);
    await user.keyboard('{F6}');
    await scanCode(INDOMIE);
    await scanCode(INDOMIE_DUS);
    await scanCode(AQUA);
    await user.keyboard('{F6}');
    await user.keyboard('{F6}');
    const dialog = screen.getByRole('dialog', { name: 'Transaksi Ditahan' });
    const second = within(dialog).getByRole('button', { name: 'Lanjutkan belanjaan nomor 2' });
    expect(second).toHaveTextContent('3 jenis barang');
    expect(second).toHaveTextContent('Indomie Goreng');
    const detail = () => within(dialog).getByRole('region', { name: /Isi belanjaan nomor/ });
    expect(detail()).toHaveAccessibleName('Isi belanjaan nomor 1');
    await user.keyboard('2');
    expect(second).toHaveFocus();
    expect(detail()).toHaveAccessibleName('Isi belanjaan nomor 2');
    expect(within(detail()).getByText('1 DUS')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('cart-line')).toHaveLength(3);
  });

  it('checks a price with F9 without adding to the cart', async () => {
    const { user } = setup();
    await user.keyboard('{F9}');
    await user.keyboard('indomie{Enter}');
    const dialog = screen.getByRole('dialog', { name: 'Cek Harga' });
    expect(within(dialog).getByText('12 atau lebih')).toBeInTheDocument();
    expect(within(dialog).getByText('Rp3.300')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByText('Keranjang kosong')).toBeInTheDocument();
  });

  it('adds the checked item with Enter, using the unit chosen in search', async () => {
    const { user } = setup();
    await user.keyboard('{F9}');
    await user.keyboard('indomie{Enter}');
    const dialog = screen.getByRole('dialog', { name: 'Cek Harga' });
    expect(within(dialog).getByRole('button', { name: 'Masukkan PCS' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(dialog).getByRole('button', { name: 'Masukkan DUS' })).toHaveFocus();
    await user.keyboard('{ArrowUp}{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('cart-line')).toHaveLength(1);
    await waitFor(() => expect(screen.getByLabelText('Scan barcode')).toHaveFocus());
  });

  it('refuses to pay an empty cart', async () => {
    const { user } = setup();
    await user.keyboard('{F8}');
    expect(screen.getByRole('alert')).toHaveTextContent('Keranjang masih kosong');
  });

  it('saves only once when Enter is pressed twice quickly', async () => {
    const { backend, user, scanCode } = setup();
    await scanCode(AQUA);
    await user.keyboard('{F8}');
    await user.type(screen.getByLabelText('Uang diterima'), '5000');
    const form = screen.getByRole('button', { name: /Selesai/ }).closest('form')!;
    // Dua kali submit sebelum layar sempat diperbarui (Enter ditekan sangat cepat).
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    await waitFor(() => expect(backend.printed).toHaveLength(1));
    expect(backend.sales).toHaveLength(1);
  });

  it('asks before emptying the cart, with No as the default', async () => {
    const { user, scanCode } = setup();
    await scanCode(AQUA);
    await user.click(screen.getByRole('button', { name: /Hapus Semua/ }));
    const dialog = screen.getByRole('dialog', { name: 'Kosongkan keranjang?' });
    expect(within(dialog).getByRole('button', { name: /Tidak/ })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /Hapus Semua/ }));
    await user.click(screen.getByRole('button', { name: /Ya, kosongkan/ }));
    expect(screen.queryAllByTestId('cart-line')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: /Batalkan/ }));
    expect(screen.getAllByTestId('cart-line')).toHaveLength(1);
  });

  it('undoes a removed item with Ctrl+Z', async () => {
    const { user, scanCode } = setup();
    await scanCode(AQUA);
    await scanCode(INDOMIE);
    await user.click(screen.getByLabelText('Hapus Aqua Botol 600ml'));
    await user.keyboard('y');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Aqua Botol 600ml dihapus.');
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(2);
  });

  it('does not delete an item while the cashier is typing in the scan field', async () => {
    const { user, scan, scanCode } = setup();
    await scanCode(AQUA);
    await user.type(scan, '123');
    await user.keyboard('{Delete}');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(1);
    await user.clear(scan);
    await user.keyboard('{Delete}');
    await user.keyboard('{Delete}');
    expect(screen.queryAllByTestId('cart-line')).toHaveLength(0);
  });

  it('asks again for a large quantity', async () => {
    const { user, scanCode } = setup();
    await scanCode(AQUA);
    await user.click(screen.getByLabelText('Jumlah Aqua Botol 600ml'));
    const dialog = screen.getByRole('dialog', { name: 'Ubah Jumlah' });
    const qty = within(dialog).getByRole('textbox');
    await user.clear(qty);
    await user.type(qty, '1000{Enter}');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Jumlah 1000 PCS cukup banyak. Stok tercatat hanya 100 PCS.');
    expect(screen.getByTestId('total')).toHaveTextContent('Rp4.000');
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('total')).toHaveTextContent('Rp4.000.000');
  });

  it('asks again when the change is suspiciously large', async () => {
    const { backend, user, scanCode } = setup();
    await scanCode(INDOMIE);
    await scanCode(AQUA);
    await user.keyboard('{F8}');
    await user.type(screen.getByLabelText('Uang diterima'), '500000');
    expect(screen.getByRole('alert')).toHaveTextContent('Periksa lagi uang yang diterima');
    await user.keyboard('{Enter}');
    expect(backend.sales).toHaveLength(0);
    expect(screen.getByRole('button', { name: /Ya, uang Rp500.000 benar/ })).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(backend.sales).toHaveLength(1));
    expect(backend.sales[0]!.change).toBe(492_500);
  });
});

describe('tanpa mouse: tombol panah', () => {
  it('picks quick cash with up/down and pays with Enter', async () => {
    const { backend, user, scanCode } = setup();
    await scanCode(INDOMIE);
    await scanCode(AQUA);
    await user.keyboard('{F8}');
    const dialog = screen.getByRole('dialog', { name: 'Bayar' });
    const cash = within(dialog).getByLabelText('Uang diterima');
    expect(cash).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(cash).toHaveValue('7.500');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(cash).toHaveValue('9.000');
    await user.keyboard('{ArrowUp}');
    expect(cash).toHaveValue('8.000');
    expect(within(dialog).getByTestId('change')).toHaveTextContent('Rp500');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(backend.sales).toHaveLength(1));
    expect(backend.sales[0]).toMatchObject({ cashReceived: 8_000, change: 500 });
  });

  it('switches payment method with left/right', async () => {
    const { backend, user, scanCode } = setup();
    await scanCode(INDOMIE);
    await user.keyboard('{F8}');
    const dialog = screen.getByRole('dialog', { name: 'Bayar' });
    await user.keyboard('{ArrowRight}');
    expect(within(dialog).getByRole('button', { name: 'QRIS' })).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{ArrowRight}');
    expect(within(dialog).getByRole('button', { name: 'Transfer' })).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(within(dialog).getByRole('button', { name: 'Tunai' })).toHaveAttribute('aria-pressed', 'true');
    // Uang tunai kurang: kiri/kanan memilih cara bayar sisanya.
    await user.type(within(dialog).getByLabelText('Uang diterima'), '2000');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByText(/QRIS toko/)).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(backend.sales).toHaveLength(1));
  });

  it('moves between Tidak and Hapus in the confirm dialog with left/right', async () => {
    const { user, scanCode } = setup();
    await scanCode(INDOMIE);
    await user.click(screen.getByRole('button', { name: /Hapus Semua/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /Tidak/ })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    await user.keyboard('{Enter}');
    expect(screen.getByText('Keranjang kosong')).toBeInTheDocument();
  });

  it('Backspace asks first, then a second Backspace removes the selected item', async () => {
    const { user, scanCode } = setup();
    await scanCode(INDOMIE);
    await scanCode(AQUA);
    await user.keyboard('{Backspace}');
    const dialog = screen.getByRole('dialog', { name: 'Hapus barang ini?' });
    expect(dialog).toHaveTextContent('Aqua Botol 600ml');
    expect(dialog).toHaveTextContent('supaya tidak ter-scan lagi');
    // Enter tanpa sengaja (misalnya dari scanner) tidak menghapus.
    expect(within(dialog).getByRole('button', { name: /Tidak/ })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(2);

    await user.keyboard('{Backspace}');
    await user.keyboard('{Backspace}');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(1);
    expect(screen.getByText('Indomie Goreng 85g')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Scan barcode')).toHaveFocus());
  });

  it('cancels the remove warning with Esc or T', async () => {
    const { user, scanCode } = setup();
    await scanCode(AQUA);
    await user.keyboard('{Backspace}');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.keyboard('{Backspace}');
    await user.keyboard('t');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('cart-line')).toHaveLength(1);
  });

  it('Backspace in the scan field only edits the text', async () => {
    const { user, scan, scanCode } = setup();
    await scanCode(AQUA);
    await user.type(scan, '12{Backspace}');
    expect(scan).toHaveValue('1');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Esc clears the scan field first, then asks to empty the cart; Y confirms', async () => {
    const { user, scan, scanCode } = setup();
    await scanCode(INDOMIE);
    await scanCode(AQUA);
    await user.type(scan, 'abc');
    await user.keyboard('{Escape}');
    expect(scan).toHaveValue('');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Kosongkan keranjang?' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(2);

    await user.keyboard('{Escape}');
    await user.keyboard('y');
    expect(screen.queryAllByTestId('cart-line')).toHaveLength(0);
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(2);
  });

  it('numpad + and - change the selected item, even while text is in the scan field', async () => {
    const { user, scan, scanCode } = setup();
    await scanCode(INDOMIE);
    await scanCode(AQUA);
    await user.keyboard('{ArrowUp}');
    fireEvent.keyDown(window, { key: '+', code: 'NumpadAdd' });
    fireEvent.keyDown(window, { key: '+', code: 'NumpadAdd' });
    let lines = screen.getAllByTestId('cart-line');
    expect(within(lines[0]!).getByText('3 PCS')).toBeInTheDocument();
    expect(within(lines[1]!).getByText('1 PCS')).toBeInTheDocument();

    await user.type(scan, '12');
    fireEvent.keyDown(window, { key: '-', code: 'NumpadSubtract' });
    lines = screen.getAllByTestId('cart-line');
    expect(within(lines[0]!).getByText('2 PCS')).toBeInTheDocument();
    expect(scan).toHaveValue('12');
  });

  it('asks before - removes the last piece of an item', async () => {
    const { user, scanCode } = setup();
    await scanCode(AQUA);
    fireEvent.keyDown(window, { key: '-', code: 'NumpadSubtract' });
    expect(screen.getByRole('dialog', { name: 'Hapus barang ini?' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getAllByTestId('cart-line')).toHaveLength(1);
    await user.click(screen.getByLabelText('Kurangi Aqua Botol 600ml'));
    await user.keyboard('y');
    expect(screen.queryAllByTestId('cart-line')).toHaveLength(0);
  });

  it('adds a typed quantity before the scan with *', async () => {
    const { user, scan } = setup();
    await user.type(scan, '12*');
    expect(screen.getByTestId('pending-qty')).toHaveTextContent('Jumlah 12');
    await user.type(scan, `${INDOMIE}{Enter}`);
    const line = screen.getByTestId('cart-line');
    expect(within(line).getByText('12 PCS')).toBeInTheDocument();
    // 12 PCS memakai harga grosir Rp3.300.
    expect(screen.getByTestId('total')).toHaveTextContent('Rp39.600');
  });

  it('uses the typed quantity when a name is searched', async () => {
    const { user, scan } = setup();
    await user.type(scan, '3*aqua{Enter}');
    await user.keyboard('{Enter}');
    expect(within(screen.getByTestId('cart-line')).getByText('3 PCS')).toBeInTheDocument();
  });

  it('asks before adding a large typed quantity', async () => {
    const { user, scan } = setup();
    await user.type(scan, `60*${AQUA}{Enter}`);
    const dialog = screen.getByRole('dialog', { name: 'Jumlahnya sudah benar?' });
    expect(dialog).toHaveTextContent('60 PCS');
    await user.keyboard('{Enter}');
    expect(screen.getByText('Keranjang kosong')).toBeInTheDocument();
    await user.type(scan, `60*${AQUA}{Enter}`);
    await user.keyboard('y');
    expect(within(screen.getByTestId('cart-line')).getByText('60 PCS')).toBeInTheDocument();
  });

  it('reprints the last receipt with F3, marked and without opening the drawer', async () => {
    const { backend, user, scanCode } = setup();
    await user.keyboard('{F3}');
    expect(screen.getByRole('alert')).toHaveTextContent('Belum ada transaksi');
    await scanCode(AQUA);
    await user.keyboard('{F8}');
    await user.type(screen.getByLabelText('Uang diterima'), '5000{Enter}');
    await waitFor(() => expect(backend.printed).toHaveLength(1));
    expect(receiptToText(backend.printed[0]!.lines)).not.toContain('CETAK ULANG');
    await waitFor(() => expect(screen.getByLabelText('Scan barcode')).toHaveFocus());
    await user.keyboard('{F3}');
    await waitFor(() => expect(backend.printed).toHaveLength(2));
    expect(receiptToText(backend.printed[1]!.lines)).toContain('CETAK ULANG');
    expect(backend.printed[1]!.openDrawer).toBe(false);
  });
});
