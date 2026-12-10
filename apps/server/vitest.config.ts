import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'server',
    include: ['src/**/*.test.ts'],
    // Tes database memakai satu database bersama, jadi jalan berurutan.
    fileParallelism: false,
  },
});
