import { defineConfig } from '@playwright/test'

const OLD_UI = process.env.FITLAB_OLD_UI ?? 'http://127.0.0.1:5327'

export default defineConfig({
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
