import type { Page } from '@playwright/test'

export function desktopDevEntry(baseURL: string) {
  return new URL('desktop.html', baseURL).href
}

// A BrowserWindow can still report about:blank before navigation and
// DOMContentLoaded can precede the desktop module handoff.
export async function waitForDesktopApplication(page: Page, baseURL: string) {
  await page.waitForURL(desktopDevEntry(baseURL))
  await page.locator('#app header').waitFor()
}

// A test-owned gate on an existing same-origin Vite resource. No test branch
// in the shipped launcher, new server, external requests or timing sleeps.
export async function holdStartupModule(page: Page, result: 'continue' | 'failed' = 'continue') {
  let entered!: () => void, release!: () => void
  const requested = new Promise<void>(resolve => { entered = resolve })
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route(url => url.pathname === '/src/App.svelte', async route => {
    entered()
    await released
    if (page.isClosed()) return
    if (result === 'failed') await route.abort('failed')
    else await route.continue()
  }, { times: 1 })
  return { requested, release }
}
