import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { AVATAR_KEY, BUILTIN_AVATARS } from '../../src/lib/characters/avatars'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'

// Isolated GUI presentation controls only. No Host bridge, personal state or engine values.
const saved: CharacterStorage = { folders: [], characters: [
  { id: 'fixture-0', name: 'Synthetic Alpha', folder: '', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
  { id: 'fixture-1', name: 'Synthetic Beta', folder: '', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
] }
const raw = JSON.stringify(saved)
const existing = JSON.stringify({ version: 1, entries: [{ owner: { kind: 'saved', id: 'fixture-0' }, avatar: 'shield' }] })
const fitKey = 'synthetic-avatar-fit-snapshot-control', fitRaw = JSON.stringify({ profile: { defaultLevel: 5, levels: { 3300: 0 } } })
type Failure = 'none' | 'read' | 'quota'
interface AvatarControls {
  reads: string[]; writes: [string, string][]; failure: Failure
  peek(): { avatar: string | null; characters: string | null; fit: string | null }
}
declare global { interface Window { avatarPickerFixture: AvatarControls } }
const errors = new WeakMap<Page, string[]>()
const picker = (page: Page) => page.locator('.pilot-avatar-dialog')
const trigger = (page: Page) => page.locator('#character-avatar')
const portrait = (page: Page) => trigger(page).locator('svg')
const row = (page: Page, id = 'fixture-0') => page.locator(`.character-person[data-id="${id}"]`)
async function snapshot(page: Page) { return page.evaluate(() => window.avatarPickerFixture.peek()) }
async function unchangedProfiles(page: Page) {
  expect(await snapshot(page)).toMatchObject({ characters: raw, fit: fitRaw })
  expect(await page.evaluate(key => window.avatarPickerFixture.writes.filter(([k]) => k === key), CHARACTER_KEY)).toEqual([])
}
async function setup(page: Page, theme: 'dark' | 'light' = 'dark', avatarRaw: string | null = null, failure: Failure = 'none') {
  errors.set(page, [])
  page.on('pageerror', error => errors.get(page)!.push(error.message))
  await page.addInitScript(({ key, avatarKey, raw, avatarRaw, fitKey, fitRaw, theme, failure }) => {
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem
    localStorage.setItem('fitlab-language', 'en'); localStorage.setItem('fitlab.theme', theme)
    if (!sessionStorage.getItem('avatar-picker-seeded')) {
      localStorage.setItem(key, raw); localStorage.setItem(fitKey, fitRaw)
      if (avatarRaw !== null) localStorage.setItem(avatarKey, avatarRaw)
      sessionStorage.setItem('avatar-picker-seeded', 'yes')
    }
    const controls: AvatarControls = { reads: [], writes: [], failure,
      peek: () => ({ avatar: get.call(localStorage, avatarKey), characters: get.call(localStorage, key), fit: get.call(localStorage, fitKey) }) }
    window.avatarPickerFixture = controls
    Storage.prototype.getItem = function (k) {
      if (this === localStorage && k === avatarKey) {
        controls.reads.push(k)
        if (controls.failure === 'read') throw new DOMException('Synthetic avatar read denial', 'SecurityError')
      }
      return get.call(this, k)
    }
    Storage.prototype.setItem = function (k, value) {
      if (this === localStorage && (k === key || k === avatarKey)) controls.writes.push([k, value])
      if (this === localStorage && k === avatarKey && controls.failure === 'quota')
        throw new DOMException('Synthetic avatar quota denial', 'QuotaExceededError')
      return set.call(this, k, value)
    }
  }, { key: CHARACTER_KEY, avatarKey: AVATAR_KEY, raw, avatarRaw, fitKey, fitRaw, theme, failure })
  const root = resolve('dist')
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://avatar-picker.localhost/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!file.startsWith(root + sep)) return route.abort()
    await route.fulfill({ path: file })
  })
  await page.goto('http://avatar-picker.localhost/#characters')
  await expect(page.locator('.character-person')).toHaveCount(4)
  await row(page).click()
}
test.beforeEach(async ({}, info) => { test.skip(info.project.name !== 'new', 'Production GUI avatar picker only') })
test.afterEach(async ({ page }) => { expect(errors.get(page) ?? []).toEqual([]) })

