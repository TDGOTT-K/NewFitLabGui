import type { Page } from '@playwright/test'

// Observe the existing completion signal without the web-assertion polling
// backoff (100/250/500 ms) overshooting the real 200 ms search debounce.
// Call only after an action whose search must finish, never a deliberately held
// request. Keep the caller's content/error/count assertions: idle is not success.
export async function waitForCatalogIdle(page: Page) {
  await page.locator('#tree[aria-busy="false"]').waitFor({ state: 'attached', timeout: 5_000 })
}
