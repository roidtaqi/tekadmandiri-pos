import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { createDemoBackend, demoProducts } from './backend/demo';

const INDOMIE = '089686010947';

describe('alur masuk, jualan, dan tutup shift', () => {
  it('first run: create admin, add cashier, open shift, sell, cash out, close shift', async () => {
    const backend = createDemoBackend(demoProducts, { seedUsers: false });
    const user = userEvent.setup();
    render(<App backend={backend} />);

    // 1. Buat admin pertama (PC kasir pertama toko, bukan sambung dengan kode).
    await screen.findByText('Selamat datang');
    await user.click(screen.getByRole('button', { name: /PC kasir pertama/ }));
    await user.type(screen.getByLabelText('Nama admin'), 'Bu Rina');
    await user.type(screen.getByLabelText('PIN admin'), '9876');
    await user.type(screen.getByLabelText('Ulangi PIN'), '9876{Enter}');

    // 2. Admin menambah kasir.
    await user.click(await screen.findByRole('button', { name: 'Tambah Kasir' }));
    const add = screen.getByRole('dialog');
    await user.type(within(add).getByLabelText(/Nama/), 'Siti');
    await user.type(within(add).getByLabelText('PIN kasir baru'), '1111');
    await user.type(within(add).getByLabelText('Ulangi PIN kasir baru'), '1111');
    await user.type(within(add).getByLabelText('PIN admin'), '9876{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // 3. Siti buka shift dengan modal Rp200.000 (shift pertama, tanpa pembanding).
    await user.click(screen.getByRole('button', { name: /Siti/ }));
    await user.type(screen.getByLabelText('PIN'), '1111');
    await user.type(screen.getByLabelText('Uang di laci'), '200000{Enter}');

    // 4. Jual 1 Indomie tunai uang pas.
    const scan = await screen.findByLabelText('Scan barcode');
    await user.type(scan, `${INDOMIE}{Enter}`);
    await user.keyboard('{F8}');
    const pay = await screen.findByRole('dialog', { name: 'Bayar' });
    await user.type(within(pay).getByRole('textbox'), '3500{Enter}');
    await screen.findByTestId('finished');
    expect(backend.sales[0]?.shiftId).toBeTruthy();

    // 5. Kas keluar Rp10.000 beli galon (F7).
    await waitFor(() => expect(scan).toHaveFocus());
    await user.keyboard('{F7}');
    const out = screen.getByRole('dialog', { name: 'Kas Keluar' });
    await user.type(within(out).getByLabelText('Jumlah uang keluar'), '10000');
    await user.click(within(out).getByRole('button', { name: 'Beli galon' }));
    await user.keyboard('{Enter}');
    await screen.findByText(/Kas keluar Rp10.000/);

    // 6. Tutup shift: hitung buta Rp150.000, seharusnya Rp193.500 -> kurang > Rp20.000.
    await user.keyboard('{F10}');
    await user.type(await screen.findByLabelText('Jumlah Rp100.000'), '1');
    await user.type(screen.getByLabelText('Jumlah Rp50.000'), '1{Enter}');
    // Belum cocok: diminta hitung ulang dulu, tanpa melihat selisihnya.
    expect(await screen.findByTestId('recount')).toHaveTextContent('Hitung ulang');
    expect(screen.queryByTestId('difference')).not.toBeInTheDocument();
    expect(screen.getByTestId('counted')).toHaveTextContent('Rp0');
    await user.type(screen.getByLabelText('Jumlah Rp100.000'), '1');
    await user.type(screen.getByLabelText('Jumlah Rp50.000'), '1{Enter}');
    const diff = await screen.findByTestId('difference');
    expect(diff).toHaveTextContent('Uang kurang');
    expect(diff).toHaveTextContent('Rp43.500');
    await user.type(screen.getByLabelText(/Alasan selisih/), 'salah kembalian');
    await user.type(screen.getByLabelText('PIN admin'), '9876');
    await user.type(screen.getByLabelText('Uang ditinggal di laci'), '100000{Enter}');
    expect(await screen.findByText('Disetor ke pemilik')).toBeInTheDocument();
    await user.keyboard('{Enter}');

    // 7. Kembali ke layar masuk; shift berikutnya dibandingkan dengan Rp100.000.
    await user.click(await screen.findByRole('button', { name: /Siti/ }));
    await user.type(screen.getByLabelText('PIN'), '1111');
    await user.type(screen.getByLabelText('Uang di laci'), '90000{Enter}');
    // Belum cocok: hitung ulang dulu tanpa melihat selisihnya.
    expect(await screen.findByTestId('recount')).toHaveTextContent('Hitung ulang');
    expect(screen.queryByLabelText('Alasan selisih')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Uang di laci'), '90000{Enter}');
    expect(await screen.findByLabelText('Alasan selisih')).toBeInTheDocument();
    expect(screen.getByText(/kurang/)).toHaveTextContent('Rp10.000');
  });

  it('refuses to close the shift while the cart has items', async () => {
    const backend = createDemoBackend();
    const user = userEvent.setup();
    render(<App backend={backend} />);
    await user.click(await screen.findByRole('button', { name: /Siti/ }));
    await user.type(screen.getByLabelText('PIN'), '1111');
    await user.type(screen.getByLabelText('Uang di laci'), '100000{Enter}');
    const scan = await screen.findByLabelText('Scan barcode');
    await user.type(scan, `${INDOMIE}{Enter}`);
    await user.keyboard('{F10}');
    expect(await screen.findByText(/Selesaikan atau hapus dulu sebelum tutup shift/)).toBeInTheDocument();
    expect(screen.queryByText(/Tutup Shift Siti/)).not.toBeInTheDocument();
  });

  it('resumes an open shift with only that cashier PIN', async () => {
    const backend = createDemoBackend();
    await backend.openShift({
      cashierId: 'demo-siti',
      pin: '1111',
      counted: 50000,
    });
    const user = userEvent.setup();
    render(<App backend={backend} />);
    expect(await screen.findByText('Lanjutkan shift Siti')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Admin/ })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('PIN'), '0000{Enter}');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('PIN'));
    await user.type(screen.getByLabelText('PIN'), '1111{Enter}');
    expect(await screen.findByLabelText('Scan barcode')).toBeInTheDocument();
  });
});

