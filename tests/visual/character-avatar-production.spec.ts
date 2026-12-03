import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { AVATAR_MAX_FILE_BYTES } from '../../src/lib/characters/avatar-image'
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
type Failure = 'none' | 'read' | 'quota' | 'profile-quota'
interface AvatarControls {
  reads: string[]; writes: [string, string][]; failure: Failure
  peek(): { avatar: string | null; characters: string | null; fit: string | null }
}
declare global { interface Window { avatarPickerFixture: AvatarControls } }
const errors = new WeakMap<Page, string[]>()
const picker = (page: Page) => page.locator('.pilot-avatar-dialog')
const restore = (page: Page) => picker(page).getByRole('button', { name: t('en', 'avatars.restoreDefault'), exact: true })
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
      if (this === localStorage && k === key && controls.failure === 'profile-quota')
        throw new DOMException('Synthetic character quota denial', 'QuotaExceededError')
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
    await expect(picker(page).locator('input[type=file]')).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp,image/gif')
    await expect(picker(page).locator('img')).toHaveCount(0)
    await expect(picker(page).getByRole('button')).toHaveCount(19) // Close, 16 choices, Choose image, and Restore default.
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
      await expect(picker(page).getByRole('button', { name: t('en', 'avatars.chooseImage') })).toBeDisabled()
      await expect(restore(page)).toBeDisabled()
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

const imageInput = (page: Page) => picker(page).locator('input[type=file]')
const customPortrait = (page: Page) => trigger(page).locator('img[data-avatar=custom]')

async function inputImage(page: Page, width: number, height: number, mimeType = 'image/png') {
  const base64 = await page.evaluate(({ width, height, mimeType }) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')!
    context.fillStyle = '#ff0000'
    context.fillRect(0, 0, width, height)
    const side = Math.min(width, height)
    context.fillStyle = '#00ff00'
    context.fillRect((width - side) / 2, (height - side) / 2, side, side)
    return canvas.toDataURL(mimeType).split(',')[1]!
  }, { width, height, mimeType })
  return { name: 'synthetic.' + mimeType.split('/')[1], mimeType, buffer: Buffer.from(base64, 'base64') }
}

async function checkCrop(page: Page) {
  return customPortrait(page).evaluate(async node => {
    const image = node as HTMLImageElement
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const greenAt = ([x, y]: [number, number]) => context.getImageData(x, y, 1, 1).data[1]
    return { width: canvas.width, height: canvas.height, green: ([[12, 12], [128, 128], [243, 243]] as [number, number][]).map(greenAt) }
  })
}

test('center-crops generated landscape and portrait PNGs for separate saved and draft owners', async ({ page }) => {
  await setup(page, 'dark', existing)
  await page.addInitScript(() => {
    const nativeDraw = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (source: CanvasImageSource, ...rect: number[]) {
      if (source instanceof ImageBitmap && rect.length === 8) document.documentElement.dataset.avatarCrop = rect.join(',')
      Reflect.apply(nativeDraw, this, [source, ...rect])
    }
  })
  await page.reload()
  await row(page).click()
  await trigger(page).click()
  await imageInput(page).setInputFiles(await inputImage(page, 400, 200))
  await expect(picker(page)).toHaveCount(0)
  await expect(trigger(page)).toBeFocused()
  await expect(page.locator('html')).toHaveAttribute('data-avatar-crop', '100,0,200,200,0,0,256,256')
  expect(await checkCrop(page)).toEqual({ width: 256, height: 256, green: [255, 255, 255] })
  const savedPng = await customPortrait(page).getAttribute('src')
  await expect(row(page).locator('img[data-avatar=custom]')).toHaveAttribute('src', savedPng!)
  await page.reload()
  await row(page).click()
  await expect(customPortrait(page)).toHaveAttribute('src', savedPng!)
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
  const action = page.locator('.character-action-dialog')
  await action.getByRole('textbox').fill('Draft Upload')
  await action.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
  await trigger(page).click()
  await imageInput(page).setInputFiles(await inputImage(page, 200, 400))
  await expect(picker(page)).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-avatar-crop', '0,100,200,200,0,0,256,256')
  expect(await checkCrop(page)).toEqual({ width: 256, height: 256, green: [255, 255, 255] })
  const draftPng = await customPortrait(page).getAttribute('src')
  expect(JSON.parse((await snapshot(page)).avatar!).entries).toEqual([
    { owner: { kind: 'saved', id: 'fixture-0' }, avatar: { kind: 'custom', png: savedPng } },
    { owner: { kind: 'draft', name: 'Draft Upload' }, avatar: { kind: 'custom', png: draftPng } },
  ])
  await expect(row(page).locator('img')).toHaveAttribute('src', savedPng!)
  await unchangedProfiles(page)
})

