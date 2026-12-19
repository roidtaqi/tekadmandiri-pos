import { useEffect, useState } from 'react';
import { api, SessionExpired, type ApprovalRequest, type UnitPrices, type WebUser } from '../api';
import { formatRupiah, stampLabel } from '../format';
import { isIos, pushState, sendTest, turnOff, turnOn, type PushState } from '../notifications';
import { useData } from '../useData';

type View = 'menunggu' | 'riwayat';

const STATUS: Record<ApprovalRequest['status'], { label: string; pill: string }> = {
  PENDING: { label: 'Belum dicek', pill: 'pill-amber' },
  APPROVED: { label: 'Oke', pill: 'pill-green' },
  REJECTED: { label: 'Dikembalikan', pill: 'pill-red' },
  REPLACED: { label: 'Diganti', pill: 'pill-grey' },
};

/** Ajuan lama (sebelum harga admin langsung berlaku) memakai kata setujui/tolak. */
const LEGACY_STATUS: Partial<Record<ApprovalRequest['status'], string>> = {
  PENDING: 'Menunggu',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
};

/**
 * Cek harga dari admin: harga dari admin langsung dipakai kasir. Pemilik mengecek di sini,
 * menekan Oke, atau Kembalikan untuk memulihkan harga lama.
 */
export function ApprovalsPage({
  user,
  onExpired,
  onCount,
}: {
  user: WebUser;
  onExpired: () => void;
  onCount: (pending: number) => void;
}) {
  const [view, setView] = useState<View>('menunggu');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const { data, error, loading, reload } = useData(
    view,
    () => api<{ requests: ApprovalRequest[]; pending: number }>(`persetujuan?status=${view}`),
    onExpired,
  );
  const isOwner = user.role === 'PEMILIK';
  const pending = data?.pending ?? 0;

  useEffect(() => {
    if (data) onCount(data.pending);
  }, [data, onCount]);

  const decide = async (approve: boolean, ids: string[] | 'semua', key: string) => {
    setBusy(key);
    setActionError(null);
    try {
      await api(`persetujuan/${approve ? 'setujui' : 'tolak'}`, { method: 'POST', body: JSON.stringify({ ids }) });
      reload();
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page">
      <header className="page-head sticky">
        <h1>Harga dari Admin</h1>
        <div className="segmented" role="tablist">
          <button type="button" className={view === 'menunggu' ? 'on' : ''} onClick={() => setView('menunggu')}>
            Belum dicek{pending ? ` (${pending})` : ''}
          </button>
          <button type="button" className={view === 'riwayat' ? 'on' : ''} onClick={() => setView('riwayat')}>
            Riwayat
          </button>
        </div>
      </header>

      {isOwner && <NotificationCard onExpired={onExpired} />}

      {(error || actionError) && (
        <p className="error" role="alert">
          {actionError ?? error}
        </p>
      )}

      {!data ? (
        <p className="muted">{loading ? 'Memuat...' : ''}</p>
      ) : data.requests.length === 0 ? (
        <section className="card">
          <p className="muted">
            {view === 'menunggu'
              ? 'Semua perubahan harga dari admin sudah dicek.'
              : 'Belum ada riwayat.'}
          </p>
        </section>
      ) : (
        <>
          {view === 'menunggu' && (
            <p className="muted small">
              {isOwner
                ? 'Harga dari admin langsung dipakai kasir. Tekan Oke bila sudah benar, atau Kembalikan untuk memakai harga lama lagi.'
                : 'Harga ini sudah dipakai kasir. Pemilik bisa mengembalikan harga lama.'}
            </p>
          )}
          {isOwner && view === 'menunggu' && data.requests.length > 1 && (
            <button
              type="button"
              className="btn btn-green"
              disabled={busy !== null}
              onClick={() => void decide(true, 'semua', 'semua')}
            >
              {busy === 'semua' ? 'Menyimpan...' : `Oke semua (${data.requests.length})`}
            </button>
          )}
          {data.requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              canDecide={isOwner && request.status === 'PENDING'}
              busy={busy}
              onDecide={(approve) => void decide(approve, [request.id], `${request.id}-${approve}`)}
            />
          ))}
        </>
      )}
    </div>
  );
}

function tierLabel(minQty: number, unit: string): string {
  return minQty === 1 ? `Harga ${unit}` : `Beli ${minQty} ${unit} ke atas`;
}

