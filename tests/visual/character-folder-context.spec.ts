import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import { assertMenuCancellation, folderContextFixture, folderMenu, folderRaw, folderSummary, openFolderMenu } from '../helpers/character-folder-context'

async function setup(page: Page, theme: string) {
  const root = resolve('dist')
  await page.addInitScript(({ key, fixture, theme }) => {
    localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(fixture))
  }, { key: CHARACTER_KEY, fixture: folderContextFixture, theme })
  await page.route('http://character-folder-context.localhost/**', route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
  })
  await page.goto('http://character-folder-context.localhost/#characters')
  await expect(folderSummary(page)).toBeVisible()
}
const dialog = (page: Page) => page.locator('.character-action-dialog[open]')
const rootActions = ['新建自定义角色', '创建 I～IV 技能对比角色', '新建文件夹', '从 EVE 官网导入']
test.beforeEach(({}, info) => test.skip(info.project.name !== 'new', 'Production renderer only'))
for (const theme of ['dark', 'light']) {
  test(`${theme}: pointer and keyboard folder menu cancel without selection, collapse or storage changes`, async ({ page }) => {
    await setup(page, theme)
    await assertMenuCancellation(page)
    await assertMenuCancellation(page, true)
    await assertMenuCancellation(page, 'ContextMenu')
    await page.locator('.character-person[data-id=alpha]').click({ button: 'right' })
    await expect(folderMenu(page).getByRole('menuitem').first()).toHaveText('修改名称')
    await page.keyboard.press('Escape')
    await page.locator('#character-list').dispatchEvent('contextmenu', { clientX: 100, clientY: 700 })
    await expect(folderMenu(page).getByRole('menuitem')).toHaveText(rootActions)
    await page.keyboard.press('Escape')
    await folderSummary(page, 'default').press('Shift+F10')
    await expect(folderMenu(page)).not.toHaveAttribute('data-folder-target')
    await expect(folderMenu(page).getByRole('menuitem')).toHaveText(rootActions)
    await page.keyboard.press('Escape')
  })
  test(`${theme}: explicit New here is a blank independent draft; only explicit Save writes its target folder`, async ({ page }) => {
    await setup(page, theme)
    await page.locator('.character-person[data-id=beta]').click()
    const before = await folderRaw(page)
    await openFolderMenu(page, 'fixture-folder', 'ContextMenu')
    await page.keyboard.press('ArrowDown')
    await expect(folderMenu(page).getByRole('menuitem', { name: '在此新建角色', exact: true })).toBeFocused()
    await page.keyboard.press('Space')
    await dialog(page).locator('input').fill('Explicit Folder Child'); await page.keyboard.press('Enter')
    expect(await folderRaw(page)).toBe(before)
    await page.locator('#character-save').click()
    const result = JSON.parse((await folderRaw(page))!) as CharacterStorage
    expect(result.characters.slice(0, 2)).toEqual(folderContextFixture.characters)
    expect(result.characters[2]).toMatchObject({ name: 'Explicit Folder Child', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: {} } })
    expect(result.characters[2]!.id).not.toBe('alpha'); expect(result.folders).toEqual(folderContextFixture.folders)
  })
  test(`${theme}: an externally changed folder prevents Save and retains the New-here draft`, async ({ page }) => {
    await setup(page, theme)
    await openFolderMenu(page)
    await folderMenu(page).getByRole('menuitem', { name: '在此新建角色', exact: true }).click()
    await dialog(page).locator('input').fill('Retained Folder Draft')
    await page.keyboard.press('Enter')
    const changed = await page.evaluate(key => {
      const library = JSON.parse(localStorage.getItem(key)!)
      library.folders[0].name = 'External rename'
      const raw = JSON.stringify(library)
      localStorage.setItem(key, raw)
      return raw
    }, CHARACTER_KEY)
    await page.locator('#character-save').click()
    await expect(page.locator('#character-status')).toContainText('角色保存失败')
    await expect(page.locator('.character-edit-footer')).toContainText('Retained Folder Draft')
    expect(await folderRaw(page)).toBe(changed)
  })
  test(`${theme}: folder rename targets its summary, preserves profiles and supports both prompt and dirty Cancel`, async ({ page }) => {
    await setup(page, theme); const before = await folderRaw(page)
    await openFolderMenu(page, 'other-folder'); await folderMenu(page).getByRole('menuitem', { name: '重命名文件夹', exact: true }).click()
    await expect(dialog(page).locator('input')).toHaveValue('Other Folder')
    await dialog(page).locator('input').fill('Cancelled'); await page.keyboard.press('Escape')
    expect(await folderRaw(page)).toBe(before); await expect(folderSummary(page, 'other-folder')).toBeFocused()
    await openFolderMenu(page, 'other-folder'); await folderMenu(page).getByRole('menuitem', { name: '重命名文件夹', exact: true }).click()
    await dialog(page).locator('input').fill('Renamed'); await page.keyboard.press('Enter')
    const saved = JSON.parse((await folderRaw(page))!) as CharacterStorage
    expect(saved.characters).toEqual(folderContextFixture.characters)
    expect(saved.folders).toEqual([folderContextFixture.folders[0], { id: 'other-folder', name: 'Renamed' }])
    await openFolderMenu(page); await folderMenu(page).getByRole('menuitem', { name: '在此新建角色', exact: true }).click()
    await dialog(page).locator('input').fill('Retained Dirty'); await page.keyboard.press('Enter')
    await openFolderMenu(page, 'other-folder'); await folderMenu(page).getByRole('menuitem', { name: '重命名文件夹', exact: true }).click()
    await dialog(page).getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.locator('.character-edit-footer')).toContainText('Retained Dirty')
    expect(JSON.parse((await folderRaw(page))!)).toEqual(saved)
  })
  test(`${theme}: confirmed synthetic folder retirement only ungroups that folder; Cancel writes nothing`, async ({ page }) => {
    await setup(page, theme); const before = await folderRaw(page)
    await openFolderMenu(page); await folderMenu(page).getByRole('menuitem').last().click(); await page.keyboard.press('Escape')
    expect(await folderRaw(page)).toBe(before)
    await openFolderMenu(page); await folderMenu(page).getByRole('menuitem').last().click()
    await dialog(page).getByRole('button', { name: '确定', exact: true }).click()
    expect(JSON.parse((await folderRaw(page))!)).toEqual({ folders: [folderContextFixture.folders[1]],
      characters: [{ ...folderContextFixture.characters[0], folder: '' }, folderContextFixture.characters[1]] })
  })
  for (const failure of ['quota', 'corrupt', 'changed', 'denied'] as const) {
    test(`${theme}: ${failure} during folder prompt preserves original bytes and roster`, async ({ page }) => {
      await setup(page, theme); const before = await folderRaw(page)
      await openFolderMenu(page); await folderMenu(page).getByRole('menuitem', { name: '重命名文件夹', exact: true }).click()
      const expected = await page.evaluate(({ key, failure }) => {
        const storage = localStorage, get = Storage.prototype.getItem, raw = get.call(storage, key)
        Object.assign(window, { folderContextOriginal: () => get.call(storage, key) })
        if (failure === 'quota') Storage.prototype.setItem = () => { throw new DOMException('isolated quota', 'QuotaExceededError') }
        if (failure === 'corrupt') storage.setItem(key, '{retained corrupt original')
        if (failure === 'changed') { const data = JSON.parse(raw!); data.characters[0].name = 'Other owner'; storage.setItem(key, JSON.stringify(data)) }
        if (failure === 'denied') Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('isolated denial') } })
        return get.call(storage, key)
      }, { key: CHARACTER_KEY, failure })
      await dialog(page).locator('input').fill('Must not overwrite'); await page.keyboard.press('Enter')
      await expect(page.locator('#character-status')).toContainText('角色保存失败')
      expect(await page.evaluate(() => (window as unknown as { folderContextOriginal(): string }).folderContextOriginal())).toBe(expected)
      await expect(folderSummary(page)).toContainText('Fixture Folder')
      if (failure === 'quota' || failure === 'denied') expect(expected).toBe(before)
    })
  }
  test(`${theme}: menu Paste saves to its folder while denial and invalid input never write`, async ({ page }) => {
    await setup(page, theme); const before = await folderRaw(page)
    const attempts = [
      [null, 'characters.clipboardReadFailed'],
      ['invalid JSON', 'characters.clipboardEmpty'],
      [JSON.stringify({ format: 'fitlab-character', version: 1, name: 'Requires catalog', skills: [{ skillTypeId: 3300, level: 3 }] }), 'characters.skillsUnavailable'],
    ] as const
    for (const [text, message] of attempts) {
      await page.evaluate(text => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => {
        if (text === null) throw new Error('isolated read denial'); return text
      } } }), text)
      await openFolderMenu(page); await folderMenu(page).getByRole('menuitem', { name: '粘贴', exact: true }).click()
      await expect(page.locator('#character-status')).toHaveText(t('zh-CN', message))
      await expect(page.locator('.character-edit-footer')).toHaveCount(0)
      expect(await folderRaw(page)).toBe(before)
    }
    await page.locator('[data-id=beta]').click()
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      readText: async () => JSON.stringify({ format: 'newfitlab-gui-character', version: 1, name: 'Independent',
        profile: { defaultLevel: 5, levels: { 3300: 0 } } }),
    } }))
    await openFolderMenu(page)
    await folderMenu(page).getByRole('menuitem', { name: '粘贴', exact: true }).click()
    await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.pasted', { name: 'Independent · 副本' }))
    await expect(page.locator('.character-edit-footer')).toHaveCount(0)
    const result = JSON.parse((await folderRaw(page))!) as CharacterStorage
    expect(result.characters[2]).toMatchObject({ folder: 'fixture-folder', profile: { defaultLevel: 5, levels: { 3300: 0 } } })
    expect(result.characters.slice(0, 2)).toEqual(folderContextFixture.characters)
  })
  for (const outcome of ['resolve', 'reject'] as const) test(`${theme}: busy scope and stale clipboard ${outcome} after hide/reentry cannot replace data, status or focus`, async ({ page }) => {
    await setup(page, theme); const before = await folderRaw(page)
    await page.evaluate(outcome => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: () => new Promise<string>((resolve, reject) => {
      Object.assign(window, { completeFolderRead: () => outcome === 'reject' ? reject(new Error('isolated late denial')) : resolve(JSON.stringify({ format: 'newfitlab-gui-character', version: 1, name: 'Late', profile: { defaultLevel: 0, levels: {} } })) })
    }) } }), outcome)
    await openFolderMenu(page); await folderMenu(page).getByRole('menuitem').first().click()
    await folderSummary(page).dispatchEvent('contextmenu', { clientX: 100, clientY: 200 })
    await expect(folderMenu(page)).toHaveCount(0)
    await page.evaluate(() => { location.hash = '#library' })
    await expect(page.locator('#characters-page')).toBeHidden()
    await page.evaluate(() => { location.hash = '#characters' })
    await expect(page.locator('#characters-page')).toBeVisible()
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      readText: () => new Promise<string>(resolve => {
        Object.assign(window, { completeNewerFolderRead: () => resolve(JSON.stringify({
          format: 'newfitlab-gui-character', version: 1, name: 'Current', profile: { defaultLevel: 0, levels: {} },
        })) })
      }),
    } }))
    await openFolderMenu(page, 'other-folder')
    await folderMenu(page).getByRole('menuitem').first().click()
    await page.waitForFunction(() => 'completeNewerFolderRead' in window)
    await page.locator('#character-search').focus()
    const status = await page.locator('#character-status').textContent()
    await page.evaluate(() => (window as unknown as { completeFolderRead(): void }).completeFolderRead())
    expect(await folderRaw(page)).toBe(before)
    await expect(folderMenu(page)).toHaveCount(0); await expect(page.locator('.character-edit-footer')).toHaveCount(0)
    await expect(page.locator('#character-search')).toBeFocused()
    await expect(page.locator('#character-status')).toHaveText(status ?? '')
    await folderSummary(page).dispatchEvent('contextmenu', { clientX: 100, clientY: 200 })
    await expect(folderMenu(page)).toHaveCount(0)
    await page.evaluate(() => (window as unknown as { completeNewerFolderRead(): void }).completeNewerFolderRead())
    await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.pasted', { name: 'Current · 副本' }))
    await expect(page.locator('.character-edit-footer')).toHaveCount(0)
    const saved = JSON.parse((await folderRaw(page))!) as CharacterStorage
    expect(saved.characters.slice(0, 2)).toEqual(folderContextFixture.characters)
    expect(saved.characters).toHaveLength(3)
    expect(saved.characters[2]).toMatchObject({ name: 'Current · 副本', folder: 'other-folder' })
  })
  test(`${theme}: folder Import keeps the existing unavailable provider boundary and dirty Cancel`, async ({ page }) => {
    await setup(page, theme); const before = await folderRaw(page)
    await openFolderMenu(page); await folderMenu(page).getByRole('menuitem', { name: '从 EVE 官网导入', exact: true }).click()
    await expect(page.locator('#character-status')).not.toBeEmpty()
    expect(await folderRaw(page)).toBe(before)
    await openFolderMenu(page); await folderMenu(page).getByRole('menuitem', { name: '在此新建角色', exact: true }).click()
    await dialog(page).locator('input').fill('Retained Import Cancel'); await page.keyboard.press('Enter')
    await openFolderMenu(page); await folderMenu(page).getByRole('menuitem', { name: '从 EVE 官网导入', exact: true }).click()
    await dialog(page).getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.locator('.character-edit-footer')).toContainText('Retained Import Cancel')
    expect(await folderRaw(page)).toBe(before)
  })
  test(`${theme}: menu anchors to its summary, uses roster menu styles and clamps to the viewport`, async ({ page }, info) => {
    await setup(page, theme); await openFolderMenu(page, 'fixture-folder', true)
    const summary = (await folderSummary(page).boundingBox())!
    const anchored = (await folderMenu(page).boundingBox())!
    expect(Math.abs(anchored.x - summary.x)).toBeLessThan(1)
    expect(Math.abs(anchored.y - summary.y - summary.height)).toBeLessThan(1)
    await expect(folderMenu(page)).toHaveCSS('position', 'fixed')
    await expect(folderMenu(page)).toHaveCSS('padding', '5px')
    await expect(folderMenu(page)).toHaveCSS('min-width', '175px')
    await expect(folderMenu(page).getByRole('menuitem').first()).toHaveCSS('padding', '8px 10px')
    await folderMenu(page).screenshot({ path: info.outputPath(`folder-context-${theme}.png`) })
    await page.keyboard.press('Escape')
    await folderSummary(page).dispatchEvent('contextmenu', { clientX: 1439, clientY: 899 })
    await expect(folderMenu(page).getByRole('menuitem').first()).toBeFocused()
    const box = (await folderMenu(page).boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(8); expect(box.y).toBeGreaterThanOrEqual(8)
    expect(box.x + box.width).toBeLessThanOrEqual(1432); expect(box.y + box.height).toBeLessThanOrEqual(892)
  })
}
