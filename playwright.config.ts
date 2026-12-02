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
const privatePort = process.env.FITLAB_VISUAL_PORT
if (privatePort !== undefined) {
  const port = Number(privatePort)
  if (!Number.isInteger(port) || port < 1 || port > 65535 || String(port) !== privatePort) {
    throw new Error('FITLAB_VISUAL_PORT must be a port from 1 to 65535')
  }
}
const newOrigin = `http://127.0.0.1:${privatePort ?? '5310'}`

export default defineConfig({
  outputDir,
  testDir: 'tests/visual',
  // Both projects share one image set: the old app writes it, this app is checked against it.
  snapshotPathTemplate: 'reference/old-ui/{arg}{ext}',
  use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', locale: 'zh-CN' },
  projects: [
    { name: 'new', use: { baseURL: newOrigin } },
    { name: 'old', use: { baseURL: OLD_UI } },
  ],
  webServer: process.env.PW_NO_SERVER ? undefined : {
    command: privatePort === undefined
      ? 'npm run dev -- --host 127.0.0.1'
      : `npm run dev -- --host 127.0.0.1 --port ${privatePort}`,
    url: newOrigin,
    // A private run must own its Vite process instead of adopting another checkout.
    reuseExistingServer: privatePort === undefined,
  },
})