/** Baris "harga lama → harga baru" per tingkat harga, plus untung per satuan. */
function UnitChange({ unit, before, cost }: { unit: UnitPrices; before: UnitPrices | undefined; cost: number }) {
  const minQtys = [...new Set([...unit.tiers, ...(before?.tiers ?? [])].map((t) => t.minQty))].sort((a, b) => a - b);
  const unitCost = cost * unit.contents;
  return (
    <div className="change-unit">
      {minQtys.map((minQty) => {
        const old = before?.tiers.find((t) => t.minQty === minQty)?.price ?? null;
        const next = unit.tiers.find((t) => t.minQty === minQty)?.price ?? null;
        const profit = next !== null && cost > 0 ? next - unitCost : null;
        return (
          <div key={minQty} className="change-row">
            <span className="muted small">{tierLabel(minQty, unit.unit)}</span>
            <span className="change-prices">
              {old === next ? (
                <b>{next === null ? '-' : formatRupiah(next)}</b>
              ) : (
                <>
                  <span className={old === null ? 'muted' : 'strike muted'}>{old === null ? 'belum ada' : formatRupiah(old)}</span>
                  <span aria-hidden="true">→</span>
                  <b>{next === null ? 'dihapus' : formatRupiah(next)}</b>
                </>
              )}
            </span>
            {profit !== null && old !== next && (
              <span className={`small ${profit < 0 ? 'bad' : 'muted'}`}>
                {profit < 0 ? `Rugi ${formatRupiah(-profit)} per ${unit.unit}` : `Untung ${formatRupiah(profit)} per ${unit.unit}`}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RequestCard({
  request,
  canDecide,
  busy,
  onDecide,
}: {
  request: ApprovalRequest;
  canDecide: boolean;
  busy: string | null;
  onDecide: (approve: boolean) => void;
}) {
  const status = STATUS[request.status];
  const label = (!request.applied && LEGACY_STATUS[request.status]) || status.label;
  // Ajuan lama yang menunggu dibandingkan dengan harga sekarang; yang lain dengan harga sebelum diubah.
  const compare = request.status === 'PENDING' && !request.applied ? request.current : request.before;
  return (
    <section className="card approval">
      <div className="row-head">
        <div>
          <strong>{request.name}</strong>
          <div className="small muted">{request.code}</div>
        </div>
        {!canDecide && <span className={`pill ${status.pill}`}>{label}</span>}
      </div>
      {request.next.map((unit) => (
        <UnitChange key={unit.unitId} unit={unit} before={compare.find((c) => c.unitId === unit.unitId)} cost={request.cost} />
      ))}
      <p className="small muted">
        {request.applied ? 'Diubah' : 'Diajukan'} {request.requestedBy} · {stampLabel(request.createdAt)}
        {request.decidedAt && request.status !== 'REPLACED' && request.decidedBy
          ? ` · ${label.toLowerCase()} ${request.decidedBy} ${stampLabel(request.decidedAt)}`
          : ''}
        {request.status === 'REPLACED' ? ' · diganti perubahan baru atau harga dari pemilik' : ''}
      </p>
      {canDecide && !request.applied && <p className="small note-amber">Ajuan lama: kasir masih memakai harga lama sampai disetujui.</p>}
      {canDecide && (
        <div className="price-actions">
          <button type="button" className="btn btn-grey" disabled={busy !== null} onClick={() => onDecide(false)}>
            {busy === `${request.id}-false` ? 'Menyimpan...' : request.applied ? 'Kembalikan harga lama' : 'Tolak'}
          </button>
          <button type="button" className="btn btn-green" disabled={busy !== null} onClick={() => onDecide(true)}>
            {busy === `${request.id}-true` ? 'Menyimpan...' : request.applied ? 'Oke' : 'Setujui'}
          </button>
        </div>
      )}
    </section>
  );
}

/** Menyalakan notifikasi HP untuk harga yang diubah admin. */
function NotificationCard({ onExpired }: { onExpired: () => void }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    pushState().then(setState, (err: unknown) => {
      if (err instanceof SessionExpired) onExpired();
      else setState('mati');
    });
  }, [onExpired]);

  const run = async (action: () => Promise<PushState | void>, done?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const next = await action();
      if (next) setState(next);
      if (done) setMessage(done);
    } catch (err) {
      if (err instanceof SessionExpired) onExpired();
      else setMessage(`Gagal: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;

  if (state === 'menyala') {
    return (
      <section className="card notif-on">
        <div className="row-head">
          <strong>Notifikasi HP menyala</strong>
          <span className="pill pill-green">Menyala</span>
        </div>
        <p className="muted small">HP ini dikabari setiap admin mengubah harga.</p>
        {message && <p className="small">{message}</p>}
        <div className="price-actions">
          <button type="button" className="btn btn-grey" disabled={busy} onClick={() => void run(turnOff)}>
            Matikan
          </button>
          <button
            type="button"
            className="btn btn-grey"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const sent = await sendTest();
                setMessage(sent > 0 ? 'Notifikasi percobaan dikirim. Tunggu beberapa detik.' : 'Tidak terkirim. Coba matikan lalu nyalakan lagi.');
              })
            }
          >
            Kirim percobaan
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="card note-card">
      <strong>Nyalakan notifikasi HP</strong>
      {state === 'pasang-dulu' && (
        <p className="muted">
          Di iPhone, notifikasi hanya bisa dari ikon di Layar Utama. Buka web ini di <b>Safari</b>, ketuk tombol{' '}
          <b>Bagikan</b>, pilih <b>Tambahkan ke Layar Utama</b>, lalu buka dari ikon <b>Tekad Mandiri</b> dan kembali ke
          halaman ini. Perlu iOS 16.4 atau yang lebih baru.
        </p>
      )}
      {state === 'tidak-didukung' && (
        <p className="muted">
          Browser ini tidak bisa menerima notifikasi. {isIos() ? 'Perbarui iPhone ke iOS 16.4 atau lebih baru.' : 'Coba buka di Chrome atau Safari terbaru.'}
        </p>
      )}
      {state === 'diblokir' && (
        <p className="muted">
          Notifikasi diblokir. Nyalakan di <b>Pengaturan HP</b> → <b>Notifikasi</b> → <b>Tekad Mandiri</b>, lalu buka
          lagi halaman ini.
        </p>
      )}
      {state === 'mati' && (
        <>
          <p className="muted">Dapat kabar di HP setiap admin mengubah harga, supaya bisa langsung dicek.</p>
          <button
            type="button"
            className="btn btn-green"
            disabled={busy}
            onClick={() => void run(turnOn, 'Notifikasi menyala.')}
          >
            {busy ? 'Menyalakan...' : 'Nyalakan notifikasi'}
          </button>
        </>
      )}
      {message && <p className="small">{message}</p>}
    </section>
  );
}