describe('layar masuk tanpa mouse', () => {
  it('chooses the name with arrows, Enter moves from PIN to drawer cash', async () => {
    const user = userEvent.setup();
    render(<App backend={createDemoBackend()} />);
    const pin = await screen.findByLabelText('PIN');
    expect(pin).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('button', { name: /Siti/ })).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('1111{Enter}');
    expect(screen.getByLabelText('Uang di laci')).toHaveFocus();
    await user.keyboard('100000{Enter}');
    expect(await screen.findByLabelText('Scan barcode')).toBeInTheDocument();
  });
});

describe('PC kasir baru', () => {
  it('connects with a 6-digit code and goes straight to the login screen', async () => {
    const backend = createDemoBackend(demoProducts, { seedUsers: false });
    const users = [
      { id: 'a1', name: 'Bu Rina', role: 'ADMIN', pinHash: 'demo:9876', isActive: true, createdAt: '2026-12-10T00:00:00Z' },
      { id: 'k1', name: 'Siti', role: 'KASIR', pinHash: 'demo:1111', isActive: true, createdAt: '2026-12-10T00:00:00Z' },
    ];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      const body = url.endsWith('/api/kasir/pasang') ? { deviceKey: 'kunci', pcNumber: 2, users } : { products: [], users: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const user = userEvent.setup();
    render(<App backend={backend} />);
    const code = await screen.findByLabelText('Kode sambung');
    expect(code).toHaveFocus();
    // Tanpa alamat bawaan, admin mengisi alamat server sekali.
    await user.type(code, '123456');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByLabelText('Alamat server')).toHaveFocus();
    await user.keyboard('https://pos.contoh.id{Enter}');
    expect(await screen.findByRole('button', { name: /Siti/ })).toBeInTheDocument();
    expect(await backend.syncSettings()).toEqual({ serverUrl: 'https://pos.contoh.id', deviceKey: 'kunci' });
    fetchMock.mockRestore();
  });
});

describe('Pengaturan Server', () => {
  it('only shows the button when an admin name is chosen', async () => {
    const user = userEvent.setup();
    render(<App backend={createDemoBackend()} />);
    await user.click(await screen.findByRole('button', { name: /Siti/ }));
    expect(screen.queryByRole('button', { name: 'Pengaturan Server' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^AAdmin/ }));
    await user.click(screen.getByRole('button', { name: 'Pengaturan Server' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
