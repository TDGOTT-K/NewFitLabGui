import { expect, test, type Page } from '@playwright/test'
import type { FitInput } from '../../src/lib/engine/types'

// Keep the Node-side fixture independent of renderer rune/IPC implementations.
type PersonalFit = { id: string; name: string; notes: string; tags: string[]; characterName: string;
  request: FitInput & { schemaVersion: 'fit-eval-v1' } }

// Isolated synthetic IPC, not a live Host/native/persistence acceptance result.
const first: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic library fit',
  notes: '', tags: [], characterName: 'Synthetic pilot', request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587,
    modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }

async function setup(page: Page) {
  await page.addInitScript(first => {
    let library = { version: 1 as const, fits: [first, { ...structuredClone(first), id: first.id.replace('abc', 'abd'), name: 'Other synthetic fit' }], selectedId: first.id }
    const harness = window as unknown as { renameWrites: PersonalFit[]; failRename: boolean; fitlabPersonalFits: unknown;
      pauseRename: boolean; releaseRename?: () => void }
    harness.renameWrites = []; harness.failRename = false
    harness.fitlabPersonalFits = {
      list: async () => ({ ok: true, library: structuredClone(library) }),
      select: async (id: string) => { library.selectedId = id; return { ok: true, library: structuredClone(library) } },
      save: async (fit: PersonalFit) => {
        harness.renameWrites.push(structuredClone(fit))
        if (harness.pauseRename) await new Promise<void>(resolve => { harness.releaseRename = resolve })
        if (harness.failRename) return { ok: false, code: 'LIBRARY_IO' }
        library = { ...library, fits: [structuredClone(fit), ...library.fits.filter(row => row.id !== fit.id)] }
        return { ok: true, library: structuredClone(library) }
      },
      rename: async (id: string, name: string) => {
        const fit = library.fits.find(row => row.id === id)
        if (!fit) return { ok: false, code: 'LIBRARY_NOT_FOUND' }
        harness.renameWrites.push({ ...structuredClone(fit), name })
        if (harness.failRename) return { ok: false, code: 'LIBRARY_IO' }
        fit.name = name
        return { ok: true, library: structuredClone(library) }
      },
      delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
    }
  }, first)
  await page.goto('/#library')
  await expect(page.locator('#editor-page h1')).toHaveText(first.name)
  await page.locator('#fit-library').click()
  await expect(page.locator(`[data-fit-id="${first.id}"]`)).toBeVisible()
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      revision: workbench.revision, dirty: workbench.dirty, storage: { ...localStorage },
      writes: (window as unknown as { renameWrites: PersonalFit[] }).renameWrites })
  })
}

