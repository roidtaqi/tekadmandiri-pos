import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

/** Jenis barcode yang ada di kemasan barang toko. QR sengaja tidak dibaca. */
const FORMATS = ['EAN13', 'EAN8', 'UPCA', 'Code128', 'Code39', 'ITF14'] as const;

export type ReadBarcode = (image: ImageData) => Promise<string | null>;

/**
 * Pembaca barcode, baru diunduh saat kamera pertama kali dibuka.
 * Safari di iPhone tidak punya pembaca bawaan, jadi semua HP memakai pembaca yang sama ini,
 * dan filenya dilayani server sendiri.
 */
export async function loadBarcodeReader(): Promise<ReadBarcode> {
  const { prepareZXingModule, readBarcodes } = await import('zxing-wasm/reader');
  await prepareZXingModule({ overrides: { locateFile: () => wasmUrl }, fireImmediately: true });
  return async (image) => {
    const found = await readBarcodes(image, { formats: [...FORMATS], maxNumberOfSymbols: 1 });
    return found.find((result) => result.isValid && result.text)?.text ?? null;
  };
}
