import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/graph',
  // Resolve @graph-rag-kit/tools to its TypeScript source, as tsc does.
  resolve: { conditions: ['graph-rag-kit', ...defaultServerConditions] },
  ssr: {
    resolve: {
      conditions: ['graph-rag-kit', ...defaultServerConditions],
      externalConditions: ['graph-rag-kit'],
    },
  },
  test: {
    name: 'graph',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    // A real Neo4j (NEO4J_TEST_URI) can take well over 30s on its first
    // load, while a freshly started server builds its indexes.
    testTimeout: process.env.NEO4J_TEST_URI ? 120_000 : 30_000,
    // A real Neo4j (NEO4J_TEST_URI) is shared and cleared by each test file.
    fileParallelism: !process.env.NEO4J_TEST_URI,
    coverage: {
      reportsDirectory: './test-output/vitest/coverage',
      provider: 'v8' as const,
    },
  },
}));
