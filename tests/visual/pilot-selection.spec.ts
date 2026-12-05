import { expect, test, type Page } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import codes from '../../src/lib/share/fixtures.json' with { type: 'json' }

const person = { id: 'synthetic-local-pilot', name: 'Local <b>{name} $&</b>', folder: '',
  profile: { defaultLevel: 5, levels: { 3300: 0, 3311: 3 } } }
const known = { ...person, id: 'synthetic-known', profile: { defaultLevel: 0, levels: { 3300: 3, 3311: 0 } } }
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future, dirty: workbench.dirty })
  })
}
test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI-only synthetic profile interactions')
  await page.addInitScript(({ key, person }) => {
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem(key, JSON.stringify({ characters: [person], folders: [] }))
  }, { key: CHARACTER_KEY, person })
  await page.goto('/#fitting')
})

test('local counts use existing localized summaries; explicit zero and unenumerated defaults stay truthful without an engine', async ({ page }) => {
  // Synthetic local input only. No catalog universe, SP, admission or successful engine output.
  const people = [known, { ...known, id: 'synthetic-two', profile: { defaultLevel: 0, levels: { 3300: 3, 3311: 4 } } },
    { ...known, id: 'synthetic-zero', profile: { defaultLevel: 0, levels: { 3300: 0 } } }, person]
  await page.evaluate(async ({ key, people }) => {
    localStorage.setItem(key, JSON.stringify({ characters: people, folders: [] }))
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { evaluateFit: async () => { throw new Error('Isolated count presentation: engine unavailable') } }
  }, { key: CHARACTER_KEY, people })
  const roster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  const picker = page.locator('#pilot-dialog')
  for (const locale of Object.keys(languages) as Language[]) {
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts'
      const { language } = await import(/* @vite-ignore */ path); language.set(locale)
    }, locale)
    const before = await state(page)
    await page.locator('#pilot').click()
    for (const [id, count] of [[known.id, 1], ['synthetic-two', 2], ['synthetic-zero', 0]] as const) {
      const row = picker.locator(`[data-pilot-id="${id}"]`)
      await expect(row.locator('.pilot-person-copy > small').first()).toHaveText(t(locale, 'characters.customSummary', { count }))
      await expect(row.locator('.pilot-person-sp')).toHaveText(t(locale, 'characters.groupPoints', { points: '—' }))
      await expect(row.locator('.pilot-person-name')).toHaveText(person.name)
      await expect(row.locator('.pilot-person-name b')).toHaveCount(0)
    }
    await expect(picker.locator(`[data-pilot-id="${person.id}"] .pilot-person-copy > small`).first()).toHaveText(t(locale, 'characters.customUnknown'))
    await expect(picker.locator('[data-pilot-id="all5"] .pilot-person-copy > small').first()).toHaveText(t(locale, 'characters.builtinUnknown'))
    await expect(picker.locator('[data-pilot-id="none"] .pilot-person-copy > small').first()).toHaveText(t(locale, 'characters.builtinSummary', { count: 0 }))
    await expect(picker.locator('.pilot-picker-footer')).toHaveText(t(locale, 'pilotSelection.local'))
    await expect(picker.locator('.pilot-picker-footer')).toHaveAttribute('title', t(locale, 'pilotSelection.snapshot'))
    await page.keyboard.press('Escape')
    expect(await state(page)).toBe(before)
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(roster)
  }
})

