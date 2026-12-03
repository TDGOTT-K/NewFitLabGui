import { expect, test } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { CHARACTER_DRAFT_KEY } from '../../src/lib/characters/session-draft'
import { t } from '../../src/lib/i18n/keyed/messages'

test('comparison confirmation, Cancel and unavailable retain selection, draft and saved bytes', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await page.addInitScript(key => {
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem(key, JSON.stringify({ characters: [
      { id: 'alpha', name: 'Synthetic Alpha', folder: '', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    ], folders: [] }))
  }, CHARACTER_KEY)
  await page.goto('/#characters')
  const active = page.locator('.character-person[data-id="alpha"]')
  await active.click()
  const saved = () => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  const session = () => page.evaluate(key => sessionStorage.getItem(key), CHARACTER_DRAFT_KEY)
  const original = await saved()
  const prompt = page.locator('.character-action-dialog')
  const open = async () => {
    await page.locator('#character-add').click()
    await page.getByRole('menuitem', { name: t('en', 'characters.comparisonCreate'), exact: true }).click()
    await expect(prompt).toContainText(t('en', 'characters.comparisonPrompt'))
  }
  const cancel = () => prompt.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  const confirm = () => prompt.getByRole('button', { name: t('en', 'characters.comparisonConfirm'), exact: true }).click()
  await open(); await cancel()
  await expect(prompt).toBeHidden()
  await expect(active).toHaveAttribute('aria-pressed', 'true')
  expect(await saved()).toBe(original)
  await open(); await confirm()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.comparisonUnavailable'))
  await expect(active).toHaveAttribute('aria-pressed', 'true')
  expect(await saved()).toBe(original)

  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
  await prompt.getByRole('textbox').fill('Synthetic dirty draft')
  await prompt.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
  await expect(page.locator('.character-edit-footer')).toContainText('Synthetic dirty draft')
  const beforeDraft = await session()
  expect(beforeDraft).toContain('Synthetic dirty draft')
  await open(); await cancel()
  await expect(prompt).toBeHidden()
  expect(await session()).toBe(beforeDraft)
  await open(); await confirm()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.comparisonDirty'))
  await expect(active).toHaveAttribute('aria-pressed', 'true')
  expect(await session()).toBe(beforeDraft)
  expect(await saved()).toBe(original)
})
