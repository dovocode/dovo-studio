import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite-plus'

export default defineConfig({
  resolve: {
    alias: {
      '@modelcontextprotocol/sdk/client/index.js': fileURLToPath(
        new URL('../../verification/mock-client.mjs', import.meta.url),
      ),
    },
  },
  test: {
    setupFiles: ['./scripts/test-runtime-environment.ts'],
    include: [
      'verification/*.test.mjs',
      'evals/*.test.mjs',
      'tools/oxlint-plugin-dovo/*.test.mjs',
      'scripts/check-browser-fixtures.test.mjs',
    ],
  },
})
