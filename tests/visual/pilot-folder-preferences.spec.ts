import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'

// Independent GUI records only: no Host responses, private state or legacy-key migration.
const library: CharacterStorage = {
  folders: [{ id: 'legacy', name: 'Legacy Team' }, { id: 'crew', name: 'Cargo Team', open: false }, { id: 'open-team', name: 'Open Team', open: true }],
  characters: [
    { id: 'alpha', name: 'Alpha', folder: 'crew', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    { id: 'beta', name: 'Beta', folder: 'open-team', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
    { id: 'root', name: 'Fixture Root', folder: '', profile: { defaultLevel: 0, levels: {} } },
  ],
}
const picker = (page: Page) => page.locator('#pilot-dialog')
const folder = (page: Page, id: string) => picker(page).locator(`[data-pilot-folder="${id}"]`)
const characterFolder = (page: Page, name: string) => page.locator('.character-folder').filter({ has: page.locator('summary span', { hasText: name }) })
const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
const saved = async (page: Page) => JSON.parse((await raw(page))!) as CharacterStorage
async function openPicker(page: Page) {
  await page.locator('#pilot').click(); await expect(picker(page)).toBeVisible()
}
async function setup(page: Page, theme: string) {
  const root = resolve('dist')
  await page.addInitScript(({ key, library, theme }) => {
    localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(library))
    const original = Storage.prototype.setItem
    ;(window as unknown as { folderWrites: number }).folderWrites = 0
    Storage.prototype.setItem = function (name, value) {
      if (name === key) (window as unknown as { folderWrites: number }).folderWrites++
      return original.call(this, name, value)
    }
  }, { key: CHARACTER_KEY, library, theme })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://pilot-folders.localhost/**', route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
  })
  await page.goto('http://pilot-folders.localhost/#library')
  await page.locator('.library-row').first().click()
  await expect(page.locator('#pilot')).toBeVisible()
  await expect(page.locator('html')).toHaveCSS('color-scheme', theme)
}
async function fitState(page: Page, includeStorage = true) {
  return page.evaluate(({ key, includeStorage }) => ({
    title: document.querySelector('#editor-page h1')?.textContent,
    pilot: document.querySelector('#pilot')?.getAttribute('title'),
    undo: (document.querySelector('#undo') as HTMLButtonElement).disabled,
    redo: (document.querySelector('#redo') as HTMLButtonElement).disabled,
    save: document.querySelector('#save')?.textContent,
    notes: document.querySelector('#fit-notes-text')?.textContent,
    slots: [...document.querySelectorAll('.slot')].map(node => node.textContent),
    ...(includeStorage ? { storage: Object.fromEntries(Object.entries(localStorage).filter(([name]) => name !== key)) } : {}),
  }), { key: CHARACTER_KEY, includeStorage })
}
const flushToggle = (page: Page) => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)))
for (const theme of ['dark', 'light']) {
  test(`${theme}: shared picker preferences survive search, reentry and document replacement without fit/profile changes`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only, not reference capture')
    await setup(page, theme)
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill('Unsaved picker preference fixture')
    await page.locator('.fit-name-input').press('Enter')
    await expect(page.locator('#editor-page h1')).toHaveText('Unsaved picker preference fixture')
    const before = await fitState(page), initial = await raw(page)
    await openPicker(page)
    for (const [id, open] of [['crew', false], ['legacy', true], ['open-team', true]] as const) await expect(folder(page, id)).toHaveJSProperty('open', open)
    await flushToggle(page)
    expect(await raw(page)).toBe(initial)
    expect(await page.evaluate(() => (window as unknown as { folderWrites: number }).folderWrites)).toBe(0)
    // Real keyboard activation and pointer activation use the same native summary path.
    await folder(page, 'open-team').locator('summary').focus(); await page.keyboard.press('Enter')
    await expect.poll(async () => (await saved(page)).folders[2]!.open).toBe(false)
    await folder(page, 'legacy').locator('summary').click()
    await expect.poll(async () => (await saved(page)).folders[0]!.open).toBe(false)
    const preferences = await raw(page)
    for (const query of ['Cargo Team', 'Alpha', 'Alpha ']) {
      await picker(page).locator('input').fill(query)
      await expect(folder(page, 'crew')).toHaveJSProperty('open', true)
      if (query === 'Alpha') { await folder(page, 'crew').locator('summary').click(); await flushToggle(page) }
      expect(await raw(page)).toBe(preferences)
    }
    await picker(page).locator('input').fill('')
    await expect(folder(page, 'crew')).toHaveJSProperty('open', false)
    await expect(folder(page, 'open-team')).toHaveJSProperty('open', false)
    await page.keyboard.press('Escape'); await openPicker(page)
    await expect(folder(page, 'open-team')).toHaveJSProperty('open', false)
    await page.keyboard.press('Escape')
    expect(await fitState(page)).toEqual(before)
    expect((await saved(page)).characters).toEqual(library.characters)
    await page.locator('a[href="#characters"]').first().click()
    await expect(characterFolder(page, 'Open Team')).toHaveJSProperty('open', false)
    await characterFolder(page, 'Open Team').locator('summary').click()
    await expect.poll(async () => (await saved(page)).folders[2]!.open).toBe(true)
    await page.locator('a[href="#fitting"]').first().click(); await openPicker(page)
    await expect(folder(page, 'open-team')).toHaveJSProperty('open', true)
    await page.keyboard.press('Escape'); await page.reload(); await openPicker(page)
    await expect(folder(page, 'legacy')).toHaveJSProperty('open', false)
    await expect(folder(page, 'crew')).toHaveJSProperty('open', false)
    await expect(folder(page, 'open-team')).toHaveJSProperty('open', true)
    expect((await saved(page)).characters).toEqual(library.characters)
    await page.keyboard.press('Escape')
    await page.locator('a[href="#characters"]').first().click()
    await expect(characterFolder(page, 'Open Team')).toHaveJSProperty('open', true)
  })
  test(`${theme}: programmatic, detached, no-op and builtin toggles do not save a preference`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only')
    await setup(page, theme); await openPicker(page)
    const before = await raw(page)
    await folder(page, 'legacy').evaluate(node => {
      const element = node as HTMLDetailsElement
      element.dispatchEvent(new Event('toggle')); element.open = false
    })
    await flushToggle(page)
    await folder(page, 'legacy').locator('summary').evaluate(node => (node as HTMLElement).click())
    await flushToggle(page)
    await folder(page, 'crew').evaluate(node => {
      const element = node as HTMLDetailsElement
      element.remove(); element.open = true; element.dispatchEvent(new Event('toggle'))
    })
    await folder(page, 'default').locator('summary').click(); await flushToggle(page)
    expect(await raw(page)).toBe(before)
    expect(await page.evaluate(() => (window as unknown as { folderWrites: number }).folderWrites)).toBe(0)
    await page.keyboard.press('Escape')
    await openPicker(page)
    await expect(folder(page, 'legacy')).toHaveJSProperty('open', true)
    await expect(folder(page, 'crew')).toHaveJSProperty('open', false)
  })
  for (const failure of ['corrupt', 'unavailable', 'quota'] as const) {
    test(`${theme}: ${failure} writer failure retains original library and fit state`, async ({ page }, info) => {
      test.skip(info.project.name !== 'new', 'Production renderer only')
      await setup(page, theme); await openPicker(page)
      const initial = await raw(page), before = await fitState(page, false)
      await page.evaluate(({ key, failure }) => {
        const source = localStorage
        Object.defineProperty(window, 'folderOriginal', { value: () => Storage.prototype.getItem.call(source, key) })
        if (failure === 'corrupt') source.setItem(key, '{damaged after opening')
        else if (failure === 'unavailable') Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('Synthetic read denial') } })
        else Storage.prototype.setItem = () => { throw new Error('Synthetic quota') }
      }, { key: CHARACTER_KEY, failure })
      await folder(page, 'legacy').locator('summary').click()
      await expect(picker(page).getByRole('alert').filter({ hasText: '角色保存失败' })).toBeVisible()
      await expect(folder(page, 'legacy')).toHaveJSProperty('open', true)
      expect(await page.evaluate(() => (window as unknown as { folderOriginal(): string | null }).folderOriginal()))
        .toBe(failure === 'corrupt' ? '{damaged after opening' : initial)
      expect(await fitState(page, false)).toEqual(before)
      if (failure !== 'quota') {
        // Repairing the synthetic backing source must not clear this mounted consumer's latch.
        await page.evaluate(({ key, initial, failure }) => {
          if (failure === 'corrupt') localStorage.setItem(key, initial!)
        }, { key: CHARACTER_KEY, initial, failure })
        await page.keyboard.press('Escape'); await openPicker(page)
        await expect(picker(page).getByRole('alert')).not.toHaveCount(0)
        if (failure === 'corrupt') {
          await folder(page, 'legacy').locator('summary').click()
          await flushToggle(page)
          expect(await raw(page)).toBe(initial)
        }
      }
    })
  }
}
