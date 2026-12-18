import { useEffect, useRef, type ReactNode } from 'react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  /** Tombol keyboard yang langsung berarti "ya", misalnya Backspace untuk hapus barang. Y selalu berlaku. */
  confirmKeys?: string[];
  /** Nama tombol yang ditampilkan di tombol "ya" (default: Y). */
  confirmKeyLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Pertanyaan "yakin?" sebelum menghapus. Tombol yang aktif pertama kali adalah
 * "Tidak", jadi Enter yang tidak sengaja (atau scanner) tidak menghapus.
 * Semua bisa lewat keyboard: Y (atau confirmKeys) = ya, T atau Esc = tidak,
 * panah kiri/kanan pindah tombol, Enter menekan tombol yang menyala.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  confirmKeys = [],
  confirmKeyLabel = 'Y',
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const doneRef = useRef(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Tombol yang ditahan (berulang otomatis) tidak dihitung, supaya tidak menghapus tanpa sengaja.
      if (event.repeat || event.ctrlKey || event.altKey || doneRef.current) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (key === 'y' || confirmKeys.includes(event.key)) {
        event.preventDefault();
        doneRef.current = true;
        onConfirm();
      } else if (key === 't') {
        event.preventDefault();
        doneRef.current = true;
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmKeys, onConfirm, onClose]);

  return (
    <Modal title={title} onClose={onClose}>
      <div className="confirm-message">{message}</div>
      <div
        className="confirm-actions"
        onKeyDown={(event) => {
          // Kiri/kanan pindah antara "Tidak" dan tombol hapus.
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const buttons = event.currentTarget.querySelectorAll('button');
          buttons[event.key === 'ArrowLeft' ? 0 : buttons.length - 1]?.focus();
        }}
      >
        <button type="button" className="btn btn-grey" autoFocus onClick={onClose}>
          <kbd>Esc</kbd> Tidak
        </button>
        <button type="button" className="btn btn-red" onClick={onConfirm}>
          <kbd>{confirmKeyLabel}</kbd> {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