test('same-count roster edits and duplicate names cannot replace ID-plus-exact-profile selection or the independent fit snapshot', async ({ page }) => {
  const duplicate = { ...known, id: 'synthetic-other' }
  await page.evaluate(async ({ key, people }) => {
    localStorage.setItem(key, JSON.stringify({ characters: people, folders: [] }))
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { evaluateFit: async () => { throw new Error('Isolated snapshot test: engine unavailable') } }
  }, { key: CHARACTER_KEY, people: [known, duplicate] })
  const before = await state(page), picker = page.locator('#pilot-dialog')
  const roster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  await page.locator('#pilot').click(); await picker.locator(`[data-pilot-id="${known.id}"]`).click()
  await expect(picker).not.toBeVisible()
  const selected = JSON.parse(await state(page))
  expect(selected.snapshot.fitting.input.skills).toEqual(known.profile)
  expect(selected.snapshot.identity.characterId).toBe(known.id)
  expect(selected.dirty).toBe(true)
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(roster)
  await page.locator('#pilot').click()
  await expect(picker.locator(`[data-pilot-id="${known.id}"]`)).toHaveAttribute('aria-pressed', 'true')
  await expect(picker.locator(`[data-pilot-id="${duplicate.id}"]`)).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  const changed = { ...known, profile: { defaultLevel: 0, levels: { 3300: 4, 3311: 0 } } }
  await page.evaluate(({ key, people }) => localStorage.setItem(key, JSON.stringify({ characters: people, folders: [] })),
    { key: CHARACTER_KEY, people: [changed, duplicate] })
  const changedRoster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  const beforeCancel = await state(page)
  await page.locator('#pilot').click()
  const changedRow = picker.locator(`[data-pilot-id="${known.id}"]`)
  await expect(changedRow.locator('.pilot-person-copy > small').first()).toHaveText('Custom character · 1 skill')
  await expect(changedRow).toHaveAttribute('aria-pressed', 'false')
  await expect(picker.locator(`[data-pilot-id="${duplicate.id}"]`)).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  expect(await state(page)).toBe(beforeCancel)
  expect(JSON.parse(beforeCancel).snapshot).toEqual(selected.snapshot)
  await page.locator('#pilot').click(); await changedRow.click()
  await expect(picker).not.toBeVisible()
  expect(JSON.parse(await state(page)).snapshot.fitting.input.skills).toEqual(changed.profile)
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(changedRoster)
  await page.locator('#undo').click()
  expect(JSON.parse(await state(page)).snapshot).toEqual(selected.snapshot)
  await page.locator('#undo').click()
  expect(JSON.parse(await state(page)).snapshot).toEqual(JSON.parse(before).snapshot)
  await page.locator('#redo').click()
  expect(JSON.parse(await state(page)).snapshot).toEqual(selected.snapshot)
})

test('search and cancel do not mutate; selection copies manual skills with atomic undo/redo and no roster writes', async ({ page }) => {
  await page.locator('#rename-fit').click()
  await page.locator('.fit-name-input').fill('Unsaved metadata'); await page.locator('.fit-name-input').press('Enter')
  const before = await state(page)
  const roster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  await page.locator('#pilot').click()
  const dialog = page.locator('#pilot-dialog')
  const search = dialog.locator('input')
  await search.fill('absent'); await expect(dialog.locator('[data-pilot-id]')).toHaveCount(0)
  await search.fill('local'); await expect(dialog.locator('[data-pilot-id]')).toHaveCount(1)
  await expect(dialog.locator('.pilot-person-name')).toHaveText(person.name)
  await page.keyboard.press('Escape')
  expect(await state(page)).toBe(before)
  await page.locator('#pilot').click()
  await dialog.locator(`[data-pilot-id="${person.id}"]`).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.locator('#pilot')).toHaveAttribute('title', person.name)
  await expect(page.locator('#editor-page h1')).toHaveText('Unsaved metadata')
  const selected = JSON.parse(await state(page))
  expect(selected.snapshot.fitting.input.skills).toEqual(person.profile)
  expect(selected.snapshot.identity.characterId).toBe(person.id)
  await page.locator('#undo').click()
  expect(JSON.parse(await state(page)).snapshot).toEqual(JSON.parse(before).snapshot)
  await page.locator('#redo').click()
  expect(JSON.parse(await state(page)).snapshot).toEqual(selected.snapshot)
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(roster)
  await page.evaluate(({ key, person }) => localStorage.setItem(key, JSON.stringify({ characters: [
    { ...person, profile: { defaultLevel: 0, levels: {} } }], folders: [] })), { key: CHARACTER_KEY, person })
  await page.locator('#pilot').click()
  await expect(dialog.locator(`[data-pilot-id="${person.id}"]`)).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  expect(JSON.parse(await state(page)).snapshot).toEqual(selected.snapshot)
})

