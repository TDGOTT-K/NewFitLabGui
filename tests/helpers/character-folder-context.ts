import { expect, type Page } from '@playwright/test'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'

/** Isolated GUI data, not a Host/OS-clipboard/import success fixture. */
export const folderContextFixture: CharacterStorage = {
  folders: [{ id: 'fixture-folder', name: 'Fixture Folder' }, { id: 'other-folder', name: 'Other Folder' }],
  characters: [
    { id: 'alpha', name: 'Alpha', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    { id: 'beta', name: 'Beta', folder: 'other-folder', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
  ],
}
export const folderSummary = (page: Page, id = 'fixture-folder') => page.locator(`.character-folder[data-folder-id="${id}"] > summary`)
export const folderMenu = (page: Page) => page.locator('.character-context-menu')
export const folderRaw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
export const folderCommands = ['粘贴', '在此新建角色', '从 EVE 官网导入', '重命名文件夹', '删除文件夹（角色移到未分组）']
export async function openFolderMenu(page: Page, id = 'fixture-folder', keyboard: boolean | 'ContextMenu' = false) {
  const summary = folderSummary(page, id)
  if (keyboard) await summary.press(keyboard === true ? 'Shift+F10' : keyboard)
  else await summary.click({ button: 'right' })
  await expect(folderMenu(page)).toHaveAttribute('data-folder-target', id)
  await expect(folderMenu(page).getByRole('menuitem')).toHaveText(folderCommands)
  await expect(folderMenu(page).getByRole('menuitem').first()).toBeFocused()
}
export async function assertMenuCancellation(page: Page, keyboard: boolean | 'ContextMenu' = false) {
  const before = await folderRaw(page), selected = await page.locator('.character-person[aria-pressed=true]').getAttribute('data-id')
  const open = await folderSummary(page).evaluate(summary => (summary.parentElement as HTMLDetailsElement).open)
  await openFolderMenu(page, 'fixture-folder', keyboard)
  await page.keyboard.press('End'); await expect(folderMenu(page).getByRole('menuitem').last()).toBeFocused()
  await page.keyboard.press('ArrowDown'); await expect(folderMenu(page).getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(folderMenu(page)).toHaveCount(0); await expect(folderSummary(page)).toBeFocused()
  expect(await folderRaw(page)).toBe(before)
  expect(await page.locator('.character-person[aria-pressed=true]').getAttribute('data-id')).toBe(selected)
  expect(await folderSummary(page).evaluate(summary => (summary.parentElement as HTMLDetailsElement).open)).toBe(open)
}
