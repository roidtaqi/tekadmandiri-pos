import type { ReceiptStore } from '@tm/core';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { DeviceSettings, DrawerConfig, KasirBackend, PrinterConfig, StaffUser } from '../backend';
import { Modal } from '../ui/Modal';
import { ErrorText, PinInput, errorMessage } from './fields';

interface DeviceSettingsDialogProps {
  backend: KasirBackend;
  users: StaffUser[];
  onSaved: (store: ReceiptStore) => void;
  onClose: () => void;
}

/** Pilihan lebar struk. Angka yang pas terlihat dari hasil Cetak Tes. */
const WIDTHS: { value: number; label: string }[] = [
  { value: 32, label: '32 huruf (printer thermal 58 mm)' },
  { value: 33, label: '33 huruf (Epson TM-U220, huruf besar)' },
  { value: 40, label: '40 huruf (Epson TM-U220, huruf kecil)' },
  { value: 42, label: '42 huruf' },
  { value: 48, label: '48 huruf (printer thermal 80 mm)' },
];

function printerValue(p: PrinterConfig): string {
  if (p.kind === 'windows') return `w:${p.name}`;
  if (p.kind === 'port') return `p:${p.path}`;
  return 'none';
}

function toPrinter(value: string): PrinterConfig {
  if (value.startsWith('w:')) return { kind: 'windows', name: value.slice(2) };
  if (value.startsWith('p:')) return { kind: 'port', path: value.slice(2) };
  return { kind: 'none' };
}

function drawerValue(d: DrawerConfig): string {
  if (d.kind === 'port') return `p:${d.path}`;
  return d.kind;
}

function toDrawer(value: string, programPath: string): DrawerConfig {
  if (value.startsWith('p:')) return { kind: 'port', path: value.slice(2) };
  if (value === 'program') return { kind: 'program', path: programPath };
  return value === 'none' ? { kind: 'none' } : { kind: 'printer' };
}

/** Scanner mengetik sangat cepat (beberapa milidetik per angka); tangan jauh lebih lambat. */
const SCANNER_MAX_GAP_MS = 60;
/** Bila tidak ada Enter selama ini sesudah angka terakhir, scanner tidak mengirim Enter. */
const NO_ENTER_WAIT_MS = 800;

type ScanResult = { tone: 'ok' | 'error' | 'info'; text: string };

/**
 * Pengaturan Alat untuk admin: memilih printer struk, lebar struk, cara laci
 * dibuka, mengetes scanner, dan mengisi alamat/telepon/tulisan bawah struk.
 * Tes boleh dicoba tanpa PIN; menyimpan butuh PIN admin.
 */