async function createAvatarDraft(page: Page, name: string) {
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
  const dialog = page.locator('.character-action-dialog')
  await dialog.getByRole('textbox').fill(name)
  await dialog.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
  await expect(page.locator('#character-save')).toBeEnabled()
}

for (const kind of ['built-in', 'custom'] as const) {
  test(`new-character Save moves the exact ${kind} portrait to the roster and survives reload`, async ({ page }) => {
    const otherOwners = [...JSON.parse(existing).entries, { owner: { kind: 'draft', name: 'Different Draft' }, avatar: 'trade' }]
    await setup(page, 'dark', JSON.stringify({ version: 1, entries: otherOwners }))
    const name = 'Transition Pilot'
    await createAvatarDraft(page, name)
    await trigger(page).click()
    if (kind === 'custom') await imageInput(page).setInputFiles(await inputImage(page, 80, 40))
    else await picker(page).locator('[data-avatar-choice="explore"]').click()
    await expect(picker(page)).toHaveCount(0)
    const target = kind === 'custom' ? 'img[data-avatar=custom]' : 'svg[data-avatar=explore]'
    const attr = kind === 'custom' ? 'src' : 'data-avatar'
    const choice = await trigger(page).locator(target).getAttribute(attr)
    expect(choice).toBeTruthy()
    if (kind === 'custom') expect(choice).toMatch(/^data:image\/png;base64,/)
    const avatar = kind === 'custom' ? { kind: 'custom', png: choice } : choice
    const before = await snapshot(page)
    expect(JSON.parse(before.avatar!).entries).toEqual([...otherOwners, { owner: { kind: 'draft', name }, avatar }])
    expect(before).toMatchObject({ characters: raw, fit: fitRaw })

    await page.locator('#character-save').click()
    await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
    await expect(page.locator('#character-save')).toHaveCount(0)
    const after = await snapshot(page)
    const library: CharacterStorage = JSON.parse(after.characters!)
    const newcomer = library.characters.at(-1)!
    expect(newcomer.id).toMatch(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/)
    expect(library).toEqual({ ...saved, characters: [...saved.characters, {
      id: newcomer.id, name, folder: '', profile: { defaultLevel: 0, levels: {} },
    }] })
    expect(after.fit).toBe(fitRaw)
    expect(JSON.parse(after.avatar!).entries).toEqual([...otherOwners, { owner: { kind: 'saved', id: newcomer.id }, avatar }])
    expect(await page.evaluate(() => window.avatarPickerFixture.writes.map(([key]) => key))).toEqual([AVATAR_KEY, CHARACTER_KEY, AVATAR_KEY])
    await expect(trigger(page).locator(target)).toHaveAttribute(attr, choice!)
    await expect(row(page, newcomer.id).locator(target)).toHaveAttribute(attr, choice!)

    await page.reload()
    await row(page, newcomer.id).click()
    await expect(trigger(page).locator(target)).toHaveAttribute(attr, choice!)
    await expect(row(page, newcomer.id).locator(target)).toHaveAttribute(attr, choice!)
    await expect(row(page).locator('svg')).toHaveAttribute('data-avatar', 'shield')
    expect(await snapshot(page)).toEqual(after)
  })
}

