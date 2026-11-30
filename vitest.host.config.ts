import { defineConfig } from 'vitest/config'

// Explicit integration command: missing runtime/data is a failure, never a skipped test.
export default defineConfig({
  test: {
    env: { FITLAB_TEST_OFFLINE_ANNOUNCEMENTS: '1' },
    include: ['src/**/*.integration.ts'],
    // Each native file starts Electron and a PowerShell ownership holder. Their
    // concurrent startup exceeded bounded handle capture before test bodies ran.
    // Serialize this suite only; nested isolation-control apps still run normally.
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
  },
})
