import { defineConfig } from 'vitest/config'

// Explicit integration command: missing runtime/data is a failure, never a skipped test.
export default defineConfig({
  test: { include: ['src/**/*.integration.ts'], testTimeout: 30000, hookTimeout: 30000 },
})
