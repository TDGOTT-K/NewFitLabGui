import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY } from '../../src/lib/characters/model'

// GUI-only synthetic records: no Host responses or old/private storage.
const library = {
  folders: [{ id: 'legacy', name: 'Fixture Folder' }, { id: 'closed', name: 'Closed Folder', open: false }, { id: 'opened', name: 'Open Folder', open: true }],
  characters: [
    { id: 'alpha', name: 'Alpha', folder: 'legacy', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    { id: 'beta', name: 'Beta', folder: 'closed', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
    { id: 'gamma', name: 'Gamma', folder: 'opened', profile: { defaultLevel: 0, levels: { 3300: 4 } } },
  ],
}
async function setup(page: Page, theme: string) {
  const root = resolve('dist')
  await page.addInitScript(({ key, library, theme }) => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    localStorage.setItem('fitlab.theme', theme)
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(library))
  }, { key: CHARACTER_KEY, library, theme })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://character-folders.localhost/**', route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
  })
  await page.goto('http://character-folders.localhost/#characters')
  await expect(page.locator('#character-search')).toBeVisible()
}
const folder = (page: Page, name: string) => page.locator('.character-folder').filter({ has: page.locator('summary span', { hasText: name }) })
const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
const saved = async (page: Page) => JSON.parse((await raw(page))!) as typeof library
for (const theme of ['dark', 'light']) {
  test(`${theme}: folder toggles survive redraw, navigation and reload without changing profiles or legacy defaults`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer, not reference capture')
    await setup(page, theme)
    const initial = await raw(page)
    await expect(folder(page, 'Fixture Folder')).toHaveJSProperty('open', true)
    await expect(folder(page, 'Closed Folder')).toHaveJSProperty('open', false)
    await expect(folder(page, 'Open Folder')).toHaveJSProperty('open', true)
    await expect.poll(() => raw(page)).toBe(initial)
    await folder(page, 'Fixture Folder').locator('summary').click()
    await expect.poll(async () => (await saved(page)).folders[0]).toEqual({ ...library.folders[0], open: false })
    expect((await saved(page)).characters).toEqual(library.characters)
    await page.locator('a[href="#library"]').first().click()
    await page.locator('a[href="#characters"]').first().click()
    await expect(folder(page, 'Fixture Folder')).toHaveJSProperty('open', false)
    await page.reload()
    await expect(folder(page, 'Fixture Folder')).toHaveJSProperty('open', false)
    await page.locator('#character-search').fill('No matching folder')
    await expect(folder(page, 'Fixture Folder')).toHaveCount(0)
    await page.locator('#character-search').fill('')
    await expect(folder(page, 'Fixture Folder')).toHaveJSProperty('open', false)
    const summary = folder(page, 'Fixture Folder').locator('summary')
    // Measured against the full active old public CSS/handler, both themes.
    await expect(summary).toHaveCSS('padding', '9px 5px')
    await expect(summary).toHaveCSS('gap', '7px')
    await expect(summary).toHaveCSS('font-size', '12px')
    await expect(summary).toHaveCSS('line-height', '18px')
    await expect(summary.locator('svg')).toHaveCSS('width', '17px')
    expect(await summary.evaluate(node => getComputedStyle(node, '::before').content)).toBe('"▸"')
    await page.locator('#character-list').screenshot({ path: info.outputPath(`collapsed-${theme}.png`) })
    await folder(page, 'Fixture Folder').locator('summary').click()
    await expect.poll(async () => (await saved(page)).folders[0]!.open).toBe(true)
    await folder(page, 'Fixture Folder').getByRole('button', { name: '重命名文件夹', exact: true }).click()
    await page.getByRole('dialog').getByRole('textbox').fill('Renamed Fixture Folder')
    await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click()
    await expect(folder(page, 'Renamed Fixture Folder')).toHaveJSProperty('open', true)
    await page.reload()
    await expect(folder(page, 'Renamed Fixture Folder')).toHaveJSProperty('open', true)
    const after = await saved(page)
    expect(after.characters).toEqual(library.characters)
    expect(after.folders).toEqual([{ id: 'legacy', name: 'Renamed Fixture Folder', open: true }, ...library.folders.slice(1)])
  })
  test(`${theme}: search forces folders open but search-time toggles never replace stored preferences`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer, not reference capture')
    await setup(page, theme)
    const initial = await raw(page)
    for (const [name, query, preferred] of [['Closed Folder', 'Beta', false], ['Open Folder', 'Gamma', true], ['Fixture Folder', 'Alpha', true]] as const) {
      await page.locator('#character-search').fill(query)
      await expect(folder(page, name)).toHaveJSProperty('open', true)
      await folder(page, name).locator('summary').click()
      await expect(folder(page, name)).toHaveJSProperty('open', false)
      // Flush the asynchronous details toggle before clearing search.
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)))
      expect(await raw(page)).toBe(initial)
      await page.locator('#character-search').fill(query + ' ')
      await expect(folder(page, name)).toHaveJSProperty('open', true)
      expect(await raw(page)).toBe(initial)
      await page.locator('#character-search').fill('')
      await expect(folder(page, name)).toHaveJSProperty('open', preferred)
      expect(await raw(page)).toBe(initial)
    }
    await folder(page, '默认').locator('summary').click()
    await expect(folder(page, '默认')).toHaveJSProperty('open', false)
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(await raw(page)).toBe(initial)
    await page.reload()
    await expect(folder(page, '默认')).toHaveJSProperty('open', true)
    expect(await raw(page)).toBe(initial)
  })
  for (const failure of ['corrupt', 'unavailable', 'quota'] as const) {
    test(`${theme}: failed ${failure} persistence preserves originals and independent profiles`, async ({ page }, info) => {
      test.skip(info.project.name !== 'new', 'Production renderer, not reference capture')
      await setup(page, theme)
      const initial = await raw(page)
      await page.evaluate(({ key, failure }) => {
        const source = localStorage
        Object.defineProperty(window, 'readFolderFixture', { value: () => Storage.prototype.getItem.call(source, key) })
        if (failure === 'corrupt') localStorage.setItem(key, '{original damaged after load')
        else if (failure === 'unavailable') Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('synthetic denial') } })
        else Storage.prototype.setItem = () => { throw new DOMException('synthetic quota', 'QuotaExceededError') }
      }, { key: CHARACTER_KEY, failure })
      await folder(page, 'Fixture Folder').locator('summary').click()
      await expect(page.locator('#character-status')).toContainText('角色保存失败')
      const actual = await page.evaluate(() => (window as unknown as { readFolderFixture(): string | null }).readFolderFixture())
      expect(actual).toBe(failure === 'corrupt' ? '{original damaged after load' : initial)
      if (failure !== 'quota') await expect(page.locator('#character-storage-error')).toBeVisible()
    })
  }
}
