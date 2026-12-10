import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Port tetap karena Tauri membuka alamat ini saat `tauri dev`.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022' },
  test: {
    name: 'kasir',
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test-setup.ts'],
  },
});
