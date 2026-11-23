import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'

// Synthetic GUI roster only; no Host success, skill totals or private/legacy data.
const library: CharacterStorage = {
  folders: [{ id: 'crew', name: 'Cargo Team' }, { id: 'empty', name: 'Empty Bay' }],
  characters: [
    { id: 'alpha', name: 'Fixture Alpha', folder: 'crew', profile: { defaultLevel: 0, levels: { 3300: 0 } } },
    { id: 'root', name: 'Fixture Root', folder: '', profile: { defaultLevel: 0, levels: {} } },
  ],
}
const folder = (page: Page, name: string) => page.locator('#pilot-dialog details').filter({ has: page.locator('summary', { hasText: name }) })
async function setup(page: Page, language: Language, theme: string) {
  const root = resolve('dist')
  await page.addInitScript(({ key, library, language, theme }) => {
    localStorage.setItem('fitlab-language', language); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem(key, JSON.stringify(library))
  }, { key: CHARACTER_KEY, library, language, theme })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://pilot-empty.localhost/**', route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
  })
  await page.goto('http://pilot-empty.localhost/#library')
  await page.locator('.library-row').first().click()
  await expect(page.locator('#pilot')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', language)
  await expect(page.locator('html')).toHaveCSS('color-scheme', theme)
}
async function state(page: Page) {
  return page.evaluate(() => ({
    storage: { ...localStorage }, title: document.querySelector('#editor-page h1')?.textContent,
    pilot: document.querySelector('#pilot')?.getAttribute('title'),
    undo: (document.querySelector('#undo') as HTMLButtonElement).disabled,
    redo: (document.querySelector('#redo') as HTMLButtonElement).disabled,
    save: document.querySelector('#save')?.textContent,
    notes: document.querySelector('#fit-notes-text')?.textContent,
    slots: [...document.querySelectorAll('.slot')].map(node => node.textContent),
  }))
}
for (const theme of ['dark', 'light']) for (const language of Object.keys(languages) as Language[]) {
  test(`${theme}/${language}: matching empty folder owns its hint, not global no-results`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only; never reference capture')
    await setup(page, language, theme)
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill('Unsaved empty-folder fixture')
    await page.locator('.fit-name-input').press('Enter')
    await expect(page.locator('#editor-page h1')).toHaveText('Unsaved empty-folder fixture')
    const before = await state(page)
    await page.locator('#pilot').click()
    const picker = page.locator('#pilot-dialog'), search = picker.locator('input')
    const empty = folder(page, 'Empty Bay'), crew = folder(page, 'Cargo Team')
    const globalEmpty = picker.locator('.pilot-tree > .pilot-empty')
    const hint = empty.locator(':scope > .pilot-empty')
    await expect(empty).toHaveJSProperty('open', true)
    await expect(empty.locator('summary small')).toHaveText('0')
    await expect(hint).toHaveText(t(language, 'pilotSelection.folderEmpty'))
    await expect(hint).toBeVisible()
    await expect(globalEmpty).toHaveCount(0)
    await expect(crew.locator('[data-pilot-id="alpha"]')).toHaveCount(1)
    await expect(crew.locator('.pilot-empty')).toHaveCount(0)
    await expect(picker.locator('.pilot-root > [data-pilot-id="root"]')).toHaveCount(1)
    await expect(picker.locator('[data-pilot-id="none"]')).toHaveAttribute('aria-current', 'true')
    // Frozen style.css .pilot-empty: padding15px/font11px/--muted; div has no p margin.
    await expect(hint).toHaveCSS('padding', '15px')
    await expect(hint).toHaveCSS('margin', '0px')
    await expect(hint).toHaveCSS('font-size', '11px')
    await expect(hint).toHaveCSS('line-height', '16.5px')
    await expect(hint).toHaveCSS('font-weight', '400')
    expect(await hint.evaluate(node => {
      const style = getComputedStyle(node)
      const muted = getComputedStyle(document.querySelector('#pilot-dialog .pilot-picker-footer')!).color
      return { muted: style.color === muted, wraps: style.whiteSpace === 'normal', fits: node.scrollWidth <= node.clientWidth }
    })).toEqual({ muted: true, wraps: true, fits: true })
    // No drag/context promise or affordance is introduced by this presentation child.
    await expect(hint.locator('button, [draggable], [role="menu"]')).toHaveCount(0)
    for (const query of ['Empty Bay', '  empty bay  ']) {
      await search.fill(query)
      await expect(picker.locator('details')).toHaveCount(1)
      await expect(hint).toBeVisible()
      await expect(globalEmpty).toHaveCount(0)
      await expect(picker.locator('[data-pilot-id]')).toHaveCount(0)
    }
    await search.fill('No fixture matches')
    await expect(picker.locator('details')).toHaveCount(0)
    await expect(globalEmpty).toHaveText(t(language, 'pilotSelection.empty'))
    await expect(globalEmpty).toBeVisible()
    for (const query of ['Cargo Team', 'Fixture Alpha']) {
      await search.fill(query)
      await expect(picker.locator('details')).toHaveCount(1)
      await expect(crew.locator('[data-pilot-id="alpha"]')).toBeVisible()
      await expect(picker.locator('.pilot-empty')).toHaveCount(0)
      await expect(picker.locator('.pilot-root [data-pilot-id]')).toHaveCount(0)
    }
    await search.fill('Fixture Root')
    await expect(picker.locator('details')).toHaveCount(0)
    await expect(picker.locator('.pilot-root > [data-pilot-id="root"]')).toBeVisible()
    await expect(globalEmpty).toHaveCount(0)
    // Localized builtin folder lookup still renders its real rows, not an empty hint.
    await search.fill(t(language, 'characters.defaultFolder'))
    await expect(picker.locator('details')).toHaveCount(1)
    await expect(picker.locator('[data-pilot-id]')).toHaveCount(2)
    await expect(picker.locator('.pilot-empty')).toHaveCount(0)
    await search.fill('')
    await expect(hint).toBeVisible()
    await expect(picker.locator('[data-pilot-id]')).toHaveCount(4)
    await page.keyboard.press('Escape')
    await expect(picker).toBeHidden()
    await expect(page.locator('#pilot')).toBeFocused()
    expect(await state(page)).toEqual(before)
  })
}