test('quiet Library rename: keyboard menu and cancellation preserve the draft and return row focus', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  const row = page.locator(`[data-fit-id="${first.id}"]`), before = await state(page)
  await row.focus(); await row.press('Shift+F10')
  const menu = page.locator('.library-row-menu')
  await expect(menu, 'old active row opens a menu; current implementation has no handler').toBeVisible({ timeout: 2000 })
  await expect(menu.getByRole('menuitem', { name: '编辑备注', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).not.toBeVisible(); await expect(row).toBeFocused()
  expect(await state(page)).toBe(before)
  await row.press('ContextMenu')
  await menu.getByRole('menuitem', { name: '重命名', exact: true }).click()
  const dialog = page.locator('.library-rename-dialog'), input = dialog.getByRole('textbox')
  await expect(input).toBeFocused(); await expect(input).toHaveValue(first.name)
  expect(await input.evaluate(el => [(el as HTMLInputElement).selectionStart, (el as HTMLInputElement).selectionEnd])).toEqual([0, first.name.length])
  await input.fill('Must not be saved'); await input.press('Escape')
  await expect(dialog).not.toBeVisible(); await expect(row).toBeFocused()
  expect(await state(page)).toBe(before)
  await row.click({ button: 'right', position: { x: (await row.boundingBox())!.width - 4, y: 20 } })
  await expect(menu).toBeVisible()
  const box = await menu.boundingBox()
  expect(box!.width).toBe(250) // Old style.css: * border-box + #menu width250.
  expect(box!.x).toBeGreaterThanOrEqual(8); expect(box!.y).toBeGreaterThanOrEqual(8)
  expect(box!.x + box!.width).toBeLessThanOrEqual(1432)
  await page.getByRole('heading', { name: '装配库', exact: true }).click()
  await expect(menu).not.toBeVisible(); expect(await state(page)).toBe(before)
})

test('quiet Library rename: explicit save includes current unsaved input, resets matching history, and reopens clean', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  await page.locator(`[data-fit-id="${first.id}"]`).click()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const next = workbench.snapshot()
    next.metadata.name = 'Working draft name'; next.metadata.notes = 'Unsaved notes'; next.metadata.tags = ['Synthetic']
    next.fitting.input.implants = [10208]; next.fitting.input.boosters = [9950]
    next.fitting.input.skills = { defaultLevel: 5, levels: { 3300: 0 } }
    workbench.commit(next, { key: 'workbenchTitle.nameChanged', params: {} })
  })
  await page.locator('#fit-library').click()
  const row = page.locator(`[data-fit-id="${first.id}"]`)
  await expect(row).toContainText('Working draft name'); await expect(row).toContainText('草稿')
  const before = await state(page)
  await row.click({ button: 'right' }); await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  const input = page.locator('.library-rename-dialog input')
  await expect(input).toHaveValue('Working draft name')
  await input.fill('   '); await expect(page.locator('.library-rename-dialog button[type=submit]')).toBeDisabled()
  expect(await state(page)).toBe(before)
  await input.fill('  Renamed <b>{name} $&</b>  '); await input.press('Enter')
  await expect(page.locator('.library-rename-dialog')).not.toBeVisible()
  await expect(row).toContainText('Renamed <b>{name} $&</b>'); await expect(row).not.toContainText('草稿')
  await expect(row).toBeFocused()
  const accepted = JSON.parse(await state(page))
  expect(accepted.writes).toHaveLength(1)
  expect(accepted.writes[0]).toMatchObject({ id: first.id, name: 'Renamed <b>{name} $&</b>', notes: 'Unsaved notes', tags: ['Synthetic'],
    request: { implants: [10208], boosters: [9950], skills: { defaultLevel: 5, levels: { 3300: 0 } } } })
  expect(accepted.snapshot.fitting).toEqual(JSON.parse(before).snapshot.fitting)
  expect(accepted.past).toEqual([]); expect(accepted.future).toEqual([]); expect(accepted.dirty).toBe(false)
  await row.click(); await expect(page.locator('#editor-page h1')).toHaveText('Renamed <b>{name} $&</b>')
  expect(JSON.parse(await state(page)).writes).toHaveLength(1)
})

test('quiet Library rename: failed save retains dialog and undo, cancellation never retries the write', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  const row = page.locator(`[data-fit-id="${first.id}"]`)
  const before = JSON.parse(await state(page))
  await page.evaluate(() => { (window as unknown as { failRename: boolean }).failRename = true })
  await row.press('Shift+F10'); await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  const dialog = page.locator('.library-rename-dialog')
  await dialog.getByRole('textbox').fill('Fails explicitly'); await dialog.getByRole('textbox').press('Enter')
  await expect(dialog.getByRole('alert')).toBeVisible(); await expect(dialog).toBeVisible()
  const failed = JSON.parse(await state(page))
  expect(failed.writes).toHaveLength(1)
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'storage']) expect(failed[key]).toEqual(before[key])
  await page.keyboard.press('Escape'); await expect(row).toBeFocused()
  expect(JSON.parse(await state(page)).writes).toHaveLength(1)
})

test('quiet Library rename: unrelated row preserves dirty open fit, history and selected identity', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.edit({ ...workbench.fit, notes: 'Current unsaved' }, { key: 'workbenchTitle.notesChanged', params: {} })
  })
  const before = JSON.parse(await state(page)), id = first.id.replace('abc', 'abd')
  const other = page.locator(`[data-fit-id="${id}"]`)
  await other.press('ContextMenu'); await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  await page.locator('.library-rename-dialog input').fill('Other renamed')
  await page.locator('.library-rename-dialog input').press('Enter')
  await expect(other).toContainText('Other renamed'); await expect(other).toBeFocused()
  const after = JSON.parse(await state(page))
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'storage']) expect(after[key]).toEqual(before[key])
  expect(after.writes).toHaveLength(1); expect(after.writes[0]).toMatchObject({ id, name: 'Other renamed', request: first.request })
  expect(await page.evaluate(async () => {
    const path = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ path)
    return personalLibrary.selectedId
  })).toBe(first.id)
})

