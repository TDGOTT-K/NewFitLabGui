import { expect, test, type Page } from '@playwright/test'
import type { FitInput } from '../../src/lib/engine/types'
import { t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'

// Deterministic fixture identity, isolated synthetic persistence; not live Host evidence.
const first = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Library notes fixture',
  notes: 'First line\nSecond line', tags: ['Fixture'], characterName: 'Fixture pilot',
  request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [], cargo: null,
    implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } satisfies FitInput & { schemaVersion: 'fit-eval-v1' } }
type Record = typeof first

async function setup(page: Page) {
  await page.addInitScript(first => {
    let library = { version: 1, fits: [first, { ...structuredClone(first), id: first.id.replace('abc', 'abd'), name: 'Other row' }], selectedId: first.id }
    const h = window as unknown as { fitlabPersonalFits: unknown; notesWrites: Record[]; failNotes: boolean;
      pauseNotes: boolean; releaseNotes?: () => void }
    h.notesWrites = []; h.failNotes = false; h.pauseNotes = false
    const write = async (record: Record, select: boolean) => {
      h.notesWrites.push(structuredClone(record))
      if (h.pauseNotes) await new Promise<void>(resolve => { h.releaseNotes = resolve })
      if (h.failNotes) return { ok: false, code: 'LIBRARY_IO' }
      // Production persistence replaces in place; presentation promotion must
      // come from the Library command, not accidentally from this test bridge.
      const existing = library.fits.some(fit => fit.id === record.id)
      library.fits = existing ? library.fits.map(fit => fit.id === record.id ? structuredClone(record) : fit)
        : [...library.fits, structuredClone(record)]
      if (select) library.selectedId = record.id
      return { ok: true, library: structuredClone(library) }
    }
    h.fitlabPersonalFits = {
      list: async () => ({ ok: true, library: structuredClone(library) }),
      select: async (id: string) => { library.selectedId = id; return { ok: true, library: structuredClone(library) } },
      save: (record: Record) => write(record, true),
      notes: (id: string, notes: string) => write({ ...library.fits.find(fit => fit.id === id)!, notes }, false),
    }
  }, first)
  await page.goto('/#library')
  // Startup restores the selected row asynchronously, then changes the route.
  // Do not race that continuation with the explicit return to Library.
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText(first.name)
  await page.locator('#fit-library').click()
  await expect(page).toHaveURL(/#library$/)
  await expect(page.locator(`[data-fit-id="${first.id}"]`)).toBeVisible()
  await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))) })
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const libraryPath = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
    return { snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future, revision: workbench.revision,
      dirty: workbench.dirty, inputVersion: workbench.computation.inputVersion, selected: personalLibrary.selectedId,
      local: { ...localStorage }, session: { ...sessionStorage } }
  })
}

async function open(page: Page, id = first.id) {
  const row = page.locator(`[data-fit-id="${id}"]`)
  await row.focus(); await row.press('Shift+F10')
  await page.getByRole('menuitem', { name: '编辑备注', exact: true }).click({ timeout: 2500 })
  return page.locator('.library-notes-dialog')
}

test('Library Edit notes opens focused max4000 full multiline notes; cancellation is quiet', async ({ page }) => {
  await setup(page)
  const before = await state(page), dialog = await open(page), input = dialog.getByRole('textbox')
  await expect(input).toBeFocused(); await expect(input).toHaveValue(first.notes)
  await expect(input).toHaveAttribute('maxlength', '4000'); await expect(input).toHaveAttribute('rows', '7')
  await input.fill('Not saved'); await input.press('Escape')
  await expect(dialog).not.toBeVisible(); await expect(page.locator(`[data-fit-id="${first.id}"]`)).toBeFocused()
  expect(await state(page)).toEqual(before)
  expect(await page.evaluate(() => (window as unknown as { notesWrites: Record[] }).notesWrites)).toEqual([])
})

test('Library Edit notes explicitly saves full dirty current draft without resetting undo/redo or equipment', async ({ page }) => {
  await setup(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const next = workbench.snapshot()
    next.metadata.name = 'Dirty name'; next.metadata.notes = 'Dirty notes'; next.metadata.tags = ['Opaque']
    next.fitting.input.implants = [10208]; next.fitting.input.boosters = [9950]
    next.fitting.input.skills = { defaultLevel: 5, levels: { 3300: 0 } }
    workbench.commit(next, { key: 'workbenchTitle.notesChanged', params: {} })
    workbench.edit({ ...workbench.fit, notes: 'Redo notes' }, { key: 'workbenchTitle.notesChanged', params: {} }); workbench.undo()
  })
  const before = await state(page), dialog = await open(page)
  await expect(dialog.getByRole('textbox')).toHaveValue('Dirty notes')
  await dialog.getByRole('textbox').fill('  <b>{notes} $&</b>\nSecond line  ')
  expect(await state(page)).toEqual(before)
  await dialog.getByRole('button', { name: '保存备注', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  const after = await state(page)
  expect(after.snapshot.metadata).toEqual({ name: 'Dirty name', notes: '<b>{notes} $&</b>\nSecond line', tags: ['Opaque'] })
  expect(after.snapshot.fitting).toEqual(before.snapshot.fitting)
  expect(after.past).toEqual(before.past); expect(after.future).toEqual(before.future); expect(after.dirty).toBe(false)
  expect(after.inputVersion).toBe(before.inputVersion)
  const writes = await page.evaluate(() => (window as unknown as { notesWrites: Record[] }).notesWrites)
  expect(writes).toHaveLength(1); expect(writes[0]).toMatchObject({ name: 'Dirty name', notes: '<b>{notes} $&</b>\nSecond line',
    request: { implants: [10208], boosters: [9950], skills: { defaultLevel: 5, levels: { 3300: 0 } } } })
  await page.locator(`[data-fit-id="${first.id}"]`).click()
  await expect(page.locator('#fit-notes-text')).toHaveText('<b>{notes} $&</b>\nSecond line')
})

test('Library Edit notes on another row preserves dirty current editor, history and selected identity', async ({ page }) => {
  await setup(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.edit({ ...workbench.fit, notes: 'Keep current dirty' }, { key: 'workbenchTitle.notesChanged', params: {} })
  })
  const before = await state(page), id = first.id.replace('abc', 'abd'), dialog = await open(page, id)
  await dialog.getByRole('textbox').fill('  Other notes  ')
  await dialog.getByRole('button', { name: '保存备注', exact: true }).click(); await expect(dialog).not.toBeVisible()
  await expect(page.locator(`[data-fit-id="${id}"] .library-fit-notes`)).toHaveText('Other notes')
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', id)
  expect(await state(page)).toEqual(before)
})

