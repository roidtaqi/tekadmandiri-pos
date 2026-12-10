import { Modal } from './Modal';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Pertanyaan "yakin?" untuk aksi yang menghapus banyak. Tombol yang aktif
 * pertama kali adalah "Tidak", jadi Enter yang tidak sengaja tidak menghapus.
 */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose }: ConfirmDialogProps) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="confirm-message">{message}</p>
      <div className="confirm-actions">
        <button type="button" className="btn btn-grey" autoFocus onClick={onClose}>
          Tidak
        </button>
        <button type="button" className="btn btn-red" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
