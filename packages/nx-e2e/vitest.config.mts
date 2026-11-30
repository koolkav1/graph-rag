import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/nx-e2e',
  test: {
    globalSetup: './src/global-setup.ts',
    name: 'nx-e2e',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    reporters: ['default'],
    testTimeout: 900_000,
    hookTimeout: 900_000,
  },
}));