for (const theme of ['dark', 'light'] as const) {
  test(`sixteen built-in glyphs retain the measured shell/grid and save only their owner (${theme})`, async ({ page }, info) => {
    await setup(page, theme)
    await trigger(page).click()
    await expect(picker(page)).toBeVisible()
    await expect.poll(() => page.locator('html').evaluate(html => html.classList.contains('light'))).toBe(theme === 'light')
    expect(await picker(page).locator('[data-avatar-choice]').evaluateAll(buttons => buttons.map(b => b.getAttribute('data-avatar-choice'))))
      .toEqual(BUILTIN_AVATARS.map(a => a.id))
    await expect(picker(page).locator('input, img')).toHaveCount(0)
    await expect(picker(page).getByRole('button')).toHaveCount(17) // Close + 16 choices; no upload/reset.
    const measured = await picker(page).evaluate(dialog => {
      const style = getComputedStyle(dialog), grid = dialog.querySelector('.avatar-grid')!, head = dialog.querySelector('.flow-head')!
      const gs = getComputedStyle(grid), hs = getComputedStyle(head), button = grid.querySelector('button')!, bs = getComputedStyle(button)
      const icon = button.querySelector('svg')!.getBoundingClientRect()
      return { width: dialog.getBoundingClientRect().width, padding: style.padding, border: style.borderTopWidth,
        columns: gs.gridTemplateColumns.split(' ').length, gap: gs.gap, margin: gs.margin, headPadding: hs.padding,
        choicePadding: bs.padding, choiceGap: bs.gap, icon: [icon.width, icon.height],
        labelSize: getComputedStyle(button.querySelector('span')!).fontSize,
        accent: bs.color === getComputedStyle(document.querySelector('#character-avatar')!).color,
        overflow: grid.scrollWidth > grid.clientWidth }
    })
    expect(measured).toEqual({ width: 460, padding: '16px', border: '1px', columns: 4, gap: '8px', margin: '16px 0px',
      headPadding: '12px 18px', choicePadding: '10px', choiceGap: '6px', icon: [40, 40], labelSize: '12px', accent: true, overflow: false })
    await info.attach(`avatar-picker-${theme}.png`, { body: await page.screenshot(), contentType: 'image/png' })
    await picker(page).locator('[data-avatar-choice="shield"]').click()
    await expect(picker(page)).toHaveCount(0)
    await expect(trigger(page)).toBeFocused()
    await expect(portrait(page)).toHaveAttribute('data-avatar', 'shield')
    await expect(row(page).locator('svg')).toHaveAttribute('data-avatar', 'shield')
    await expect(row(page, 'fixture-1').locator('svg')).not.toHaveAttribute('data-avatar', 'shield')
    expect((await snapshot(page)).avatar).toBe(existing)
    expect(await page.evaluate(() => window.avatarPickerFixture.writes.length)).toBe(1)
    await unchangedProfiles(page)
    await page.reload(); await row(page).click()
    await expect(portrait(page)).toHaveAttribute('data-avatar', 'shield')
    await unchangedProfiles(page)
  })
}

test('Close/Escape never write, retain selection, and restore pointer/keyboard trigger focus', async ({ page }) => {
  await setup(page, 'dark', existing)
  const before = await snapshot(page)
  for (const close of ['button', 'Escape'] as const) {
    await trigger(page).focus(); await trigger(page).press('Enter')
    await expect(picker(page).locator('[data-avatar-choice="shield"]')).toHaveAttribute('aria-pressed', 'true')
    if (close === 'button') await picker(page).getByRole('button', { name: t('en', 'workbenchTitle.close'), exact: true }).click()
    else await page.keyboard.press('Escape')
    await expect(picker(page)).toHaveCount(0); await expect(trigger(page)).toBeFocused()
    expect(await snapshot(page)).toEqual(before)
  }
  expect(await page.evaluate(() => window.avatarPickerFixture.writes)).toEqual([])
})

