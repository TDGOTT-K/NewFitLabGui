import { expect, type Page } from '@playwright/test'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'

export const destinationFixture: CharacterStorage = {
  folders: [{ id: 'fixture-folder', name: 'Fixture Folder' }, { id: 'other-folder', name: 'Other Folder' }],
  characters: [
    { id: 'alpha', name: 'Alpha', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    { id: 'beta', name: 'Beta', folder: 'other-folder', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
    { id: 'root', name: 'Root', folder: '', profile: { defaultLevel: 0, levels: { 3300: 4 } } },
  ],
}
export const characterRow = (page: Page, id: string) => page.locator(`.character-person[data-id="${id}"]`)
export const characterRaw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
export const storedCharacters = async (page: Page) => JSON.parse((await characterRaw(page))!) as CharacterStorage
export async function beginNewCharacter(page: Page, name: string) {
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  const input = page.locator('.character-action-dialog[open] input')
  await expect(input).toBeFocused(); await input.fill(name); await input.press('Enter')
  await expect(page.locator('.character-edit-footer')).toContainText(name)
}
export async function explicitCharacterSave(page: Page) {
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText('角色已保存 · 新 GUI 独立存储')
  await expect(page.locator('.character-edit-footer')).toHaveCount(0)
}
/** Synthetic local inputs only. No engine result, prerequisite, SP or personal state. */
export async function selectedFolderDestination(page: Page) {
  const original = await storedCharacters(page)
  await characterRow(page, 'alpha').click()
  await beginNewCharacter(page, 'Folder Child')
  expect(await storedCharacters(page)).toEqual(original) // New is a draft, never an implicit save.
  await explicitCharacterSave(page)
  const saved = await storedCharacters(page), child = saved.characters.find(c => c.name === 'Folder Child')!
  expect(child).toMatchObject({ folder: 'fixture-folder', profile: { defaultLevel: 0, levels: {} } })
  expect(saved.characters.slice(0, original.characters.length)).toEqual(original.characters)
  expect(saved.folders).toEqual(original.folders)
  await expect(page.locator('.character-folder').filter({ hasText: 'Fixture Folder' })).toContainText('Folder Child')
  await expect(characterRow(page, child.id)).toHaveAttribute('aria-pressed', 'true')
  await page.locator('a[href="#library"]').first().click()
  await page.locator('a[href="#characters"]').first().click()
  expect(await storedCharacters(page)).toEqual(saved)
  return { original, saved, child }
}
export async function destinationResetAndCopy(page: Page) {
  for (const id of ['root', 'none', 'all5']) {
    await characterRow(page, 'alpha').click(); await characterRow(page, id).click()
    await beginNewCharacter(page, 'Child of ' + id); await explicitCharacterSave(page)
    expect((await storedCharacters(page)).characters.find(c => c.name === 'Child of ' + id)?.folder).toBe('')
  }
  const before = await storedCharacters(page)
  await characterRow(page, 'alpha').click()
  await characterRow(page, 'beta').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '创建副本', exact: true }).click()
  await page.locator('.character-action-dialog[open] input').fill('Independent Copy'); await page.keyboard.press('Enter')
  expect(await storedCharacters(page)).toEqual(before)
  await explicitCharacterSave(page)
  const result = await storedCharacters(page), copied = result.characters.find(c => c.name === 'Independent Copy')!
  expect(copied).toMatchObject({ folder: 'other-folder', profile: destinationFixture.characters[1]!.profile })
  expect(result.characters.slice(0, before.characters.length)).toEqual(before.characters)
}
export async function destinationCancel(page: Page) {
  await characterRow(page, 'alpha').click()
  const before = await characterRaw(page)
  await page.locator('#character-add').click(); await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  await page.locator('.character-action-dialog[open] input').fill('Cancelled'); await page.keyboard.press('Escape')
  expect(await characterRaw(page)).toBe(before)
  await expect(characterRow(page, 'alpha')).toHaveAttribute('aria-pressed', 'true')
  await beginNewCharacter(page, 'Retained Draft')
  await characterRow(page, 'beta').click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.locator('.character-edit-footer')).toContainText('Retained Draft')
  expect(await characterRaw(page)).toBe(before)
  await explicitCharacterSave(page)
  expect((await storedCharacters(page)).characters.find(c => c.name === 'Retained Draft')?.folder).toBe('fixture-folder')
}
