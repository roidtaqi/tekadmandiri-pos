import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createDemoBackend } from '../backend/demo';
import { DeviceSettingsDialog } from './DeviceSettingsDialog';

async function setup() {
  const backend = createDemoBackend();
  const { users } = await backend.staffStatus();
  const onSaved = vi.fn();
  render(<DeviceSettingsDialog backend={backend} users={users} onSaved={onSaved} onClose={() => undefined} />);
  await waitFor(() => expect(screen.getByLabelText('Printer struk')).toBeEnabled());
  return { backend, onSaved };
}

describe('Pengaturan Alat', () => {
  it('lists Windows printers, tests with the unsaved choice, and saves with the admin PIN', async () => {
    const user = userEvent.setup();
    const { backend, onSaved } = await setup();

    await user.selectOptions(screen.getByLabelText('Printer struk'), 'EPSON TM-U220 Receipt');
    await user.selectOptions(screen.getByLabelText('Lebar struk'), '33');
    await user.click(screen.getByRole('button', { name: 'Cetak Tes' }));
    expect(backend.tests.at(-1)).toEqual({
      kind: 'print',
      devices: { printer: { kind: 'windows', name: 'EPSON TM-U220 Receipt' }, columns: 33, drawer: { kind: 'printer' } },
    });

    await user.selectOptions(screen.getByLabelText('Laci uang'), 'Dicolok ke PC, port COM3');
    await user.click(screen.getByRole('button', { name: 'Buka Laci' }));
    expect(backend.tests.at(-1)?.devices.drawer).toEqual({ kind: 'port', path: 'COM3' });

    // Laci USB yang butuh program pabrik: admin mengisi letak programnya.
    await user.selectOptions(screen.getByLabelText('Laci uang'), 'Laci USB dengan program dari pabriknya');
    await user.type(screen.getByLabelText('Letak program pembuka laci'), 'C:\\Laci\\buka.exe');
    await user.click(screen.getByRole('button', { name: 'Buka Laci' }));
    expect(backend.tests.at(-1)?.devices.drawer).toEqual({ kind: 'program', path: 'C:\\Laci\\buka.exe' });
    await user.selectOptions(screen.getByLabelText('Laci uang'), 'Dicolok ke PC, port COM3');

    await user.clear(screen.getByLabelText('Alamat'));
    await user.type(screen.getByLabelText('Alamat'), 'Jl. Merdeka 1');
    await user.click(screen.getByRole('button', { name: /Simpan/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('PIN');
    expect(onSaved).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('PIN admin'), '1234{Enter}');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onSaved.mock.calls[0]![0]).toMatchObject({ name: 'Tekad Mandiri', address: 'Jl. Merdeka 1', width: 33 });
    expect((await backend.deviceSettings()).devices.drawer).toEqual({ kind: 'port', path: 'COM3' });
  });

  it('refuses a cashier PIN', async () => {
    const user = userEvent.setup();
    const { onSaved } = await setup();
    await user.type(screen.getByLabelText('PIN admin'), '1111{Enter}');
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('scanner test: fast keys plus Enter = ready, and Enter does not save the form', async () => {
    const { onSaved } = await setup();
    const field = screen.getByLabelText('Tes scanner');
    const now = vi.spyOn(performance, 'now');
    let t = 1000;
    for (const ch of '8991002101111') {
      now.mockReturnValue((t += 5));
      fireEvent.keyDown(field, { key: ch });
      fireEvent.change(field, { target: { value: (field as HTMLInputElement).value + ch } });
    }
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByRole('status')).toHaveTextContent('Scanner siap. Terbaca 8991002101111 (13 angka)');
    expect(onSaved).not.toHaveBeenCalled();
    now.mockRestore();
  });

  it('scanner test: warns when the scanner sends no Enter', async () => {
    await setup();
    vi.useFakeTimers();
    const field = screen.getByLabelText('Tes scanner');
    for (const ch of '899100') fireEvent.keyDown(field, { key: ch });
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('status')).toHaveTextContent('tidak mengirim Enter');
    vi.useRealTimers();
  });
});
