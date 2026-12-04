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
export async function holdStartupModule(page: Page, result: 'continue' | 'failed' = 'continue',
  observe?: (phase: 'route-requested' | 'route-release' | 'route-continued' | 'route-failed' | 'route-page-closed' | 'route-error') => void) {
  let entered!: () => void, release!: () => void
  const requested = new Promise<void>(resolve => { entered = resolve })
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route(url => url.pathname === '/src/App.svelte', async route => {
    observe?.('route-requested')
    entered()
    await released
    if (page.isClosed()) { observe?.('route-page-closed'); return }
    try {
      if (result === 'failed') { await route.abort('failed'); observe?.('route-failed') }
      else { await route.continue(); observe?.('route-continued') }
    } catch (error) {
      observe?.('route-error')
      throw error
    }
  }, { times: 1 })
  let releaseObserved = false
  return { requested, release: () => {
    if (!releaseObserved) { releaseObserved = true; observe?.('route-release') }
    release()
  } }
}