test('unsaved draft choice is independent of saved preview/roster and retains dirty Cancel/Discard ownership', async ({ page }) => {
  await setup(page, 'dark', existing)
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
  const action = page.locator('.character-action-dialog')
  await action.getByRole('textbox').fill('Draft Pilot')
  await action.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
  await expect(page.locator('.character-edit-footer')).toBeVisible()
  await expect(portrait(page)).not.toHaveAttribute('data-avatar', 'shield')
  await trigger(page).click(); await picker(page).locator('[data-avatar-choice="explore"]').click()
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'explore')
  await expect(row(page).locator('svg')).toHaveAttribute('data-avatar', 'shield')
  const expected = { version: 1, entries: [
    { owner: { kind: 'saved', id: 'fixture-0' }, avatar: 'shield' },
    { owner: { kind: 'draft', name: 'Draft Pilot' }, avatar: 'explore' },
  ] }
  expect(JSON.parse((await snapshot(page)).avatar!)).toEqual(expected)
  await trigger(page).click(); await page.keyboard.press('Escape')
  await row(page).click(); await action.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'explore')
  await expect(page.locator('.character-edit-footer')).toBeVisible()
  await row(page).click(); await action.getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'shield')
  expect(JSON.parse((await snapshot(page)).avatar!)).toEqual(expected)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes.length)).toBe(1)
  await unchangedProfiles(page)
})

test('editing a saved character retains its saved avatar owner without saving profile changes', async ({ page }) => {
  await setup(page, 'dark', existing)
  await row(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
  await expect(page.locator('#character-save')).toBeVisible()
  await trigger(page).click(); await picker(page).locator('[data-avatar-choice="trade"]').click()
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'trade')
  await expect(row(page).locator('svg')).toHaveAttribute('data-avatar', 'trade')
  expect(JSON.parse((await snapshot(page)).avatar!).entries).toEqual([{ owner: { kind: 'saved', id: 'fixture-0' }, avatar: 'trade' }])
  await unchangedProfiles(page)
})

for (const failure of ['corrupt', 'read', 'quota'] as const) {
  test(`${failure} avatar storage preserves originals, profiles and acknowledgement truth`, async ({ page }) => {
    await setup(page, 'dark', failure === 'corrupt' ? '{' : existing, failure === 'corrupt' ? 'none' : failure)
    const before = await snapshot(page), beforePortrait = await portrait(page).getAttribute('data-avatar')
    await trigger(page).click()
    if (failure === 'quota') {
      await picker(page).locator('[data-avatar-choice="explore"]').click()
      await expect(picker(page).getByRole('alert')).toHaveText(t('en', 'avatars.saveFailed'))
    } else {
      await expect(picker(page).locator('.avatar-grid button:disabled')).toHaveCount(16)
      await expect(picker(page).getByRole('alert')).toHaveText(t('en', failure === 'corrupt' ? 'avatars.corrupt' : 'avatars.unavailable'))
    }
    await expect(picker(page)).toBeVisible()
    expect(await portrait(page).getAttribute('data-avatar')).toBe(beforePortrait)
    expect(await snapshot(page)).toEqual(before)
    await page.keyboard.press('Escape'); await expect(trigger(page)).toBeFocused()
    await unchangedProfiles(page)
    expect(await page.evaluate(() => window.avatarPickerFixture.writes.length)).toBe(failure === 'quota' ? 1 : 0)
  })
}

test('leaving the owner closes the modal and a retained old choice cannot write after release', async ({ page }) => {
  await setup(page)
  await trigger(page).click()
  const lateChoice = await picker(page).locator('[data-avatar-choice="shield"]').elementHandle()
  expect(lateChoice).not.toBeNull()
  await page.evaluate(() => { location.hash = '#library' })
  await expect(picker(page)).toHaveCount(0)
  await lateChoice!.evaluate(button => (button as HTMLButtonElement).click())
  expect(await page.evaluate(() => window.avatarPickerFixture.writes)).toEqual([])
  await page.getByRole('link', { name: t('en', 'shell.characters'), exact: true }).click()
  await trigger(page).click(); await expect(picker(page)).toBeVisible()
  await page.keyboard.press('Escape')
  expect((await snapshot(page)).avatar).toBeNull()
  await unchangedProfiles(page)
})
