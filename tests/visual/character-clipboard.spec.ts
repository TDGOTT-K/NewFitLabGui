import { expect, test } from '@playwright/test'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import { characterRaw, clipboardName, clipboardProfile, legacyClipboardPayload, pasteClipboardText,
  pasteLegacyDraft, savePastedCharacter, storedCharacters, waitForClipboardCatalog } from '../helpers/character-clipboard'

const seed: CharacterStorage = { folders: [{ id: 'fixture-folder', name: 'Fixture Folder' }], characters: [
  { id: 'source', name: 'Alpha', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
] }
for (const theme of ['dark', 'light']) {
  test.describe(`${theme} legacy character clipboard`, () => {
    test.beforeEach(async ({ page }, info) => {
      test.skip(info.project.name !== 'new', 'Current GUI behavior only')
      await page.addInitScript(({ key, seed, theme }) => {
        localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
        if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(seed))
      }, { key: CHARACTER_KEY, seed, theme })
      await page.goto('/#characters'); await waitForClipboardCatalog(page)
    })
    test('old payload becomes an independent explicit-Save draft; new-format Copy still round-trips', async ({ page }, info) => {
      await pasteLegacyDraft(page)
      const person = await savePastedCharacter(page)
      expect((await storedCharacters(page)).characters).toEqual([seed.characters[0], person])
      expect(person.id).not.toBe('source')
      await page.locator('#character-list').screenshot({ path: info.outputPath('legacy-pasted-roster.png') })
      const copied = await page.locator('#character-list').evaluate(element => {
        const data = new DataTransfer(); element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }))
        return data.getData('text/plain')
      })
      expect(JSON.parse(copied)).toEqual({ format: 'newfitlab-gui-character', version: 1, name: clipboardName, profile: clipboardProfile })
      await pasteClipboardText(page, copied)
      await expect(page.locator('.character-edit-footer')).toContainText(clipboardName)
      await page.locator('#skill-search').fill('3300')
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(3).click()
      await page.locator('#character-save').click()
      await expect(page.locator('.character-edit-footer')).toHaveCount(0)
      const saved = await storedCharacters(page)
      expect(saved.characters.slice(0, 2)).toEqual([seed.characters[0], person])
      expect(saved.characters[2]!.profile).toEqual({ defaultLevel: 0, levels: { 3300: 4, 3301: 0 } })
      await page.locator('a[href="#library"]').first().click(); await page.locator('a[href="#characters"]').first().click()
      expect(await storedCharacters(page)).toEqual(saved)
      await page.reload(); expect(await storedCharacters(page)).toEqual(saved)
    })
    test('invalid old input never discards a dirty draft; valid paste honors discard cancellation', async ({ page }) => {
      await pasteLegacyDraft(page)
      const before = await characterRaw(page)
      await pasteClipboardText(page, JSON.stringify({ ...legacyClipboardPayload, skills: [{ skillTypeId: 99999999, level: 3 }] }))
      await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.clipboardInvalid'))
      await expect(page.locator('.character-edit-footer')).toContainText(clipboardName)
      await expect(page.locator('.character-action-dialog[open]')).toHaveCount(0)
      await pasteClipboardText(page, JSON.stringify({ ...legacyClipboardPayload, name: 'Cancelled replacement' }))
      await expect(page.locator('.character-action-dialog[open]')).toBeVisible()
      await page.getByRole('button', { name: t('zh-CN', 'workbenchTitle.cancel'), exact: true }).click()
      await expect(page.locator('.character-edit-footer')).toContainText(clipboardName)
      expect(await characterRaw(page)).toBe(before)
      await savePastedCharacter(page)
    })
    for (const failure of ['corrupt', 'unavailable', 'quota'] as const) {
      test(`${failure} Save preserves originals and the imported dirty draft`, async ({ page }) => {
        await pasteLegacyDraft(page)
        const before = await characterRaw(page)
        await page.evaluate(({ key, failure }) => {
          const storage = localStorage, get = Storage.prototype.getItem
          Object.assign(window, { readClipboardOriginal: () => get.call(storage, key) })
          if (failure === 'corrupt') storage.setItem(key, '{preserved corrupt original')
          else if (failure === 'unavailable') Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('synthetic denial') } })
          else Storage.prototype.setItem = () => { throw new Error('synthetic quota') }
        }, { key: CHARACTER_KEY, failure })
        await page.locator('#character-save').click()
        await expect(page.locator('#character-status')).toContainText('角色保存失败')
        await expect(page.locator('.character-edit-footer')).toContainText(clipboardName)
        expect(await page.evaluate(() => (window as unknown as { readClipboardOriginal(): string }).readClipboardOriginal()))
          .toBe(failure === 'corrupt' ? '{preserved corrupt original' : before)
        await expect(page.locator('.character-person')).toHaveCount(3)
      })
    }
  })
}
