import { expect, test } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { folderSummary } from '../helpers/character-folder-context'
import { dispatchPasteSave, expectSavedPaste, makePasteSaveDraft, pasteSaveFixture,
  pasteSaveLibrary, pasteSavePayload, pasteSaveRaw } from '../helpers/character-paste-save'

for (const theme of ['dark', 'light']) test.describe(`${theme} acknowledged character Paste`, () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Current GUI lifecycle only')
    await page.addInitScript(({ key, fixture, theme }) => {
      localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(fixture))
    }, { key: CHARACTER_KEY, fixture: pasteSaveFixture, theme })
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.goto('/#characters'); await expect(page.locator('[data-id=source]')).toBeVisible()
    await page.locator('[data-id=source]').click()
  })
  test('Copy→Paste saves once before success/selection, clears the draft, and survives reentry/reload', async ({ page }, info) => {
    const text = await page.locator('#character-list').evaluate(element => {
      const data = new DataTransfer(); element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }))
      return data.getData('text/plain')
    })
    expect(JSON.parse(text)).toEqual(pasteSavePayload)
    await page.evaluate(key => {
      const set = Storage.prototype.setItem, records: { selected: string | null; status: string | null }[] = []
      Storage.prototype.setItem = function (name, value) {
        if (name === key) records.push({ selected: document.querySelector('.character-person[aria-pressed=true]')?.getAttribute('data-id') ?? null,
          status: document.querySelector('#character-status')?.textContent ?? null })
        return set.call(this, name, value)
      }
      Object.assign(window, { pasteWriteRecords: records })
    }, CHARACTER_KEY)
    await dispatchPasteSave(page, text)
    const saved = await expectSavedPaste(page), acknowledged = await pasteSaveRaw(page)
    const writes = await page.evaluate(() => (window as unknown as { pasteWriteRecords: { selected: string; status: string }[] }).pasteWriteRecords)
    expect(writes).toHaveLength(1); expect(writes[0]!.selected).toBe('source'); expect(writes[0]!.status).not.toContain('已粘贴')
    await page.locator('#character-list').screenshot({ path: info.outputPath('acknowledged-paste.png') })
    await page.locator('a[href="#library"]').first().click(); await page.locator('a[href="#characters"]').first().click()
    await expect(page.locator('.character-person[aria-pressed=true]')).toHaveAttribute('data-id', saved.id)
    expect(await pasteSaveRaw(page)).toBe(acknowledged)
    await page.reload(); expect(await pasteSaveRaw(page)).toBe(acknowledged)
    await expect(page.locator(`[data-id="${saved.id}"]`)).toBeVisible(); await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  })
  test('repeated pending events cannot duplicate consent or a write; later deliberate Paste gets a unique copy name', async ({ page }) => {
    await dispatchPasteSave(page, undefined, 2); await expectSavedPaste(page)
    expect((await pasteSaveLibrary(page)).characters).toHaveLength(2)
    await dispatchPasteSave(page); await expectSavedPaste(page, 2)
    expect((await pasteSaveLibrary(page)).characters).toHaveLength(3)
    await makePasteSaveDraft(page); await dispatchPasteSave(page, undefined, 2)
    await expect(page.locator('.character-action-dialog[open]')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
    expect((await pasteSaveLibrary(page)).characters).toHaveLength(3)
  })
  test('keyboard Paste uses the active folder and the blank roster resets it', async ({ page }) => {
    await page.locator('[data-id=none]').click()
    const summary = folderSummary(page)
    await summary.click(); await expect(summary.locator('..')).not.toHaveAttribute('open')
    await summary.click(); await expect(summary.locator('..')).toHaveAttribute('open', '')
    await expect.poll(async () => (await pasteSaveLibrary(page)).folders[0]?.open).toBe(true)
    await dispatchPasteSave(page)
    await expectSavedPaste(page)
    await page.locator('#character-list').dispatchEvent('contextmenu', { clientX: 100, clientY: 700 })
    await page.keyboard.press('Escape')
    await dispatchPasteSave(page)
    await expectSavedPaste(page, 2, '')
  })
  test('editable input, inactive tab and another modal do not own a character Paste', async ({ page }) => {
    const before = await pasteSaveRaw(page)
    const claimed = await page.locator('#character-search').evaluate((element, text) => {
      const data = new DataTransfer(); data.setData('text/plain', text)
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
      element.dispatchEvent(event)
      return event.defaultPrevented
    }, JSON.stringify(pasteSavePayload))
    expect(claimed).toBe(false); expect(await pasteSaveRaw(page)).toBe(before)
    await page.locator('#plans-tab').click(); await expect(page.locator('#skills-panel')).toBeHidden()
    await dispatchPasteSave(page); expect(await pasteSaveRaw(page)).toBe(before)
    await page.locator('#skills-tab').click()
    await page.locator('#character-add').click()
    await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
    await dispatchPasteSave(page)
    await page.locator('[data-id=source]').dispatchEvent('keydown', { key: 'ContextMenu' })
    await expect(page.locator('.character-context-menu')).toHaveCount(0)
    await expect(page.locator('.character-action-dialog[open] input')).toHaveValue('')
    await page.keyboard.press('Escape')
    expect(await pasteSaveRaw(page)).toBe(before)
    await expect(page.locator('.character-person[aria-pressed=true]')).toHaveAttribute('data-id', 'source')
    await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  })
  test('invalid input does not discard a draft; Cancel preserves it and consent clears it only after saving', async ({ page }) => {
    await makePasteSaveDraft(page); const before = await pasteSaveRaw(page)
    for (const text of ['not JSON', JSON.stringify({ ...pasteSavePayload, profile: { defaultLevel: 6, levels: {} } }),
      JSON.stringify({ format: 'fitlab-character', version: 1, name: 'Malformed legacy input', skills: [{ skillTypeId: 3300, level: 6 }] })]) {
      await dispatchPasteSave(page, text)
      await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
      await expect(page.locator('.character-action-dialog[open]')).toHaveCount(0)
      expect(await pasteSaveRaw(page)).toBe(before)
    }
    await dispatchPasteSave(page); await expect(page.locator('.character-action-dialog[open]')).toBeVisible(); await page.keyboard.press('Escape')
    expect(await pasteSaveRaw(page)).toBe(before)
    await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
    await dispatchPasteSave(page); await page.locator('.character-action-dialog[open] button[type=submit]').click()
    await expectSavedPaste(page)
  })
  for (const failure of ['quota', 'corrupt', 'unavailable', 'changed'] as const) test(`${failure} after consent preserves the previous draft, selection and actual originals`, async ({ page }) => {
    await makePasteSaveDraft(page); await dispatchPasteSave(page)
    const expected = await page.evaluate(({ key, failure }) => {
      const storage = localStorage, get = Storage.prototype.getItem
      Object.assign(window, { originalPasteBytes: () => get.call(storage, key) })
      if (failure === 'quota') Storage.prototype.setItem = () => { throw new Error('isolated quota') }
      if (failure === 'corrupt') storage.setItem(key, '{retained corrupt bytes')
      if (failure === 'changed') { const other = JSON.parse(get.call(storage, key)!); other.characters[0].name = 'Other owner'; storage.setItem(key, JSON.stringify(other)) }
      if (failure === 'unavailable') Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('isolated denial') } })
      return get.call(storage, key)
    }, { key: CHARACTER_KEY, failure })
    await page.locator('.character-action-dialog[open] button[type=submit]').click()
    await expect(page.locator('#character-status')).toContainText('角色保存失败')
    await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
    await expect(page.locator('.character-person[aria-pressed=true]')).toHaveAttribute('data-id', 'source')
    expect(await page.evaluate(() => (window as unknown as { originalPasteBytes(): string }).originalPasteBytes())).toBe(expected)
    expect(await page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented })).toBe(true)
  })
  test('hide/reentry during discard consent invalidates ownership and never saves or replaces the draft', async ({ page }) => {
    await makePasteSaveDraft(page); const before = await pasteSaveRaw(page)
    await dispatchPasteSave(page)
    await page.evaluate(() => { location.hash = '#library' }); await expect(page.locator('#characters-page')).toBeHidden()
    await page.evaluate(() => { location.hash = '#characters' }); await expect(page.locator('#characters-page')).toBeVisible()
    await page.locator('.character-action-dialog[open] button[type=submit]').click()
    await expect(page.locator('.character-edit-footer')).toContainText('Retained draft')
    expect(await pasteSaveRaw(page)).toBe(before)
    await expect(page.locator('.character-person[aria-pressed=true]')).toHaveAttribute('data-id', 'source')
  })
})