test('rejected profile Save leaves the dirty draft and its portrait; retry transfers it only after success', async ({ page }) => {
  await setup(page, 'dark', existing)
  await createAvatarDraft(page, 'Retry Pilot')
  await trigger(page).click(); await picker(page).locator('[data-avatar-choice="explore"]').click()
  const before = await snapshot(page)
  await page.evaluate(() => { window.avatarPickerFixture.failure = 'profile-quota' })
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.storageFailed'))
  await expect(page.locator('#character-save')).toBeEnabled()
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'explore')
  await expect(page.locator('.character-person')).toHaveCount(4)
  expect(await snapshot(page)).toEqual(before)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes.map(([key]) => key))).toEqual([AVATAR_KEY, CHARACTER_KEY])
  await page.evaluate(() => { window.avatarPickerFixture.failure = 'none' })
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'explore')
  await expect(page.locator('.character-person')).toHaveCount(5)
})

for (const failure of ['read', 'quota'] as const) {
  test(`acknowledged profile Save does not claim or retire a portrait move denied by ${failure}`, async ({ page }) => {
    await setup(page, 'dark', existing)
    await createAvatarDraft(page, 'Denied Portrait Pilot')
    await trigger(page).click(); await picker(page).locator('[data-avatar-choice="explore"]').click()
    const before = await snapshot(page)
    await page.evaluate(mode => { window.avatarPickerFixture.failure = mode }, failure)
    await page.locator('#character-save').click()
    await expect(page.locator('#character-status')).toHaveText(`${t('en', 'characters.saved')} ${t('en', 'avatars.saveFailed')}`)
    await expect(page.locator('#character-save')).toHaveCount(0)
    await expect(page.locator('.character-person')).toHaveCount(5)
    const after = await snapshot(page)
    expect(after).toMatchObject({ avatar: before.avatar, fit: before.fit })
    const library: CharacterStorage = JSON.parse(after.characters!)
    expect(library.characters.at(-1)?.name).toBe('Denied Portrait Pilot')
    await expect(portrait(page)).not.toHaveAttribute('data-avatar', 'explore')
    await expect(row(page, library.characters.at(-1)!.id).locator('svg')).not.toHaveAttribute('data-avatar', 'explore')
  })
}

test('saving an existing ID does not move a same-named draft portrait', async ({ page }) => {
  const avatars = JSON.stringify({ version: 1, entries: [...JSON.parse(existing).entries,
    { owner: { kind: 'draft', name: 'Synthetic Alpha' }, avatar: 'explore' },
  ] })
  await setup(page, 'dark', avatars)
  await row(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'shield')
  expect((await snapshot(page)).avatar).toBe(avatars)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes.map(([key]) => key))).toEqual([CHARACTER_KEY])
})

for (const mimeType of ['image/jpeg', 'image/webp', 'image/gif']) {
  test(`decodes an inert ${mimeType} and persists a 256px PNG`, async ({ page }) => {
    await setup(page)
    await trigger(page).click()
    const gif = Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b', 'hex')
    await imageInput(page).setInputFiles(mimeType === 'image/gif' ? { name: 'synthetic.gif', mimeType, buffer: gif }
      : await inputImage(page, 40, 20, mimeType))
    await expect(picker(page)).toHaveCount(0)
    await expect(customPortrait(page)).toHaveAttribute('src', /^data:image\/png;base64,/)
    expect(await checkCrop(page)).toMatchObject({ width: 256, height: 256 })
  })
}

test('empty, unreadable and over-limit selections preserve preferences and the exact limit decodes', async ({ page }) => {
  await setup(page, 'dark', existing)
  await trigger(page).click()
  const before = await snapshot(page)
  await imageInput(page).dispatchEvent('change')
  await expect(picker(page).getByRole('alert')).toHaveCount(0)
  await imageInput(page).setInputFiles({ name: 'synthetic.png', mimeType: 'image/png',
    buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) })
  await expect(picker(page).getByRole('alert')).toHaveText(t('en', 'avatars.imageUnreadable'))
  await imageInput(page).setInputFiles({ name: 'pretend.png', mimeType: 'image/png',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>') })
  await expect(picker(page).getByRole('alert')).toHaveText(t('en', 'avatars.imageUnreadable'))
  const png = await inputImage(page, 40, 20)
  await imageInput(page).setInputFiles({ ...png, buffer: Buffer.alloc(AVATAR_MAX_FILE_BYTES + 1) })
  await expect(picker(page).getByRole('alert')).toHaveText(t('en', 'avatars.imageTooLarge'))
  expect(await snapshot(page)).toEqual(before)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes)).toEqual([])
  // Chromium decodes the complete PNG at the start of this synthetic file.
  const exact = Buffer.alloc(AVATAR_MAX_FILE_BYTES)
  png.buffer.copy(exact)
  await imageInput(page).setInputFiles({ ...png, buffer: exact })
  await expect(picker(page)).toHaveCount(0)
  await expect(customPortrait(page)).toHaveAttribute('src', /^data:image\/png;base64,/)
  await unchangedProfiles(page)
})

