import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { beginNewCharacter, characterRaw, characterRow, destinationCancel, destinationFixture,
  destinationResetAndCopy, selectedFolderDestination } from '../helpers/character-new-folder'

async function setup(page: Page, theme: string) {
  const root = resolve('dist')
  await page.addInitScript(({ key, library, theme }) => {
    localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(library))
  }, { key: CHARACTER_KEY, library: destinationFixture, theme })
  await page.route('http://character-new-folder.localhost/**', route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
  })
  await page.goto('http://character-new-folder.localhost/#characters')
  await expect(characterRow(page, 'alpha')).toBeVisible()
}
for (const theme of ['dark', 'light']) {
  test(`${theme}: selected-folder New requires explicit Save and survives redraw, reentry and reload`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only')
    await setup(page, theme)
    const { saved, child } = await selectedFolderDestination(page)
    await page.reload()
    expect(JSON.parse((await characterRaw(page))!)).toEqual(saved)
    await expect(characterRow(page, child.id)).toBeVisible()
    await page.locator('#character-list').screenshot({ path: info.outputPath(`new-folder-${theme}.png`) })
  })
  test(`${theme}: ungrouped and built-in selection reset New; Copy keeps its own folder/profile`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only')
    await setup(page, theme); await destinationResetAndCopy(page)
  })
  test(`${theme}: name cancellation and cancelled selection never save or redirect the draft`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only')
    await setup(page, theme); await destinationCancel(page)
  })
  for (const failure of ['corrupt', 'unavailable', 'quota'] as const) {
    test(`${theme}: ${failure} explicit Save preserves the original and dirty folder-owned draft`, async ({ page }, info) => {
      test.skip(info.project.name !== 'new', 'Production renderer only')
      await setup(page, theme); await characterRow(page, 'alpha').click()
      await beginNewCharacter(page, 'Unwritten Child')
      const original = await characterRaw(page)
      await page.evaluate(({ key, failure }) => {
        const storage = localStorage, get = Storage.prototype.getItem
        Object.defineProperty(window, 'readDestinationFixture', { value: () => get.call(storage, key) })
        if (failure === 'corrupt') storage.setItem(key, '{preserved corrupt original')
        else if (failure === 'unavailable') Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('synthetic denial') } })
        else {
          const set = Storage.prototype.setItem
          Storage.prototype.setItem = function (name, value) {
            if (this === storage && name === key) throw new DOMException('synthetic library quota', 'QuotaExceededError')
            return set.call(this, name, value)
          }
        }
      }, { key: CHARACTER_KEY, failure })
      await page.locator('#character-save').click()
      await expect(page.locator('#character-status')).toContainText('角色保存失败')
      await expect(page.locator('.character-edit-footer')).toContainText('Unwritten Child')
      await expect(page.locator('.character-person')).toHaveCount(5)
      expect(await page.evaluate(() => (window as unknown as { readDestinationFixture(): string }).readDestinationFixture()))
        .toBe(failure === 'corrupt' ? '{preserved corrupt original' : original)
    })
  }
}
