import { expect, type Page } from '@playwright/test'
import hulls from '../../src/lib/library/catalog.json' with { type: 'json' }

/** Exercise the actual grouped picker, never an implicit result-click creation. */
export async function pickCreationHull(page: Page, typeId = 587) {
  const hull = hulls.find(hull => hull.id === typeId)
  if (!hull) throw new Error(`No public display-tree identity for fixture hull ${typeId}`)
  const picker = page.locator('#hull-picker-dialog')
  await expect(picker).toBeVisible()
  for (let length = 1; length <= hull.path.length; length++) {
    const key = 'g:' + JSON.stringify(hull.path.slice(0, length))
    const branch = picker.locator(`[data-library-filter=${JSON.stringify(key)}]`)
    if (await branch.getAttribute('aria-expanded') !== 'true') await branch.click()
  }
  await picker.locator(`[data-ship-id="${typeId}"]`).click()
  await expect(picker.locator('#new-fit-hull-next')).toBeEnabled()
}

export async function createPersonalFit(page: Page, typeId = 587) {
  await page.locator('#new-personal-fit').click()
  if (await page.locator('#hull-picker-dialog').isVisible()) {
    await pickCreationHull(page, typeId)
    await page.locator('#new-fit-hull-next').click()
  }
  await page.locator('#create-fit-form button[type="submit"]').click()
  await expect(page).toHaveURL(/#fitting$/)
}
