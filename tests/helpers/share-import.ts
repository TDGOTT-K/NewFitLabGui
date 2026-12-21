import type { Page } from '@playwright/test'

// The scan icon now has its original image-only meaning. Use the existing
// creation alternative for text codes, including in the browser fixture.
export async function openCodeImport(page: Page) {
  const hull = page.locator('[data-library-filter="h:587"]')
  const ancestors = hull.locator('xpath=ancestor::details')
  for (const branch of await ancestors.all()) {
    await branch.evaluate(element => { (element as HTMLDetailsElement).open = true })
  }
  await hull.press('Shift+F10')
  await page.locator('#library-hull-menu [role=menuitem]').first().click()
  await page.locator('#create-fit-dialog .create-fit-imports button').first().click()
}
