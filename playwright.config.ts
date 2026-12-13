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

// The runner samples memory once before launch. Never re-sample inside a child process:
// Playwright rebuilds this config there and must see the same project IDs.
const visualWorkers = process.env.FITLAB_VISUAL_WORKERS === '2' ? 2 : 1
const current = { name: 'new', use: { baseURL: 'http://127.0.0.1:5310' } }
// Only independent browser specs may use the second internal ID. All screenshots, native
// windows, clipboard use and new files keep the original project (and its output paths).
const independent = [
  'announcements', 'catalog-search', 'character-catalog-state-production', 'character-comparison',
  'character-skill-level-glow', 'character-skill-points-feedback', 'characters-header-return',
  'characters-production', 'direct-stat-units', 'equipment-browser-production', 'equipment-browser',
  'fitting-slots', 'inspector-production', 'item-info-invalidation', 'item-info-production',
  'library-delete', 'library-hull-context', 'library-hull-lookup', 'library-hull-names-production',
  'library-rename', 'library', 'loadout-initial-selection', 'local-skills-production', 'localization',
  'pilot-folder-empty', 'pilot-folder-preferences', 'plan-analysis', 'plan-benefit-float',
  'plan-browser-navigation', 'plan-empty-create', 'plan-pilot', 'sandbox-localization', 'sandbox-production',
  'sandbox', 'settings-storage', 'settings', 'share-import-lifecycle', 'workbench-computation',
  'workbench-scroll', 'workbench-storage',
].map(name => `**/tests/visual/${name}.spec.ts`)

export default defineConfig({
  workers: process.env.CI ? visualWorkers : undefined,
  outputDir,
  testDir: 'tests/visual',
  // Both projects share one image set: the old app writes it, this app is checked against it.
  snapshotPathTemplate: 'reference/old-ui/{arg}{ext}',
  use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', locale: 'zh-CN' },
  projects: [
    ...(process.env.CI && visualWorkers === 2 ? [
      { ...current, workers: 1, testIgnore: independent },
      { ...current, workers: 1, testMatch: independent },
    ] : [current]),
    { name: 'old', use: { baseURL: OLD_UI } },
  ],
  webServer: process.env.PW_NO_SERVER ? undefined : {
    command: 'npm run dev -- --host 127.0.0.1',
    url: 'http://127.0.0.1:5310',
    reuseExistingServer: true,
  },
})
