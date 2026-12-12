import { formatNumber, parseRupiah } from '@tm/core';
import { forwardRef, type InputHTMLAttributes } from 'react';

type BaseProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>;

/** Kolom PIN: hanya angka, disamarkan, paling banyak 6 angka. */
export const PinInput = forwardRef<HTMLInputElement, BaseProps & { value: string; onChange: (pin: string) => void }>(
  function PinInput({ value, onChange, ...rest }, ref) {
    return (
      <input
        {...rest}
        ref={ref}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        className="input-big input-pin"
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))}
      />
    );
  },
);

/** Kolom rupiah: diketik angka saja, tampil dengan titik ribuan. Kosong = belum diisi. */
export function MoneyInput({
  value,
  onChange,
  ...rest
}: BaseProps & { value: string; onChange: (digits: string) => void }) {
  return (
    <div className="money-input">
      <span>Rp</span>
      <input
        {...rest}
        inputMode="numeric"
        className="input-big input-number"
        placeholder="0"
        value={value === '' ? '' : formatNumber(parseRupiah(value))}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 10))}
      />
    </div>
  );
}

export function ErrorText({ text }: { text: string | null }) {
  return text ? (
    <p className="warning" role="alert">
      {text}
    </p>
  ) : null;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
