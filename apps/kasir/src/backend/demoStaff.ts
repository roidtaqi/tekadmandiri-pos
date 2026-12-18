import { checkCash, checkOpening, countTotal, isValidPin } from '@tm/core';
import type { KasirBackend, SaleRecord, Shift, StaffUser } from './types';

type StaffApi = Pick<
  KasirBackend,
  | 'staffStatus'
  | 'createFirstAdmin'
  | 'addUser'
  | 'verifyPin'
  | 'openShift'
  | 'shiftSummary'
  | 'addCashMovement'
  | 'closeShift'
  | 'mergeUsers'
>;

interface DemoUser extends StaffUser {
  pin: string;
}

/**
 * Versi demo (browser, tanpa Rust) dari akun dan shift, dengan aturan yang
 * sama seperti src-tauri/src/staff.rs. PIN disimpan polos karena hanya demo.
 */
export function createDemoStaff(sales: SaleRecord[], options: { seedUsers?: boolean } = {}): StaffApi {
  const users: DemoUser[] = options.seedUsers
    ? [
        { id: 'demo-admin', name: 'Admin', role: 'ADMIN', pin: '1234' },
        { id: 'demo-siti', name: 'Siti', role: 'KASIR', pin: '1111' },
      ]
    : [];
  const shifts: (Shift & { closed?: boolean; leftInDrawer?: number })[] = [];
  const movements: { shiftId: string; direction: 'IN' | 'OUT'; amount: number }[] = [];

  const open = () => shifts.find((s) => !s.closed) ?? null;
  const previousDrawer = () => [...shifts].reverse().find((s) => s.closed)?.leftInDrawer ?? null;
  const publicUser = ({ id, name, role }: DemoUser): StaffUser => ({ id, name, role });

  const verify = async (userId: string, pin: string) => {
    const user = users.find((u) => u.id === userId);
    if (!user) throw new Error('Akun tidak ditemukan.');
    if (user.pin !== pin) throw new Error('PIN salah. Coba lagi.');
    return publicUser(user);
  };

  const insert = (name: string, pin: string, role: StaffUser['role']) => {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Nama harus diisi, paling panjang 30 huruf.');
    if (!isValidPin(pin)) throw new Error('PIN harus 4 sampai 6 angka.');
    if (users.some((u) => u.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`Nama "${trimmed}" sudah dipakai. Pakai nama lain.`);
    }
    const user: DemoUser = { id: crypto.randomUUID(), name: trimmed, role, pin };
    users.push(user);
    return publicUser(user);
  };

  const summary = async (shiftId: string) => {
    const shift = shifts.find((s) => s.id === shiftId);
    if (!shift) throw new Error('Shift tidak ditemukan.');
    const shiftSales = sales.filter((s) => s.shiftId === shiftId);
    const cashSales = shiftSales.reduce(
      (sum, s) => sum + s.payments.filter((p) => p.method === 'CASH').reduce((a, p) => a + p.amount, 0),
      0,
    );
    const sumOf = (direction: 'IN' | 'OUT') =>
      movements.filter((m) => m.shiftId === shiftId && m.direction === direction).reduce((a, m) => a + m.amount, 0);
    const cashIn = sumOf('IN');
    const cashOut = sumOf('OUT');
    return {
      shiftId,
      openingCounted: shift.openingCounted,
      cashSales,
      cashIn,
      cashOut,
      expectedCash: shift.openingCounted + cashSales + cashIn - cashOut,
      transactions: shiftSales.length,
    };
  };

  return {
    // Di demo, "hash PIN" dari server berbentuk demo:<PIN>.
    async mergeUsers(remote) {
      let changed = 0;
      for (const r of remote) {
        const pin = r.pinHash.startsWith('demo:') ? r.pinHash.slice(5) : null;
        if (!pin || !r.isActive || users.some((u) => u.id === r.id)) continue;
        if (users.some((u) => u.name.toLowerCase() === r.name.toLowerCase())) continue;
        users.push({ id: r.id, name: r.name, role: r.role, pin });
        changed++;
      }
      return changed;
    },
    async staffStatus() {
      return {
        hasAdmin: users.some((u) => u.role === 'ADMIN'),
        users: users.map(publicUser),
        currentShift: open(),
        previousDrawer: previousDrawer(),
      };
    },
    async createFirstAdmin(name, pin) {
      if (users.some((u) => u.role === 'ADMIN')) throw new Error('Admin sudah ada.');
      return insert(name, pin, 'ADMIN');
    },
    async addUser({ adminId, adminPin, name, pin, role }) {
      if ((await verify(adminId, adminPin)).role !== 'ADMIN') throw new Error('Butuh PIN admin.');
      return insert(name, pin, role);
    },
    verifyPin: verify,
    async openShift({ cashierId, pin, counted, reason }) {
      const cashier = await verify(cashierId, pin);
      const current = open();
      if (current) throw new Error(`Shift ${current.cashierName} masih terbuka. Tutup dulu shift itu.`);
      if (checkOpening(counted, previousDrawer()).needsReason && !reason?.trim()) {
        throw new Error('Uang di laci beda dengan saat shift sebelumnya ditutup. Tulis alasannya.');
      }
      const shift: Shift = {
        id: crypto.randomUUID(),
        cashierId: cashier.id,
        cashierName: cashier.name,
        openedAt: new Date().toISOString(),
        openingCounted: counted,
      };
      shifts.push(shift);
      return shift;
    },
    shiftSummary: summary,
    async addCashMovement({ shiftId, direction, amount, reason }) {
      if (amount <= 0) throw new Error('Jumlah uang harus lebih dari 0.');
      if (!reason.trim()) throw new Error('Tulis alasannya, misalnya: beli galon.');
      if (open()?.id !== shiftId) throw new Error('Shift sudah ditutup.');
      if (direction === 'OUT' && amount > (await summary(shiftId)).expectedCash) {
        throw new Error('Uang keluar lebih besar dari isi laci.');
      }
      movements.push({ shiftId, direction, amount });
    },
    async closeShift({ shiftId, notes, leftInDrawer, reason, approver }) {
      const shift = open();
      if (shift?.id !== shiftId) throw new Error('Shift ini sudah ditutup.');
      const counted = countTotal(notes);
      const expected = (await summary(shiftId)).expectedCash;
      const check = checkCash(counted, expected);
      if (check.needsReason && !reason?.trim()) throw new Error('Ada selisih kas. Tulis alasannya.');
      if (check.needsAdminPin) {
        if (!approver) throw new Error('Selisih lebih dari Rp20.000. Minta admin mengetik PIN.');
        if ((await verify(approver.userId, approver.pin)).role !== 'ADMIN') throw new Error('Butuh PIN admin.');
      }
      if (leftInDrawer < 0 || leftInDrawer > counted) {
        throw new Error('Uang yang ditinggal di laci tidak boleh lebih dari hasil hitungan.');
      }
      shift.closed = true;
      shift.leftInDrawer = leftInDrawer;
      return { countedCash: counted, expectedCash: expected, difference: check.difference, leftInDrawer };
    },
  };
}
