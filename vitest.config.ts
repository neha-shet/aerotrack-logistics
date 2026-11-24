import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@aerotrack/shared': path.resolve(__dirname, 'shared/src/index.ts'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    fileParallelism: false,
    testTimeout: 25_000,
    hookTimeout: 30_000,
    include: ['tests/**/*.test.ts'],
  },
});