test('quiet Library rename: never-saved personal draft is listed and saved only by explicit submit', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  const id = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(587, 'New synthetic working fit')
    return workbench.fit.id
  })
  const row = page.locator(`[data-fit-id="${id}"]`)
  await expect(row).toContainText('New synthetic working fit'); await expect(row).toContainText('草稿')
  expect(JSON.parse(await state(page)).writes).toHaveLength(0)
  await row.press('Shift+F10'); await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  await page.locator('.library-rename-dialog input').fill('New explicitly saved'); await page.locator('.library-rename-dialog input').press('Enter')
  await expect(row).toContainText('New explicitly saved'); await expect(row).not.toContainText('草稿')
  expect(JSON.parse(await state(page)).writes).toHaveLength(1)
})

test('quiet Library rename: projected rows preserve saved-row consent and never-saved draft return without writing', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  for (const fresh of [false, true]) {
    const id = await page.evaluate(async fresh => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      if (fresh) {
        const creating = workbench.newPersonal(587, 'Never saved working row')
        await workbench.resolveTransition('discard'); await creating
      }
      workbench.edit({ ...workbench.fit, notes: 'Keep current unsaved notes' }, { key: 'workbenchTitle.notesChanged', params: {} })
      return workbench.fit.id
    }, fresh)
    await page.evaluate(() => { location.hash = '#library' })
    const row = page.locator(`[data-fit-id="${id}"]`)
    await expect(row).toContainText('草稿')
    const before = await state(page)
    await row.click()
    const guard = page.locator('#draft-transition-dialog')
    if (fresh) {
      // A never-saved row has no older disk record to replace the draft with.
      await expect(page).toHaveURL(/#fitting$/)
      await expect(guard).not.toBeVisible()
    } else {
      await expect(guard).toBeVisible()
      await expect(page).toHaveURL(/#library$/)
      await page.keyboard.press('Escape')
      await expect(guard).not.toBeVisible()
    }
    expect(await state(page)).toBe(before)
  }
})

test('quiet Library rename: route/viewport dismissal and locale rendering never save or replace drafts', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  const row = page.locator(`[data-fit-id="${first.id}"]`), before = JSON.parse(await state(page))
  await row.press('Shift+F10'); await expect(page.locator('.library-row-menu')).toBeVisible()
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(page.locator('.library-row-menu')).not.toBeVisible()
  await page.evaluate(() => { location.hash = '#library' }); await expect(row).toBeVisible()
  await row.press('Shift+F10'); await expect(page.locator('.library-row-menu')).toBeVisible()
  await page.setViewportSize({ width: 1400, height: 900 }); await expect(page.locator('.library-row-menu')).not.toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  // Drain the final viewport resize before opening a new menu. That event is
  // intentionally a dismissal and may be delivered after setViewportSize.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await row.press('ContextMenu')
  await page.evaluate(async () => {
    const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
    language.set('en')
  })
  await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible()
  await expect(page.locator('.library-row-menu .menu-title')).toHaveText(first.name)
  await page.keyboard.press('Escape'); await expect(row).toBeFocused()
  const after = JSON.parse(await state(page))
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'writes']) expect(after[key]).toEqual(before[key])
  // Built-in fixed examples remain read-only, not silently written into personal storage.
  await page.locator('.library-row:not([data-fit-id^="personal-"])').press('Shift+F10')
  await expect(page.locator('.library-row-menu')).not.toBeVisible()
})

test('quiet Library rename: pending explicit save marks only its row busy and refuses duplicate submission', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  const row = page.locator(`[data-fit-id="${first.id}"]`)
  await page.evaluate(() => { (window as unknown as { pauseRename: boolean }).pauseRename = true })
  await row.press('Shift+F10'); await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  const input = page.locator('.library-rename-dialog input')
  await input.fill('Pending explicit name'); await input.press('Enter')
  await expect(row).toBeDisabled(); await expect(row).toHaveAttribute('aria-busy', 'true')
  await expect(page.locator(`[data-fit-id="${first.id.replace('abc', 'abd')}"]`)).toBeEnabled()
  await expect(input).toBeDisabled(); await expect(page.locator('.library-rename-dialog button[type=submit]')).toBeDisabled()
  await page.locator('.library-rename-dialog form').dispatchEvent('submit')
  expect(JSON.parse(await state(page)).writes).toHaveLength(1)
  await page.evaluate(() => { (window as unknown as { releaseRename?: () => void }).releaseRename?.() })
  await expect(page.locator('.library-rename-dialog')).not.toBeVisible()
  await expect(row).toBeEnabled(); await expect(row).not.toHaveAttribute('aria-busy', 'true')
  await expect(row).toBeFocused(); await expect(row).toContainText('Pending explicit name')
})
