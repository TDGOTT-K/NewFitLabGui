import { expect, type Page } from '@playwright/test'
import { CHARACTER_KEY, COPY_SUFFIX, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import { folderMenu, openFolderMenu } from './character-folder-context'

// Public skill identities, synthetic name/profile; never system clipboard or engine output.
export const legacyClipboardPayload = { format: 'fitlab-character', version: 1, name: 'Alpha',
  skills: [{ skillTypeId: 3300, level: 3 }, { skillTypeId: 3301, level: 0 }] }
export const clipboardProfile = { defaultLevel: 0, levels: { 3300: 3, 3301: 0 } }
export const clipboardName = legacyClipboardPayload.name + COPY_SUFFIX
export const characterRaw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
export const storedCharacters = async (page: Page) => JSON.parse((await characterRaw(page))!) as CharacterStorage
export async function pasteClipboardText(page: Page, text: string) {
  await page.locator('#character-list').evaluate((element, text) => {
    const data = new DataTransfer(); data.setData('text/plain', text)
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, text)
}
export async function waitForClipboardCatalog(page: Page) {
  await page.locator('#skills-learned').uncheck(); await page.locator('#skill-search').fill('3300')
  await expect(page.locator('[data-skill-type-id="3300"]')).toBeVisible()
  await page.locator('#skill-search').fill('')
}
export async function pasteLegacyDraft(page: Page, folder?: string) {
  const before = await characterRaw(page)
  if (folder) {
    await page.evaluate(payload => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { readText: async () => JSON.stringify(payload) },
    }), legacyClipboardPayload)
    await openFolderMenu(page, folder)
    await folderMenu(page).getByRole('menuitem', { name: t('zh-CN', 'characters.folderPaste'), exact: true }).click()
  } else {
    await pasteClipboardText(page, JSON.stringify(legacyClipboardPayload))
  }
  await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.pasteReady'))
  await expect(page.locator('.character-edit-footer')).toContainText(clipboardName)
  expect(await characterRaw(page)).toBe(before) // #219 auto-save remains separate.
  await page.locator('#skill-search').fill('3300')
  await expect(page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(2)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(3)).toHaveAttribute('aria-pressed', 'false')
  await page.locator('#skill-search').fill('3301')
  await expect(page.locator('[data-skill-type-id="3301"] .skill-level-box[aria-pressed="true"]')).toHaveCount(0)
}
export async function savePastedCharacter(page: Page, folder = '') {
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.saved'))
  await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  const person = (await storedCharacters(page)).characters.find(c => c.name === clipboardName)!
  expect(person).toMatchObject({ name: clipboardName, folder, profile: clipboardProfile })
  expect(person.id).not.toBe('all5'); expect(person.id).not.toBe('none')
  return person
}
