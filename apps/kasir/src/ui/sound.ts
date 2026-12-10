let context: AudioContext | null = null;

function beep(frequency: number, durationMs: number, times = 1): void {
  try {
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return;
    context ??= new AudioCtx();
    const ctx = context;
    for (let i = 0; i < times; i++) {
      const start = ctx.currentTime + i * (durationMs / 1000 + 0.08);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = frequency;
      osc.type = 'square';
      gain.gain.value = 0.05;
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + durationMs / 1000);
    }
  } catch {
    // Suara hanya bantuan; jangan sampai menghentikan transaksi.
  }
}

/** Bunyi pendek tinggi: scan berhasil. */
export const playOk = () => beep(1_400, 60);
/** Dua bunyi rendah: scan gagal atau ada kesalahan. */
export const playError = () => beep(300, 150, 2);
