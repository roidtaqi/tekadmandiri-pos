import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './demo';

describe('demo akun dan shift (sama dengan aturan Rust)', () => {
  it('runs a full shift with a blind close', async () => {
    const backend = createDemoBackend(undefined, { seedUsers: false });
    expect((await backend.staffStatus()).hasAdmin).toBe(false);
    const admin = await backend.createFirstAdmin('Bu Admin', '123456');
    const siti = await backend.addUser({ adminId: admin.id, adminPin: '123456', name: 'Siti', pin: '1111', role: 'KASIR' });
    await expect(backend.verifyPin(siti.id, '0000')).rejects.toThrow('PIN salah');

    const shift = await backend.openShift({ cashierId: siti.id, pin: '1111', counted: 100_000 });
    await backend.saveSale({
      id: 's1',
      shiftId: shift.id,
      createdAt: '2026-12-10T02:00:00Z',
      cashierId: siti.id,
      cashierName: 'Siti',
      items: [],
      total: 37_500,
      payments: [{ method: 'CASH', amount: 37_500 }],
      cashReceived: 50_000,
      change: 12_500,
    });
    await backend.addCashMovement({ shiftId: shift.id, direction: 'OUT', amount: 7_500, reason: 'beli galon' });
    expect((await backend.shiftSummary(shift.id)).expectedCash).toBe(130_000);

    await expect(backend.closeShift({ shiftId: shift.id, notes: { '100000': 1 }, leftInDrawer: 0 })).rejects.toThrow('alasan');
    await expect(
      backend.closeShift({ shiftId: shift.id, notes: { '100000': 1 }, leftInDrawer: 0, reason: 'hilang' }),
    ).rejects.toThrow('PIN');
    const closed = await backend.closeShift({
      shiftId: shift.id,
      notes: { '100000': 1, '20000': 1, '5000': 2 },
      leftInDrawer: 100_000,
      reason: 'kembalian kurang',
    });
    expect(closed.difference).toBe(0);
    expect((await backend.staffStatus()).previousDrawer).toBe(100_000);
    await expect(backend.openShift({ cashierId: siti.id, pin: '1111', counted: 90_000 })).rejects.toThrow('alasan');
  });
});