async function holdFirstDecode(page: Page) {
  await page.evaluate(() => {
    const nativeDecode = window.createImageBitmap
    const nativeClose = ImageBitmap.prototype.close
    let first = true
    window.createImageBitmap = async (blob: ImageBitmapSource) => {
      const hold = first
      first = false
      const bitmap = await nativeDecode(blob)
      if (!hold) return bitmap
      bitmap.close = () => {
        nativeClose.call(bitmap)
        document.documentElement.dataset.avatarBitmapClosed = 'yes'
      }
      await new Promise<void>(resolve => {
        document.addEventListener('finish-avatar-decode', () => resolve(), { once: true })
        document.documentElement.dataset.avatarBitmapWaiting = String((blob as File).size)
      })
      return bitmap
    }
  })
}

test('Escape retires late decoded images, including after a new dialog opens', async ({ page }) => {
  await setup(page, 'dark', existing)
  await holdFirstDecode(page)
  await trigger(page).click()
  const png = await inputImage(page, 40, 20)
  await imageInput(page).setInputFiles(png)
  await expect(page.locator('html')).toHaveAttribute('data-avatar-bitmap-waiting', String(png.buffer.length))
  await expect(picker(page).getByRole('status')).toHaveText(t('en', 'avatars.processingImage'))
  await page.keyboard.press('Escape')
  await expect(trigger(page)).toBeFocused()
  await trigger(page).click()
  await page.evaluate(() => document.dispatchEvent(new Event('finish-avatar-decode')))
  await expect(page.locator('html')).toHaveAttribute('data-avatar-bitmap-closed', 'yes')
  await expect(picker(page)).toBeVisible()
  await expect(picker(page).getByRole('alert')).toHaveCount(0)
  expect((await snapshot(page)).avatar).toBe(existing)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes)).toEqual([])
  await unchangedProfiles(page)
})

test('a newer file selection supersedes a slow decode and publishes exactly one write', async ({ page }) => {
  await setup(page, 'dark', existing)
  await holdFirstDecode(page)
  await trigger(page).click()
  const first = await inputImage(page, 40, 20)
  await imageInput(page).setInputFiles(first)
  await expect(page.locator('html')).toHaveAttribute('data-avatar-bitmap-waiting', String(first.buffer.length))
  await imageInput(page).setInputFiles(await inputImage(page, 20, 40))
  await expect(picker(page)).toHaveCount(0)
  const committed = await snapshot(page)
  expect(committed.avatar).not.toBe(existing)
  await page.evaluate(() => document.dispatchEvent(new Event('finish-avatar-decode')))
  await expect(page.locator('html')).toHaveAttribute('data-avatar-bitmap-closed', 'yes')
  expect(await snapshot(page)).toEqual(committed)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes.length)).toBe(1)
  await unchangedProfiles(page)
})

test('custom image quota failure keeps the previous portrait and shell open', async ({ page }) => {
  await setup(page, 'dark', existing, 'quota')
  await trigger(page).click()
  await imageInput(page).setInputFiles(await inputImage(page, 40, 20))
  await expect(picker(page).getByRole('alert')).toHaveText(t('en', 'avatars.saveFailed'))
  await expect(picker(page)).toBeVisible()
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'shield')
  expect((await snapshot(page)).avatar).toBe(existing)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes.length)).toBe(1)
  await unchangedProfiles(page)
})

