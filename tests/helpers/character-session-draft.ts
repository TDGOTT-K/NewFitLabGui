import { expect, type Page } from '@playwright/test'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import { CHARACTER_DRAFT_KEY, type CharacterSessionDraft } from '../../src/lib/characters/session-draft'
import { t } from '../../src/lib/i18n/keyed/messages'

// These are isolated GUI inputs, not account state, training or calculated SP.
export const sessionDraftLibrary: CharacterStorage = {
  folders: [{ id: 'fixture-folder', name: 'Synthetic Folder' }], characters: [
    { id: 'session-alpha', name: 'Synthetic Alpha', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    { id: 'session-beta', name: 'Synthetic Beta', folder: '', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
  ],
}
export const characterSessionRaw = (page: Page) => page.evaluate(key => sessionStorage.getItem(key), CHARACTER_DRAFT_KEY)
export const characterLibraryRaw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
export const savedSession = async (page: Page) => JSON.parse((await characterSessionRaw(page))!) as CharacterSessionDraft
const footer = (page: Page) => page.locator('.character-edit-footer span')
export const level = (page: Page, id: number, n: number) => page.locator(`[data-skill-type-id="${id}"] .skill-level-box`).nth(n - 1)
const dialog = (page: Page) => page.locator('dialog.character-action-dialog[open]')

export async function copySessionAlpha(page: Page) {
  await page.locator('[data-id="session-alpha"]').click()
  await page.locator('[data-id="session-alpha"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.copyAction'), exact: true }).click()
  await dialog(page).getByRole('textbox', { name: t('en', 'characters.name'), exact: true }).fill('Synthetic draft {copy}')
  await dialog(page).getByRole('button', { name: t('en', 'characters.copy'), exact: true }).click()
  await expect(footer(page)).toHaveText(t('en', 'characters.editing', { name: 'Synthetic draft {copy}' }))
}
export async function reloadCharacterDocument(page: Page) {
  const accept = async (prompt: import('@playwright/test').Dialog) => {
    expect(prompt.type()).toBe('beforeunload')
    await prompt.accept()
  }
  page.on('dialog', accept)
  try { await page.reload() } finally { page.off('dialog', accept) }
  await expect(page.locator('#characters-page')).toBeVisible()
}

export async function exerciseCharacterSessionDraft(page: Page) {
  const original = JSON.stringify(sessionDraftLibrary)
  await expect(page.locator('.character-person')).toHaveCount(4)
  await copySessionAlpha(page)
  const cached = await characterSessionRaw(page), value = await savedSession(page)
  expect(value).toEqual({ version: 1, selectedId: 'session-alpha', original: null,
    draft: { ...sessionDraftLibrary.characters[0], id: value.draft.id, name: 'Synthetic draft {copy}' } })
  expect(value.draft.id).not.toBe('session-alpha')
  expect(await characterLibraryRaw(page)).toBe(original)
  await page.locator('#skill-search').fill('3300')
  await expect(level(page, 3300, 3)).toHaveAttribute('aria-pressed', 'true')
  await expect(level(page, 3300, 4)).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('link', { name: t('en', 'shell.library'), exact: true }).click()
  await dialog(page).getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  expect(await characterSessionRaw(page)).toBe(cached)
  expect(await characterLibraryRaw(page)).toBe(original)
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.sessionRestored'))
  await expect(footer(page)).toHaveText(t('en', 'characters.editing', { name: value.draft.name }))
  await expect(page.locator('[data-id="session-alpha"]')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#skill-search').fill('3300')
  await expect(level(page, 3300, 3)).toHaveAttribute('aria-pressed', 'true')
  expect(await characterSessionRaw(page)).toBe(cached)
  expect(await characterLibraryRaw(page)).toBe(original)
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  expect(await characterSessionRaw(page)).toBe('null')
  const saved = JSON.parse((await characterLibraryRaw(page))!) as CharacterStorage
  expect(saved).toEqual({ folders: sessionDraftLibrary.folders, characters: [...sessionDraftLibrary.characters, value.draft] })
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-save')).toHaveCount(0)
  expect(await characterLibraryRaw(page)).toBe(JSON.stringify(saved))

  // Existing-record edits have a distinct owner and preserve explicit zero under V.
  await page.locator('[data-id="session-beta"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
  await page.locator('#skill-search').fill('3302')
  await level(page, 3302, 2).click()
  const edit = await savedSession(page)
  expect(edit.original).toEqual(sessionDraftLibrary.characters[1])
  expect(edit.draft.profile).toEqual({ defaultLevel: 5, levels: { 3300: 0, 3302: 2 } })
  await reloadCharacterDocument(page)
  await expect(footer(page)).toHaveText(t('en', 'characters.editing', { name: 'Synthetic Beta' }))
  await page.locator('#skill-search').fill('3300')
  await expect(level(page, 3300, 1)).toHaveAttribute('aria-pressed', 'false')
  await page.locator('#skill-search').fill('3302')
  await expect(level(page, 3302, 2)).toHaveAttribute('aria-pressed', 'true')
  await expect(level(page, 3302, 3)).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('link', { name: t('en', 'shell.library'), exact: true }).click()
  await dialog(page).getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
  await expect(page.locator('#characters-page')).toBeHidden()
  expect(await characterSessionRaw(page)).toBe('null')
  expect(await characterLibraryRaw(page)).toBe(JSON.stringify(saved))
  await page.getByRole('link', { name: t('en', 'shell.characters'), exact: true }).click()
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-save')).toHaveCount(0)
  expect(await characterLibraryRaw(page)).toBe(JSON.stringify(saved))
}