test('Library Edit notes failure stays retryable; single-flight submit and cancelled late receipt never overwrite newer work/view', async ({ page }) => {
  await setup(page)
  const before = await state(page), dialog = await open(page), input = dialog.getByRole('textbox')
  await input.fill('Submitted notes')
  await page.evaluate(() => { const h = window as unknown as { failNotes: boolean }; h.failNotes = true })
  await dialog.getByRole('button', { name: '保存备注', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible(); await expect(input).toHaveValue('Submitted notes')
  expect(await state(page)).toEqual(before)
  await page.evaluate(() => { const h = window as unknown as { failNotes: boolean; pauseNotes: boolean }; h.failNotes = false; h.pauseNotes = true })
  await dialog.getByRole('button', { name: '保存备注', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '保存备注', exact: true })).toBeDisabled()
  await page.locator('#library-notes-form').evaluate(form => { (form as HTMLFormElement).requestSubmit(); (form as HTMLFormElement).requestSubmit() })
  expect(await page.evaluate(() => (window as unknown as { notesWrites: Record[] }).notesWrites.length)).toBe(2)
  await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.edit({ ...workbench.fit, notes: 'After submit' }, { key: 'workbenchTitle.notesChanged', params: {} })
    location.hash = '#characters'
  })
  await expect(page.locator('#library-page')).not.toBeVisible()
  const changed = await state(page)
  await page.evaluate(() => (window as unknown as { releaseNotes: () => void }).releaseNotes())
  await expect.poll(async () => {
    return page.evaluate(async () => { const path = '/src/lib/workbench/store.svelte.ts'; return (await import(/* @vite-ignore */ path)).workbench.saving })
  }).toBe(false)
  expect(await state(page)).toEqual(changed)
  await page.evaluate(() => { location.hash = '#library' })
  await expect(page.locator('.library-notice')).toHaveCount(0)
  const reopened = await open(page)
  await expect(reopened.getByRole('textbox')).toHaveValue('After submit')
  await reopened.getByRole('textbox').fill('Cancel again'); await reopened.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(reopened).not.toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { notesWrites: Record[] }).notesWrites.length)).toBe(2)
})

test('Library Edit notes never-saved row and empty notes are explicitly saved; leaving before submit is quiet', async ({ page }) => {
  await setup(page)
  const id = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(587, 'Never saved'); return workbench.fit.id
  })
  const dialog = await open(page, id), before = await state(page)
  await dialog.getByRole('textbox').fill('Discard form'); await page.evaluate(() => { location.hash = '#characters' })
  await expect(dialog).not.toBeVisible(); expect(await state(page)).toEqual(before)
  await page.evaluate(() => { location.hash = '#library' })
  await open(page, id); await dialog.getByRole('textbox').fill('   ')
  await dialog.getByRole('button', { name: '保存备注', exact: true }).click(); await expect(dialog).not.toBeVisible()
  expect((await state(page)).dirty).toBe(false)
  expect(await page.evaluate(() => (window as unknown as { notesWrites: Record[] }).notesWrites)).toMatchObject([{ id, notes: '' }])
})

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`Library Edit notes ${locale}/${theme}: focused full content, old geometry, no writes on locale/render`, async ({ page }, testInfo) => {
    await setup(page)
    if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    const dialog = await open(page)
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path); language.set(locale)
    }, locale)
    await expect(dialog).toHaveAttribute('aria-label', t(locale, 'library.notesTitle', { name: first.name }))
    await expect(dialog.getByRole('button', { name: t(locale, 'library.saveNotes'), exact: true })).toBeVisible()
    await expect(dialog.getByRole('textbox')).toBeFocused(); await expect(dialog.getByRole('textbox')).toHaveValue(first.notes)
    expect(await dialog.evaluate(el => ({ width: el.getBoundingClientRect().width, box: getComputedStyle(el).boxSizing }))).toEqual({ width: 620, box: 'border-box' })
    await expect(dialog.getByRole('textbox')).toHaveCSS('min-height', '130px')
    await expect(dialog.getByRole('textbox')).toHaveCSS('resize', 'vertical')
    expect(await dialog.evaluate(root => [...root.querySelectorAll('*')].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth).length)).toBe(0)
    await page.screenshot({ path: testInfo.outputPath(`library-edit-notes-${locale}-${theme}.png`) })
    const before = await state(page); await page.keyboard.press('Escape'); expect(await state(page)).toEqual(before)
    expect(await page.evaluate(() => (window as unknown as { notesWrites: Record[] }).notesWrites)).toEqual([])
  })
}