export function DeviceSettingsDialog({ backend, users, onSaved, onClose }: DeviceSettingsDialogProps) {
  const admins = users.filter((u) => u.role === 'ADMIN');
  const [loaded, setLoaded] = useState(false);
  const [printers, setPrinters] = useState<string[]>([]);
  const [ports, setPorts] = useState<string[]>([]);
  const [printer, setPrinter] = useState('none');
  const [columns, setColumns] = useState(32);
  const [drawer, setDrawer] = useState('printer');
  const [drawerProgram, setDrawerProgram] = useState('');
  const [storeName, setStoreName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [footer, setFooter] = useState('');
  const [adminId, setAdminId] = useState(admins[0]?.id ?? '');
  const [adminPin, setAdminPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<{ at: 'print' | 'drawer'; text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const [scan, setScan] = useState('');
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const keyTimes = useRef<number[]>([]);
  const noEnterTimer = useRef<number | undefined>(undefined);

  const findDevices = useCallback(async () => {
    const [p, ports] = await Promise.all([backend.listPrinters(), backend.listPorts()]);
    setPrinters(p);
    setPorts(ports);
  }, [backend]);

  useEffect(() => {
    Promise.all([backend.deviceSettings(), findDevices()]).then(
      ([{ devices, store }]) => {
        setPrinter(printerValue(devices.printer));
        setColumns(devices.columns);
        setDrawer(drawerValue(devices.drawer));
        if (devices.drawer.kind === 'program') setDrawerProgram(devices.drawer.path);
        setStoreName(store.name);
        setAddress(store.address);
        setPhone(store.phone);
        setFooter(store.footer);
        setLoaded(true);
      },
      (err: unknown) => setError(errorMessage(err)),
    );
  }, [backend, findDevices]);

  useEffect(() => () => window.clearTimeout(noEnterTimer.current), []);

  const current = (): DeviceSettings => ({ printer: toPrinter(printer), columns, drawer: toDrawer(drawer, drawerProgram) });

  // Hasil tes tampil tepat di bawah tombolnya, supaya admin langsung melihatnya.
  const run = async (at: 'print' | 'drawer', action: () => Promise<void>, done: string) => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await action();
      setInfo({ at, text: done, ok: true });
    } catch (err) {
      setInfo({ at, text: errorMessage(err), ok: false });
    } finally {
      setBusy(false);
    }
  };

  const testPrint = () =>
    run(
      'print',
      () => backend.testPrint(current()),
      'Halaman tes terkirim. Lihat angka terakhir di baris angka pertama sebelum pindah baris, lalu pilih lebar struk yang sama.',
    );

  const testDrawer = () => run('drawer', () => backend.testDrawer(current()), 'Perintah buka laci terkirim. Laci harus terbuka.');

  const save = async () => {
    setError(null);
    setInfo(null);
    if (!adminPin) return setError('Admin perlu mengetik PIN-nya untuk menyimpan.');
    setBusy(true);
    try {
      const store = await backend.saveDeviceSettings({
        adminId,
        adminPin,
        devices: current(),
        receipt: { address, phone, footer },
      });
      onSaved(store);
    } catch (err) {
      setError(errorMessage(err));
      setAdminPin('');
      setBusy(false);
    }
  };

  const onScanKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    window.clearTimeout(noEnterTimer.current);
    if (event.key === 'Enter') {
      // Enter dari scanner tidak boleh ikut menyimpan formulir.
      event.preventDefault();
      const code = scan.trim();
      const times = keyTimes.current;
      keyTimes.current = [];
      setScan('');
      if (!code) return;
      const gaps = times.slice(1).map((t, i) => t - times[i]!);
      const fast = gaps.length > 0 && gaps.reduce((a, b) => a + b, 0) / gaps.length <= SCANNER_MAX_GAP_MS;
      setScanResult(
        fast
          ? { tone: 'ok', text: `Scanner siap. Terbaca ${code} (${code.length} angka), Enter ikut terkirim.` }
          : { tone: 'info', text: `Terbaca ${code}, tetapi sepertinya diketik tangan. Coba scan sebuah barang.` },
      );
      return;
    }
    if (event.key.length === 1) {
      keyTimes.current.push(performance.now());
      noEnterTimer.current = window.setTimeout(() => {
        if (keyTimes.current.length >= 4) {
          setScanResult({
            tone: 'error',
            text: 'Barcode terbaca, tetapi scanner tidak mengirim Enter. Atur scanner supaya menambah Enter sesudah barcode (lihat buku panduan scanner).',
          });
        }
      }, NO_ENTER_WAIT_MS);
    }
  };

  // Pilihan yang tersimpan tetap tampil walau alatnya sedang tidak tersambung.
  const savedPrinter = toPrinter(printer);
  const printerOptions = [
    ...printers.map((name) => `w:${name}`),
    ...ports.map((port) => `p:${port}`),
  ];
  if (savedPrinter.kind !== 'none' && !printerOptions.includes(printer)) printerOptions.unshift(printer);
  const drawerPorts = ports.map((port) => `p:${port}`);
  if (drawer.startsWith('p:') && !drawerPorts.includes(drawer)) drawerPorts.unshift(drawer);

  return (
    <Modal title="Pengaturan Alat" onClose={onClose} wide>
      <form
        className="device-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <section className="device-section">
          <h3>1. Printer struk</h3>
          <div className="device-row">
            <select
              className="input-big"
              aria-label="Printer struk"
              autoFocus
              value={printer}
              disabled={!loaded}
              onChange={(e) => setPrinter(e.target.value)}
            >
              <option value="none">Belum dipilih</option>
              {printerOptions.map((value) => (
                <option key={value} value={value}>
                  {value.startsWith('p:') ? `Port ${value.slice(2)}` : value.slice(2)}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-grey" disabled={busy} onClick={() => void findDevices()}>
              Cari Ulang
            </button>
          </div>
          {loaded && printers.length === 0 && (
            <p className="hint">
              Tidak ada printer terpasang di Windows. Colok printer, pasang driver dari Epson (TM-U220), lalu tekan
              Cari Ulang.
            </p>
          )}
          <label className="field-label">
            Lebar struk
            <select
              className="input-big"
              aria-label="Lebar struk"
              value={columns}
              onChange={(e) => setColumns(Number(e.target.value))}
            >
              {(WIDTHS.some((w) => w.value === columns) ? WIDTHS : [{ value: columns, label: `${columns} huruf` }, ...WIDTHS]).map(
                (w) => (
                  <option key={w.value} value={w.value}>
                    {w.label}
                  </option>
                ),
              )}
            </select>
          </label>
          <button type="button" className="btn btn-grey btn-full" disabled={busy || !loaded} onClick={() => void testPrint()}>
            Cetak Tes
          </button>
          {info?.at === 'print' && (
            <p className={`notice ${info.ok ? 'notice-info' : 'notice-error'} device-notice`} role="status">
              {info.text}
            </p>
          )}
        </section>

        <section className="device-section">
          <h3>2. Laci uang</h3>
          <select
            className="input-big"
            aria-label="Laci uang"
            value={drawer}
            disabled={!loaded}
            onChange={(e) => setDrawer(e.target.value)}
          >
            <option value="printer">Kabel laci dicolok ke printer</option>
            {drawerPorts.map((value) => (
              <option key={value} value={value}>
                Dicolok ke PC, port {value.slice(2)}
              </option>
            ))}
            <option value="program">Laci USB dengan program dari pabriknya</option>
            <option value="none">Tidak ada laci</option>
          </select>
          {drawer === 'program' && (
            <label className="field-label">
              Letak program pembuka laci
              <input
                className="input-big"
                aria-label="Letak program pembuka laci"
                placeholder={'C:\\Program Files\\Pabrik Laci\\BukaLaci.exe'}
                value={drawerProgram}
                onChange={(e) => setDrawerProgram(e.target.value)}
              />
            </label>
          )}
          {loaded && ports.length === 0 && (
            <p className="hint">Belum ada port di PC ini. Bila laci dicolok ke PC, colok dulu lalu tekan Cari Ulang.</p>
          )}
          <button
            type="button"
            className="btn btn-grey btn-full"
            disabled={busy || !loaded}
            onClick={() => void testDrawer()}
          >
            Buka Laci
          </button>
          {info?.at === 'drawer' && (
            <p className={`notice ${info.ok ? 'notice-info' : 'notice-error'} device-notice`} role="status">
              {info.text}
            </p>
          )}
        </section>

        <section className="device-section">
          <h3>3. Tes scanner</h3>
          <input
            className="input-big"
            aria-label="Tes scanner"
            placeholder="Klik di sini, lalu scan sebuah barang"
            autoComplete="off"
            value={scan}
            onChange={(e) => setScan(e.target.value)}
            onKeyDown={onScanKeyDown}
          />
          {scanResult && (
            <p className={`notice ${scanResult.tone === 'error' ? 'notice-error' : 'notice-info'} device-notice`} role="status">
              {scanResult.tone === 'ok' ? '✓ ' : ''}
              {scanResult.text}
            </p>
          )}
        </section>

        <section className="device-section">
          <h3>4. Isi struk</h3>
          <p className="hint">Nama toko: {storeName || '...'}</p>
          <label className="field-label">
            Alamat
            <input className="input-big" aria-label="Alamat" value={address} onChange={(e) => setAddress(e.target.value)} />
          </label>
          <label className="field-label">
            Nomor telepon
            <input className="input-big" aria-label="Nomor telepon" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <label className="field-label">
            Tulisan bawah struk
            <input
              className="input-big"
              aria-label="Tulisan bawah struk"
              value={footer}
              onChange={(e) => setFooter(e.target.value)}
            />
          </label>
        </section>

        <hr className="divider" />
        {admins.length > 1 && (
          <label className="field-label">
            Admin
            <select className="input-big" value={adminId} onChange={(e) => setAdminId(e.target.value)}>
              {admins.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field-label">
          PIN admin{admins.length === 1 ? ` (${admins[0]!.name})` : ''}
          <PinInput value={adminPin} onChange={setAdminPin} aria-label="PIN admin" />
        </label>
        <ErrorText text={error} />
        <div className="confirm-actions">
          <button type="submit" className="btn btn-green" disabled={busy || !loaded}>
            <kbd>Enter</kbd> Simpan
          </button>
        </div>
      </form>
    </Modal>
  );
}
