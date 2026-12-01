import { expect, test } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import { characterRaw, clipboardName, clipboardProfile, legacyClipboardPayload, pasteClipboardText,
  pasteLegacyCharacter, storedCharacters, waitForClipboardCatalog } from '../helpers/character-clipboard'
import { makePasteSaveDraft } from '../helpers/character-paste-save'

const seed: CharacterStorage = { folders: [{ id: 'fixture-folder', name: 'Fixture Folder' }], characters: [
  { id: 'source', name: 'Alpha', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
] }
for (const theme of ['dark', 'light']) {
  test.describe(`${theme} legacy character clipboard`, () => {
    test.beforeEach(async ({ page }, info) => {
      test.skip(info.project.name !== 'new', 'Production renderer only')
      await page.addInitScript(({ key, seed, theme }) => {
        localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
        if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(seed))
        // Exercise the production adapter with isolated catalog responses. Native tests use the pinned Host.
        const ok = (result: unknown) => Promise.resolve({ ok: true, result })
        const skills = [3300, 3301].map(typeId => ({
          typeId, categoryId: 16, groupId: 255, name: `Fixture skill ${typeId}`, published: true,
        }))
        const emptyPage = () => ok({ offset: 0, total: 0, types: [] })
        Object.assign(window, { fitlabEngine: {
          engineInfo: () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'clipboard-fixture', dataBuild: 3503375,
            dataSourceSha256: 'a'.repeat(64), unsupported: [], categories: [
              { categoryId: 16, groups: [{ groupId: 255, name: 'Fixture skills', published: true }] },
            ] }),
          searchCatalog: ({ categoryId }: { categoryId?: number }) =>
            categoryId === 16 ? ok({ offset: 0, total: skills.length, types: skills }) : emptyPage(),
          catalogCharges: emptyPage,
        } })
      }, { key: CHARACTER_KEY, seed, theme })
      const root = resolve('dist')
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.route('http://character-clipboard.localhost/**', route => {
        const path = new URL(route.request().url()).pathname
        const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
        return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
      })
      await page.goto('http://character-clipboard.localhost/#characters')
      await waitForClipboardCatalog(page)
    })
    test('folder Paste saves a legacy character in the chosen folder', async ({ page }, info) => {
      const person = await pasteLegacyCharacter(page, 'fixture-folder')
      await page.locator('#character-list').screenshot({ path: info.outputPath('legacy-folder-saved.png') })
      expect((await storedCharacters(page)).characters).toEqual([seed.characters[0], person])
      expect(person.id).not.toBe(seed.characters[0]!.id)
    })
    test('old payload saves an independent copy and new-format Copy still round-trips', async ({ page }, info) => {
      const person = await pasteLegacyCharacter(page)
      expect((await storedCharacters(page)).characters).toEqual([seed.characters[0], person])
      expect(person.id).not.toBe('source')
      await page.locator('#character-list').screenshot({ path: info.outputPath('legacy-pasted-roster.png') })
      const copied = await page.locator('#character-list').evaluate(element => {
        const data = new DataTransfer(); element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }))
        return data.getData('text/plain')
      })
      expect(JSON.parse(copied)).toEqual({ format: 'newfitlab-gui-character', version: 1, name: clipboardName, profile: clipboardProfile })
      await pasteClipboardText(page, copied)
      await expect(page.locator('.character-edit-footer')).toHaveCount(0)
      await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.pasted', { name: clipboardName + ' · 副本' }))
      const next = (await storedCharacters(page)).characters[2]!
      expect(next.profile).toEqual(clipboardProfile)
      await page.locator(`[data-id="${next.id}"]`).click({ button: 'right' })
      await page.getByRole('menuitem', { name: t('zh-CN', 'characters.edit'), exact: true }).click()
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
      await makePasteSaveDraft(page)
      const before = await characterRaw(page)
      await pasteClipboardText(page, JSON.stringify({ ...legacyClipboardPayload, skills: [{ skillTypeId: 99999999, level: 3 }] }))
      await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.clipboardInvalid'))
      await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
      await expect(page.locator('.character-action-dialog[open]')).toHaveCount(0)
      await pasteClipboardText(page, JSON.stringify({ ...legacyClipboardPayload, name: 'Cancelled replacement' }))
      await expect(page.locator('.character-action-dialog[open]')).toBeVisible()
      await page.getByRole('button', { name: t('zh-CN', 'workbenchTitle.cancel'), exact: true }).click()
      await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
      expect(await characterRaw(page)).toBe(before)
    })
    for (const failure of ['corrupt', 'unavailable', 'quota'] as const) {
      test(`${failure} Paste preserves originals and the prior dirty draft`, async ({ page }) => {
        await makePasteSaveDraft(page)
        await pasteClipboardText(page, JSON.stringify(legacyClipboardPayload))
        const consent = page.locator('.character-action-dialog[open]')
        await expect(consent).toBeVisible()
        const before = await characterRaw(page)
        await page.evaluate(({ key, failure }) => {
          const storage = localStorage, get = Storage.prototype.getItem
          Object.assign(window, { readClipboardOriginal: () => get.call(storage, key) })
          if (failure === 'corrupt') storage.setItem(key, '{preserved corrupt original')
          else if (failure === 'unavailable') Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('synthetic denial') } })
          else {
            const set = Storage.prototype.setItem
            Storage.prototype.setItem = function (name, value) {
              if (this === storage && name === key) throw new Error('synthetic library quota')
              return set.call(this, name, value)
            }
          }
        }, { key: CHARACTER_KEY, failure })
        await consent.locator('button[type=submit]').click()
        await expect(page.locator('#character-status')).toContainText('角色保存失败')
        await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
        expect(await page.evaluate(() => (window as unknown as { readClipboardOriginal(): string }).readClipboardOriginal()))
          .toBe(failure === 'corrupt' ? '{preserved corrupt original' : before)
        await expect(page.locator('.character-person')).toHaveCount(3)
      })
    }
  })
}