test('pilot picker is anchored and nonmodal; search focus, trigger toggle, outside and route cancellation retain the draft', async ({ page }) => {
  const trigger = page.locator('#pilot'), picker = page.locator('#pilot-dialog')
  const before = await state(page)
  const roster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(picker.locator('input')).toBeFocused()
  expect(await picker.evaluate(element => element.matches(':modal'))).toBe(false)
  await expect(picker).toHaveCSS('position', 'fixed')
  await expect(picker).toHaveCSS('width', '350px')
  await expect(picker).toHaveCSS('padding', '10px')
  await expect(picker).toHaveCSS('z-index', '120')
  const anchor = (await trigger.boundingBox())!, rect = (await picker.boundingBox())!
  expect(rect.x).toBe(Math.max(8, Math.min(anchor.x + anchor.width - 350, 1440 - 350 - 8)))
  expect(rect.y).toBe(Math.min(anchor.y + anchor.height + 7, 900 - 160))
  await picker.locator('input').fill('local')
  await picker.locator('.pilot-person-name').click({ button: 'right' })
  await expect(picker).toBeVisible()
  await page.locator('#fit-notes-text').click()
  await expect(picker).not.toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  // Unlike a modal backdrop, outside controls remain usable. Toggle is not a selection.
  await trigger.click(); await expect(picker.locator('input')).toHaveValue('local')
  await trigger.click(); await expect(picker).not.toBeVisible()
  await trigger.click(); await page.keyboard.press('Escape')
  await expect(picker).not.toBeVisible(); await expect(trigger).toBeFocused()
  expect(await state(page)).toBe(before)
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(roster)
  await trigger.click(); await page.locator('#fit-library').click()
  await expect(page).toHaveURL(/#library$/); await expect(picker).not.toBeVisible()
  expect(await state(page)).toBe(before)
  await page.evaluate(() => { location.hash = '#fitting' })
  await expect(page.locator('#pilot')).toHaveAttribute('aria-expanded', 'false')
})

test('Escape cancels the open pilot picker after Tab or Shift-Tab leaves it without changing the draft', async ({ page }) => {
  const trigger = page.locator('#pilot'), picker = page.locator('#pilot-dialog')
  const before = await state(page)
  const roster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  for (const direction of ['Tab', 'Shift+Tab']) {
    await trigger.click()
    if (direction === 'Tab') await picker.locator('button:enabled').last().focus()
    await page.keyboard.press(direction)
    expect(await picker.evaluate(el => el.contains(document.activeElement))).toBe(false)
    await expect(picker).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(picker).not.toBeVisible()
    await expect(trigger).toBeFocused()
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(await state(page)).toBe(before)
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(roster)
  }
})

test('picker Escape respects composing input, handled editor keys and an active modal', async ({ page }) => {
  const trigger = page.locator('#pilot'), picker = page.locator('#pilot-dialog')
  const before = await state(page)
  await trigger.click()
  await picker.locator('input').dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  await expect(picker).toBeVisible()
  // A focused inline editor owns Escape; the picker must not swallow its cancellation.
  await page.locator('#rename-fit').focus(); await page.keyboard.press('Enter')
  await page.locator('.fit-name-input').fill('Cancel this rename')
  await page.keyboard.press('Escape')
  await expect(picker).toBeVisible()
  expect(await state(page)).toBe(before)
  // Opening by keyboard avoids an outside pointer cancellation.
  await page.locator('#edit-fit-notes').focus(); await page.keyboard.press('Enter')
  const modal = page.locator('.notes-dialog')
  await expect(modal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(modal).not.toBeVisible()
  await expect(picker).toBeVisible()
  await expect(page.locator('#edit-fit-notes')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(picker).not.toBeVisible(); await expect(trigger).toBeFocused()
  expect(await state(page)).toBe(before)
})

test('a delayed Notes close notification cannot reclaim focus after picker Escape', async ({ page }, info) => {
  await page.locator('#rename-fit').click()
  await page.locator('.fit-name-input').fill('Synthetic metadata with history')
  await page.locator('.fit-name-input').press('Enter')
  await page.locator('#rename-fit').click()
  await page.locator('.fit-name-input').fill('Synthetic redo entry')
  await page.locator('.fit-name-input').press('Enter')
  await page.keyboard.press('Control+z')
  const before = await state(page)
  expect(JSON.parse(before).past).toHaveLength(1)
  expect(JSON.parse(before).future).toHaveLength(1)
  const roster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  const trigger = page.locator('#pilot'), picker = page.locator('#pilot-dialog')
  const notesButton = page.locator('#edit-fit-notes'), notes = page.locator('.notes-dialog')
  await trigger.click()
  await notesButton.focus(); await page.keyboard.press('Enter')
  await expect(notes).toBeVisible()
  await notes.locator('textarea').fill('Cancel without changing the fitting or history')
  // Hold only the notification, not the browser's native dialog close/focus
  // restoration. Deliver it explicitly after the next focus owner has acted.
  await notes.evaluate(dialog => {
    dialog.addEventListener('close', event => {
      event.stopImmediatePropagation()
      dialog.setAttribute('data-held-close-focus', document.activeElement?.id ?? '')
    }, { capture: true, once: true })
  })
  await page.keyboard.press('Escape')
  await expect(notes).not.toBeVisible()
  await expect(notes).toHaveAttribute('data-held-close-focus', 'edit-fit-notes')
  await expect(notesButton).toBeFocused()
  await expect(picker).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).not.toBeVisible(); await expect(trigger).toBeFocused()
  const order = await notes.evaluate(dialog => {
    const beforeDelivery = document.activeElement?.id
    dialog.dispatchEvent(new Event('close'))
    return { nativeCloseFocus: dialog.getAttribute('data-held-close-focus'),
      beforeDelivery, afterDelivery: document.activeElement?.id }
  })
  console.log('Synthetic Notes close event order:', order)
  await info.attach('notes-close-event-order', { body: JSON.stringify(order), contentType: 'application/json' })
  await expect(trigger).toBeFocused()
  expect(await state(page)).toBe(before)
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(roster)
})

for (const action of ['Escape', 'Cancel', 'Close', 'Apply'] as const) {
  test(`Notes ${action} retains native opener focus after its close notification`, async ({ page }) => {
    const before = await state(page)
    const roster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
    const notesButton = page.locator('#edit-fit-notes'), notes = page.locator('.notes-dialog')
    await notesButton.click()
    await expect(notes.locator('textarea')).toBeFocused()
    if (action !== 'Apply') await notes.locator('textarea').fill('Synthetic cancelled notes')
    await notes.evaluate(dialog => {
      dialog.addEventListener('close', () => dialog.setAttribute('data-close-delivered', 'true'), { once: true })
    })
    if (action === 'Escape') await page.keyboard.press('Escape')
    else if (action === 'Close') await notes.locator('.dialog-heading button').click()
    else await notes.getByRole('button', { name: action, exact: true }).click()
    await expect(notes).not.toBeVisible()
    await expect(notes).toHaveAttribute('data-close-delivered', 'true')
    await expect(notesButton).toBeFocused()
    expect(await state(page)).toBe(before)
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(roster)
  })
}

for (const { theme, width, height } of [
  { theme: 'dark', width: 1440, height: 900 },
  { theme: 'light', width: 1024, height: 560 },
] as const) {
  test(`Notes body keeps its inset and scrolls resized notes within the dialog (${theme}, ${width}x${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(async light => {
      const path = '/src/lib/theme.svelte.ts'
      const { theme } = await import(/* @vite-ignore */ path)
      theme.setLight(light)
    }, theme === 'light')
    const before = await state(page)
    const storage = await page.evaluate(() => ({ ...localStorage }))
    const trigger = page.locator('#edit-fit-notes')
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Fit notes' })
    const body = dialog.locator('#fit-notes-form'), textarea = dialog.getByRole('textbox', { name: 'Fit notes' })
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
    await expect(textarea).toBeFocused()
    await expect(textarea).toHaveAttribute('maxlength', '4000')
    await expect(textarea).toHaveAttribute('rows', '7')
    await expect(textarea).toHaveCSS('resize', 'vertical')
    await expect(body).toHaveCSS('padding', '16px')
    await expect(body).toHaveCSS('max-height', `${height * 0.65}px`)
    await expect(body).toHaveCSS('overflow', 'auto')
    await expect(body).toHaveCSS('scrollbar-width', 'thin')

    const notes = 'Synthetic <b>{notes}</b> $&\n'.repeat(140).trimEnd()
    await textarea.fill(notes)
    await expect(textarea).toHaveValue(notes)
    // Emulate a tall vertical resize without relying on a platform-specific drag handle.
    await textarea.evaluate(el => { el.style.height = '75vh' })
    const scroll = await body.evaluate(el => {
      const { clientHeight, scrollHeight, clientWidth, scrollWidth } = el
      el.scrollTop = 0
      const start = el.scrollTop
      el.scrollTop = scrollHeight
      return { clientHeight, scrollHeight, clientWidth, scrollWidth, start, end: el.scrollTop }
    })
    expect(scroll.clientHeight).toBe(height * 0.65)
    expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight)
    expect(scroll.scrollWidth).toBe(scroll.clientWidth)
    expect(scroll.start).toBe(0)
    expect(scroll.end).toBeGreaterThan(0)
    await expect(cancel).toBeInViewport({ ratio: 1 })
    await expect(textarea).toHaveValue(notes)
    expect(await state(page)).toBe(before)
    await cancel.click()
    await expect(dialog).not.toBeVisible()
    await expect(trigger).toBeFocused()
    expect(await state(page)).toBe(before)
    expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(storage)
  })
}

test('pilot picker reads shared folders, searches names and keeps viewport bounds/scroll without changing snapshots', async ({ page }) => {
  await page.evaluate(({ key, person }) => localStorage.setItem(key, JSON.stringify({
    folders: [{ id: 'synthetic-folder', name: 'Synthetic folder' }],
    characters: Array.from({ length: 20 }, (_, i) => ({ ...person, id: 'synthetic-' + i, name: 'Saved ' + i, folder: 'synthetic-folder' })),
  })), { key: CHARACTER_KEY, person })
  const before = await state(page)
  await page.locator('#pilot').click()
  const picker = page.locator('#pilot-dialog'), tree = picker.locator('.pilot-tree')
  await expect(picker.locator('summary').filter({ hasText: 'Synthetic folder' })).toBeVisible()
  await picker.locator('input').fill('synthetic folder')
  await expect(picker.locator('[data-pilot-id]')).toHaveCount(20)
  await tree.evaluate(el => { el.scrollTop = 180 })
  const scroll = await tree.evaluate(el => el.scrollTop)
  expect(scroll).toBeGreaterThan(0)
  await page.keyboard.press('Escape'); await page.locator('#pilot').click()
  await expect.poll(() => tree.evaluate(el => el.scrollTop)).toBe(scroll)
  await tree.evaluate(el => { el.scrollTop += 60 })
  const toggledScroll = await tree.evaluate(el => el.scrollTop)
  expect(toggledScroll).toBeGreaterThan(scroll)
  await page.locator('#pilot').click(); await expect(picker).not.toBeVisible()
  await page.locator('#pilot').click()
  await expect.poll(() => tree.evaluate(el => el.scrollTop)).toBe(toggledScroll)
  await picker.locator('input').fill('Saved 19')
  await expect(picker.locator('[data-pilot-id]')).toHaveCount(1)
  await expect.poll(() => tree.evaluate(el => el.scrollTop)).toBe(0)
  await page.setViewportSize({ width: 320, height: 700 })
  await expect(picker).toHaveCSS('width', '304px')
  const rect = (await picker.boundingBox())!
  expect(rect.x).toBeGreaterThanOrEqual(8); expect(rect.x + rect.width).toBeLessThanOrEqual(312)
  await page.keyboard.press('Escape')
  expect(await state(page)).toBe(before)
})

for (const problem of ['corrupt', 'unavailable'] as const) {
  test(`read-only ${problem} roster notice retains the fitting and permits explicit builtin selection`, async ({ page }) => {
    await page.evaluate(({ key, problem }) => {
      if (problem === 'corrupt') localStorage.setItem(key, '{broken')
      else {
        const get = Storage.prototype.getItem
        Storage.prototype.getItem = function (name) { if (name === key) throw new Error('Synthetic denied'); return get.call(this, name) }
      }
    }, { key: CHARACTER_KEY, problem })
    const before = await state(page)
    await page.locator('#pilot').click()
    const dialog = page.locator('#pilot-dialog')
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.locator('[data-pilot-id]')).toHaveCount(2)
    await page.keyboard.press('Escape'); expect(await state(page)).toBe(before)
    await page.locator('#pilot').click(); await dialog.locator('[data-pilot-id="all5"]').click()
    expect(JSON.parse(await state(page)).snapshot.fitting.input.skills).toEqual({ defaultLevel: 5, levels: {} })
    if (problem === 'corrupt') expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe('{broken')
  })
}

test('imported immutable fit cannot select or replace its pilot snapshot', async ({ page }) => {
  await page.evaluate(async code => {
    const path = '/src/lib/workbench/store.svelte.ts', codec = '/src/lib/share/codec.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const { decodeFitCodes } = await import(/* @vite-ignore */ codec)
    await workbench.importShare(await decodeFitCodes(code))
  }, codes.evf2)
  const before = await state(page)
  await page.locator('#pilot').click()
  await expect(page.locator('#pilot-dialog [data-pilot-id]:enabled')).toHaveCount(0)
  await page.keyboard.press('Escape'); expect(await state(page)).toBe(before)
})
