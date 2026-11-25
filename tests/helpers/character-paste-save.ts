import { expect, type Page } from '@playwright/test'
import { CHARACTER_KEY, COPY_SUFFIX, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'

/** Isolated current-GUI envelope. */
export const pasteSaveFixture: CharacterStorage = { folders: [{ id: 'fixture-folder', name: 'Fixture Folder', open: true }], characters: [
  { id: 'source', name: 'Alpha', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: { 3300: 3, 3301: 0 } } },
] }
export const pasteSavePayload = { format: 'newfitlab-gui-character', version: 1, name: 'Alpha', profile: pasteSaveFixture.characters[0]!.profile }
export const pasteSaveRaw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
export const pasteSaveLibrary = async (page: Page) => JSON.parse((await pasteSaveRaw(page))!) as CharacterStorage
export async function dispatchPasteSave(page: Page, text = JSON.stringify(pasteSavePayload), repeats = 1) {
  await page.locator('#character-list').evaluate((element, { text, repeats }) => {
    for (let i = 0; i < repeats; i++) {
      const data = new DataTransfer(); data.setData('text/plain', text)
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    }
  }, { text, repeats })
}
export async function expectSavedPaste(page: Page, index = 1, folder = 'fixture-folder', expected = pasteSaveFixture) {
  const name = 'Alpha' + COPY_SUFFIX + (index > 1 ? ` ${index}` : '')
  await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.pasted', { name }))
  await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  const data = await pasteSaveLibrary(page), character = data.characters.find(character => character.name === name)!
  expect(character).toMatchObject({ name, folder, profile: pasteSavePayload.profile })
  expect(character.id).not.toBe('source')
  const selected = page.locator('.character-person[aria-pressed=true]')
  await expect(selected).toHaveAttribute('data-id', character.id)
  await expect(selected).toBeVisible()
  await expect(page.locator('#character-list')).toBeFocused()
  expect(data.characters[0]).toEqual(expected.characters[0]); expect(data.folders).toEqual(expected.folders)
  return character
}
export async function makePasteSaveDraft(page: Page) {
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  await page.locator('.character-action-dialog[open] input').fill('Retained draft')
  await page.locator('.character-action-dialog[open] button[type=submit]').click()
  await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
}
