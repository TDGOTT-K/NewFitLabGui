import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

// Playwright recursively clears its output directory before collecting tests.
// Reject CLI overrides before Playwright resolves malformed Windows paths.
const project = dirname(fileURLToPath(import.meta.url))
const lease = process.env.FITLAB_LOCAL_TEMP
const leasePath = lease ? resolve(lease) : undefined
const localRoot = resolve('D:/FitLabData/local-active')
const leaseName = lease?.match(/worker-[0-9a-f]{32}$/)?.[0]
const managed = leasePath && leaseName && leasePath === join(localRoot, leaseName)
  && realpathSync.native(leasePath).toLowerCase() === leasePath.toLowerCase()
const outputDir = managed ? join(leasePath, 'playwright') : join(project, 'test-results')
if (existsSync(outputDir) && realpathSync.native(outputDir).toLowerCase() !== resolve(outputDir).toLowerCase()) {
  throw new Error('Linked FitLab visual test output directory')
}
for (const [index, arg] of process.argv.entries()) {
  if (arg !== '--output' && !arg.startsWith('--output=')) continue
  const requested = arg === '--output' ? process.argv[index + 1] : arg.slice('--output='.length)
  if (!managed || requested !== outputDir) throw new Error('Unsafe FitLab visual test output directory')
}

const OLD_UI = process.env.FITLAB_OLD_UI ?? 'http://127.0.0.1:5327'
// Native visual fixtures never contact the public announcement feed.
process.env.FITLAB_TEST_OFFLINE_ANNOUNCEMENTS = '1'

export default defineConfig({
  outputDir,
  testDir: 'tests/visual',
  // Both projects share one image set: the old app writes it, this app is checked against it.
  snapshotPathTemplate: 'reference/old-ui/{arg}{ext}',
  use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', locale: 'zh-CN' },
  projects: [
    { name: 'new', use: { baseURL: 'http://127.0.0.1:5310' } },
    { name: 'old', use: { baseURL: OLD_UI } },
  ],
  webServer: process.env.PW_NO_SERVER ? undefined : {
    command: 'npm run dev -- --host 127.0.0.1',
    url: 'http://127.0.0.1:5310',
    reuseExistingServer: true,
  },
})
