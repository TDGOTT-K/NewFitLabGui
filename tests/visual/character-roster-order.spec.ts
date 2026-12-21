import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'

// Synthetic GUI records only; the production renderer has no Host bridge here.
const library: CharacterStorage = {
  folders: [{ id: 'fixture', name: 'Fixture Folder' }],
  characters: [
    { id: 'alpha', name: 'Alpha', folder: 'fixture', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    { id: 'beta', name: 'Beta', folder: 'fixture', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
    { id: 'root', name: 'Root', folder: '', profile: { defaultLevel: 0, levels: { 3300: 4 } } },
  ],
}
const row = (page: Page, id: string) => page.locator(`.character-person[data-id="${id}"]`)
const rows = (page: Page) => page.locator('.character-folder').filter({ hasText: 'Fixture Folder' }).locator('.character-person')
const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
const saved = async (page: Page) => JSON.parse((await raw(page))!) as CharacterStorage
const order = (page: Page) => rows(page).evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.id))
async function setup(page: Page, theme: string) {
  const root = resolve('dist')
  await page.addInitScript(({ key, library, theme }) => {
    localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(library))
    localStorage.setItem('fitlab-pilot-folders', 'legacy-sentinel')
  }, { key: CHARACTER_KEY, library, theme })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://character-order.localhost/**', route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
  })
  await page.goto('http://character-order.localhost/#characters')
  await expect(row(page, 'alpha')).toBeVisible()
}
// Expose intermediate native drag events to inspect the old two-pixel insertion marker.
async function dragEvent(page: Page, id: string, type: string, after = false) {
  return row(page, id).evaluate((node, { type, after }) => {
    const rect = node.getBoundingClientRect()
    return node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: new DataTransfer(),
      clientY: after ? rect.bottom - 2 : rect.top + 2 }))
  }, { type, after })
}
for (const theme of ['dark', 'light']) {
  test(`${theme}: actual before/after drag persists through redraw, reentry, reload and edit Save`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only')
    await setup(page, theme)
    await row(page, 'alpha').click()
    await row(page, 'beta').dragTo(row(page, 'alpha'), { targetPosition: { x: 5, y: 2 } })
    await expect.poll(() => order(page)).toEqual(['beta', 'alpha'])
    expect((await saved(page)).characters).toEqual([library.characters[1], library.characters[0], library.characters[2]])
    expect((await saved(page)).folders).toEqual(library.folders)
    await expect(row(page, 'alpha')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.character-edit-footer')).toHaveCount(0)
    await page.locator('#character-search').fill('Alpha'); await page.locator('#character-search').fill('')
    await page.locator('a[href="#library"]').first().click(); await page.locator('a[href="#characters"]').first().click()
    await page.reload()
    expect(await order(page)).toEqual(['beta', 'alpha'])
    await row(page, 'beta').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '编辑角色', exact: true }).click()
    await page.locator('#character-save').click()
    await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.saved'))
    expect(await order(page)).toEqual(['beta', 'alpha'])
    const height = (await row(page, 'alpha').boundingBox())!.height
    await row(page, 'beta').dragTo(row(page, 'alpha'), { targetPosition: { x: 5, y: height - 2 } })
    await expect.poll(() => order(page)).toEqual(['alpha', 'beta'])
    expect(await saved(page)).toEqual(library)
    await page.reload(); expect(await order(page)).toEqual(['alpha', 'beta'])
    expect(await page.evaluate(() => localStorage.getItem('fitlab-pilot-folders'))).toBe('legacy-sentinel')
    await page.locator('#character-list').screenshot({ path: info.outputPath(`reordered-${theme}.png`) })
  })
  test(`${theme}: insertion marker matches old CSS; self, external, cross-folder, leave and Escape cancel without writes`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only')
    await setup(page, theme)
    const initial = await raw(page)
    await dragEvent(page, 'alpha', 'drop') // External text is not an internal row drag.
    await dragEvent(page, 'beta', 'dragstart')
    await dragEvent(page, 'alpha', 'dragover')
    const accent = await row(page, 'alpha').evaluate(node => getComputedStyle(node).getPropertyValue('--accent').trim())
    const color = await row(page, 'alpha').evaluate((node, accent) => {
      const marker = document.createElement('span'); marker.style.color = accent; node.append(marker)
      const value = getComputedStyle(marker).color; marker.remove(); return value
    }, accent)
    await expect(row(page, 'alpha')).toHaveCSS('box-shadow', `${color} 0px 2px 0px 0px inset`)
    await row(page, 'alpha').screenshot({ path: info.outputPath(`before-marker-${theme}.png`) })
    await dragEvent(page, 'alpha', 'dragover', true)
    await expect(row(page, 'alpha')).toHaveCSS('box-shadow', `${color} 0px -2px 0px 0px inset`)
    await row(page, 'alpha').screenshot({ path: info.outputPath(`after-marker-${theme}.png`) })
    await dragEvent(page, 'alpha', 'dragleave')
    await expect(row(page, 'alpha')).not.toHaveClass(/drop-target/)
    await dragEvent(page, 'beta', 'drop') // Self drop.
    await dragEvent(page, 'beta', 'dragstart'); await dragEvent(page, 'root', 'drop')
    await dragEvent(page, 'beta', 'dragstart'); await dragEvent(page, 'alpha', 'dragover')
    await page.keyboard.press('Escape'); await dragEvent(page, 'alpha', 'drop')
    await dragEvent(page, 'beta', 'dragstart'); await dragEvent(page, 'beta', 'dragend'); await dragEvent(page, 'alpha', 'drop')
    expect(await raw(page)).toBe(initial)
    expect(await order(page)).toEqual(['alpha', 'beta'])
    await expect(page.locator('.drop-target')).toHaveCount(0)
    await row(page, 'alpha').click(); await page.keyboard.press('ArrowDown')
    await expect(row(page, 'beta')).toHaveAttribute('aria-pressed', 'true')
    await row(page, 'beta').focus(); await page.keyboard.press('Shift+F10')
    await expect(page.getByRole('menu')).toBeVisible(); await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    expect(await raw(page)).toBe(initial)
  })
  test(`${theme}: reorder never discards or implicitly saves a dirty draft; existing leave guard remains active`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only')
    await setup(page, theme)
    await row(page, 'alpha').click({ button: 'right' }); await page.getByRole('menuitem', { name: '创建副本', exact: true }).click()
    await page.getByRole('dialog').getByRole('textbox').fill('Unsaved Draft'); await page.keyboard.press('Enter')
    await row(page, 'beta').dragTo(row(page, 'alpha'), { targetPosition: { x: 5, y: 2 } })
    await expect.poll(() => order(page)).toEqual(['beta', 'alpha'])
    await expect(page.locator('.character-edit-footer')).toContainText('Unsaved Draft')
    expect((await saved(page)).characters).toHaveLength(3)
    await page.locator('a[href="#library"]').first().click()
    await expect(page.getByRole('dialog')).toContainText('未保存的修改')
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.locator('.character-edit-footer')).toContainText('Unsaved Draft')
    await page.getByRole('button', { name: '结束编辑', exact: true }).click()
    await page.getByRole('button', { name: '放弃修改', exact: true }).click()
    expect((await saved(page)).characters).toEqual([library.characters[1], library.characters[0], library.characters[2]])
  })
  for (const failure of ['corrupt', 'unavailable', 'quota'] as const) {
    test(`${theme}: ${failure} reorder persistence preserves the exact original and displayed order`, async ({ page }, info) => {
      test.skip(info.project.name !== 'new', 'Production renderer only')
      await setup(page, theme)
      const initial = await raw(page)
      await page.evaluate(({ key, failure }) => {
        const source = localStorage
        Object.defineProperty(window, 'readOrderFixture', { value: () => Storage.prototype.getItem.call(source, key) })
        if (failure === 'corrupt') localStorage.setItem(key, '{original damaged after load')
        else if (failure === 'unavailable') Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('synthetic denial') } })
        else Storage.prototype.setItem = () => { throw new DOMException('synthetic quota', 'QuotaExceededError') }
      }, { key: CHARACTER_KEY, failure })
      await row(page, 'beta').dragTo(row(page, 'alpha'), { targetPosition: { x: 5, y: 2 } })
      await expect(page.locator('#character-status')).toContainText('角色保存失败')
      expect(await order(page)).toEqual(['alpha', 'beta'])
      expect(await page.evaluate(() => (window as unknown as { readOrderFixture(): string | null }).readOrderFixture()))
        .toBe(failure === 'corrupt' ? '{original damaged after load' : initial)
      await expect(page.locator('.drop-target')).toHaveCount(0)
    })
  }
}