test('restoring default clears only the current owner and keeps an unsaved draft dirty', async ({ page }) => {
  await setup(page, 'dark', existing)
  const savedDefault = await row(page, 'fixture-1').locator('svg').innerHTML()
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
  const action = page.locator('.character-action-dialog')
  await action.getByRole('textbox').fill('Draft Restore')
  await action.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
  const draftDefault = await portrait(page).innerHTML()
  await trigger(page).click()
  await imageInput(page).setInputFiles(await inputImage(page, 40, 20))
  await expect(customPortrait(page)).toBeVisible()
  await trigger(page).click()
  const beforeCancel = await snapshot(page)
  await page.keyboard.press('Escape')
  expect(await snapshot(page)).toEqual(beforeCancel)
  await trigger(page).click()
  await restore(page).click()
  await expect(picker(page)).toHaveCount(0)
  await expect(trigger(page)).toBeFocused()
  await expect(customPortrait(page)).toHaveCount(0)
  expect(await portrait(page).innerHTML()).toBe(draftDefault)
  await expect(row(page).locator('svg')).toHaveAttribute('data-avatar', 'shield')
  await expect(page.locator('#character-save')).toBeEnabled()
  expect((await snapshot(page)).avatar).toBe(existing)
  await row(page).click()
  await action.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(page.locator('.character-edit-footer')).toBeVisible()
  await row(page).click()
  await action.getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
  await expect(portrait(page)).toHaveAttribute('data-avatar', 'shield')
  await trigger(page).click()
  await restore(page).press('Enter')
  await expect(picker(page)).toHaveCount(0)
  await expect(trigger(page)).toBeFocused()
  await expect(row(page).locator('[data-avatar]')).toHaveCount(0)
  expect(await row(page).locator('svg').innerHTML()).toBe(savedDefault)
  expect(await portrait(page).innerHTML()).toBe(savedDefault)
  expect(JSON.parse((await snapshot(page)).avatar!)).toEqual({ version: 1, entries: [] })
  await unchangedProfiles(page)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes.length)).toBe(3)
  await page.reload()
  await row(page).click()
  expect(await portrait(page).innerHTML()).toBe(savedDefault)
  await unchangedProfiles(page)
})

test('restore with no override closes without writing or replacing a different owner', async ({ page }) => {
  await setup(page, 'light', existing)
  await row(page, 'fixture-1').click()
  await trigger(page).click()
  await restore(page).click()
  await expect(picker(page)).toHaveCount(0)
  await expect(trigger(page)).toBeFocused()
  await expect(row(page).locator('svg')).toHaveAttribute('data-avatar', 'shield')
  expect((await snapshot(page)).avatar).toBe(existing)
  expect(await page.evaluate(() => window.avatarPickerFixture.writes)).toEqual([])
  await unchangedProfiles(page)
})

for (const failure of ['none', 'quota', 'read'] as const) {
  test(`restore retires a pending image decode (storage: ${failure})`, async ({ page }) => {
    await setup(page, 'dark', existing)
    await holdFirstDecode(page)
    await trigger(page).click()
    const png = await inputImage(page, 40, 20)
    await imageInput(page).setInputFiles(png)
    await expect(page.locator('html')).toHaveAttribute('data-avatar-bitmap-waiting', String(png.buffer.length))
    await page.evaluate(mode => { window.avatarPickerFixture.failure = mode }, failure)
    await restore(page).click()
    if (failure === 'none') {
      await expect(picker(page)).toHaveCount(0)
      await expect(trigger(page)).toBeFocused()
      await expect(row(page).locator('[data-avatar]')).toHaveCount(0)
    } else {
      await expect(picker(page)).toBeVisible()
      await expect(picker(page).getByRole('alert')).toHaveText(t('en', failure === 'quota' ? 'avatars.saveFailed' : 'avatars.unavailable'))
      await expect(portrait(page)).toHaveAttribute('data-avatar', 'shield')
      await expect(picker(page).getByRole('status')).toHaveCount(0)
    }
    await page.evaluate(() => document.dispatchEvent(new Event('finish-avatar-decode')))
    await expect(page.locator('html')).toHaveAttribute('data-avatar-bitmap-closed', 'yes')
    expect((await snapshot(page)).avatar).toBe(failure === 'none' ? JSON.stringify({ version: 1, entries: [] }) : existing)
    expect(await page.evaluate(() => window.avatarPickerFixture.writes.length)).toBe(failure === 'read' ? 0 : 1)
    await unchangedProfiles(page)
  })
}
