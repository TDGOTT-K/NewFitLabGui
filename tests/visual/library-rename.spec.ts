import { expect, test, type Page } from '@playwright/test'
import type { FitInput } from '../../src/lib/engine/types'

// Keep the Node-side fixture independent of renderer rune/IPC implementations.
type PersonalFit = { id: string; name: string; notes: string; tags: string[]; characterName: string;
  request: FitInput & { schemaVersion: 'fit-eval-v1' } }

// Isolated synthetic IPC, not a live Host/native/persistence acceptance result.
const first: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic library fit',
  notes: '', tags: [], characterName: 'Synthetic pilot', request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587,
    modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }
const otherId = first.id.replace('abc', 'abd')
type Library = { version: 1; fits: PersonalFit[]; selectedId: string | null }
type Harness = { renameWrites: PersonalFit[]; failRename: boolean; fitlabPersonalFits: unknown;
  pauseRename: boolean; releaseRename?: () => void; readLibrary: () => Library }

async function setup(page: Page) {
  await page.addInitScript(first => {
    // The selected/current target is deliberately NOT first in persisted order.
    let library: Library = { version: 1, fits: [{ ...structuredClone(first), id: first.id.replace('abc', 'abd'), name: 'Other synthetic fit' }, first], selectedId: first.id }
    const harness = window as unknown as Harness
    harness.renameWrites = []; harness.failRename = false
    harness.readLibrary = () => structuredClone(library)
    const write = async (fit: PersonalFit, select: boolean) => {
      harness.renameWrites.push(structuredClone(fit))
      if (harness.pauseRename) await new Promise<void>(resolve => { harness.releaseRename = resolve })
      if (harness.failRename) return { ok: false, code: 'LIBRARY_IO' }
      // Authentic desktop Save: replace in place or append; metadata writes
      // retain order/selection. The fixture must not provide UI promotion.
      library = { ...library, fits: library.fits.some(row => row.id === fit.id)
        ? library.fits.map(row => row.id === fit.id ? structuredClone(fit) : row)
        : [...library.fits, structuredClone(fit)], selectedId: select ? fit.id : library.selectedId }
      return { ok: true, library: structuredClone(library) }
    }
    harness.fitlabPersonalFits = {
      list: async () => ({ ok: true, library: structuredClone(library) }),
      select: async (id: string) => { library.selectedId = id; return { ok: true, library: structuredClone(library) } },
      save: (fit: PersonalFit) => write(fit, true),
      rename: async (id: string, name: string) => {
        const fit = library.fits.find(row => row.id === id)
        if (!fit) return { ok: false, code: 'LIBRARY_NOT_FOUND' }
        return write({ ...fit, name: name.trim() }, false)
      },
      notes: async (id: string, notes: string) => {
        const fit = library.fits.find(row => row.id === id)
        if (!fit) return { ok: false, code: 'LIBRARY_NOT_FOUND' }
        return write({ ...fit, notes: notes.trim() }, false)
      },
      delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
    }
  }, first)
  await page.goto('/#library')
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText(first.name)
  await page.locator('#fit-library').click()
  await expect(page.locator(`[data-fit-id="${first.id}"]`)).toBeVisible()
}

async function stored(page: Page) {
  return page.evaluate(() => (window as unknown as Harness).readLibrary())
}

async function order(page: Page) {
  return page.locator('.library-row').evaluateAll(rows => rows.map(row => row.getAttribute('data-fit-id')))
}

async function openRename(page: Page, id: string) {
  await page.locator(`[data-fit-id="${id}"]`).press('Shift+F10')
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  return page.locator('.library-rename-dialog')
}

async function saveNotes(page: Page, id: string) {
  await page.locator(`[data-fit-id="${id}"]`).press('ContextMenu')
  await page.getByRole('menuitem', { name: '编辑备注', exact: true }).click()
  const dialog = page.locator('.library-notes-dialog')
  await dialog.getByRole('textbox').fill('Synthetic acknowledged notes')
  await dialog.getByRole('button', { name: '保存备注', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', id)
}

async function releaseWrite(page: Page) {
  await page.evaluate(() => (window as unknown as Harness).releaseRename?.())
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    return (await import(/* @vite-ignore */ path)).workbench.saving
  })).toBe(false)
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      revision: workbench.revision, dirty: workbench.dirty, storage: { ...localStorage },
      writes: (window as unknown as { renameWrites: PersonalFit[] }).renameWrites })
  })
}

test('image handoff captures the exact saved row or dirty working row without opening or saving either', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  await page.evaluate(async other => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const libraryPath = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
    const saved = personalLibrary.fits.find((fit: PersonalFit) => fit.id === other)
    saved.request.cargo = [{ typeId: 34, quantity: 99 }]
    const next = workbench.snapshot()
    next.metadata.name = 'Dirty fit'
    delete next.fitting.cargoForm
    next.fitting.cargo = [{ typeId: 34, count: 12 }]
    workbench.commit(next, { key: 'workbenchTitle.nameChanged', params: {} })
  }, otherId)
  const before = await state(page), disk = await stored(page)
  const row = page.locator(`[data-fit-id="${otherId}"]`)
  await row.click({ button: 'right' })
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const requests: FitInput[] = []
    Object.assign(window, { requests })
    workbench.engineClient.evaluateFit = async (input: FitInput) => {
      requests.push(structuredClone(input))
      return { stats: {}, items: {}, issues: [{ code: 'ENGINE_UNAVAILABLE' }] }
    }
  })
  const dialog = page.locator('.share-image-dialog[open]')
  const entry = page.getByRole('menuitem', { name: '生成图片', exact: true })
  await entry.click()
  await expect(dialog).toBeVisible()
  await expect(page.locator('.library-row-menu')).toHaveCount(0)
  await expect(dialog.getByRole('status')).toContainText('无法验证装配来源')
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
  const working = page.locator(`[data-fit-id="${first.id}"]`)
  await working.press('Shift+F10')
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowUp')
  await expect(entry).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('status')).toContainText('无法验证装配来源')
  await dialog.getByRole('checkbox').last().uncheck()
  await dialog.locator('.flow-head button').click()
  await expect(working).toBeFocused()
  expect(await page.evaluate(() => (window as unknown as { requests: FitInput[] }).requests.map(r => r.cargo)))
    .toEqual([[{ typeId: 34, quantity: 99 }], [{ typeId: 34, quantity: 12 }]])
  expect(await state(page)).toBe(before)
  expect(await stored(page)).toEqual(disk)
  expect(await page.evaluate(() => (window as unknown as Harness).renameWrites)).toEqual([])
})

test('quiet Library rename: keyboard menu and cancellation preserve the draft and return row focus', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  const row = page.locator(`[data-fit-id="${first.id}"]`), before = await state(page)
  const beforeOrder = await order(page)
  await row.focus(); await row.press('Shift+F10')
  const menu = page.locator('.library-row-menu')
  await expect(menu, 'the delivered row menu remains available').toBeVisible({ timeout: 2000 })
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
  expect(await order(page)).toEqual(beforeOrder)
})

test('quiet Library rename: explicit save includes current unsaved input, resets matching history, and reopens clean', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', otherId)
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
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', first.id)
  expect((await stored(page)).fits.map(fit => fit.id)).toEqual([otherId, first.id])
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
  const beforeOrder = await order(page)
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
  expect(await order(page)).toEqual(beforeOrder)
})

test('quiet Library rename: unrelated row preserves dirty open fit, history and selected identity', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.edit({ ...workbench.fit, notes: 'Current unsaved' }, { key: 'workbenchTitle.notesChanged', params: {} })
  })
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', first.id)
  const diskBefore = await stored(page)
  const before = JSON.parse(await state(page)), id = first.id.replace('abc', 'abd')
  const other = page.locator(`[data-fit-id="${id}"]`)
  await other.press('ContextMenu'); await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  await page.locator('.library-rename-dialog input').fill('Other renamed')
  await page.locator('.library-rename-dialog input').press('Enter')
  await expect(other).toContainText('Other renamed'); await expect(other).toBeFocused()
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', id)
  const after = JSON.parse(await state(page))
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'storage']) expect(after[key]).toEqual(before[key])
  expect(after.writes).toHaveLength(1); expect(after.writes[0]).toMatchObject({ id, name: 'Other renamed', request: first.request })
  expect(await page.evaluate(async () => {
    const path = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ path)
    return personalLibrary.selectedId
  })).toBe(first.id)
  const diskAfter = await stored(page)
  expect(diskAfter.fits).toEqual(diskBefore.fits.map(fit => fit.id === id ? { ...fit, name: 'Other renamed' } : fit))
  expect(diskAfter.selectedId).toBe(diskBefore.selectedId)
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
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', id)
  expect((await stored(page)).fits.map(fit => fit.id)).toEqual([otherId, first.id, id])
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

for (const theme of ['dark', 'light']) test(`Library acknowledged row order ${theme}: Notes and Rename share last-success precedence`, async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
  await saveNotes(page, first.id)
  const dialog = await openRename(page, otherId)
  await dialog.getByRole('textbox').fill('Other synthetic renamed after Notes')
  await dialog.getByRole('textbox').press('Enter'); await expect(dialog).not.toBeVisible()
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', otherId)
  await expect(page.locator(`[data-fit-id="${otherId}"]`)).toBeFocused()
  // The next acknowledged Notes action must also supersede Rename.
  await saveNotes(page, first.id)
  expect((await stored(page)).fits.map(fit => fit.id)).toEqual([otherId, first.id])
  expect((await stored(page)).selectedId).toBe(first.id)
})

for (const dirty of [false, true]) test(`Library acknowledged row order: successful Paste supersedes Rename with ${dirty ? 'dirty' : 'clean'} editor`, async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  if (dirty) await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.edit({ ...workbench.fit, notes: 'Unrelated draft survives Paste' }, { key: 'workbenchTitle.notesChanged', params: {} })
  })
  const dialog = await openRename(page, otherId)
  await dialog.getByRole('textbox').fill('Renamed synthetic Paste source')
  await dialog.getByRole('textbox').press('Enter'); await expect(dialog).not.toBeVisible()
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', otherId)
  await page.locator(`[data-fit-id="${otherId}"]`).press('Shift+F10')
  await page.getByRole('menuitem', { name: '复制', exact: true }).click()
  const before = JSON.parse(await state(page)), diskBefore = await stored(page)
  await page.evaluate(() => { (window as unknown as Harness).pauseRename = true })
  await page.locator('.library-paste-space').press('Shift+F10')
  await page.getByRole('menuitem', { name: '粘贴', exact: true }).click()
  await expect.poll(async () => JSON.parse(await state(page)).writes.length).toBe(2)
  // A pending write must not retire the previously acknowledged presentation.
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', otherId)
  await page.evaluate(() => (window as unknown as Harness).releaseRename?.())
  await expect(page.locator('.library-notice')).toContainText('已粘贴')
  const after = JSON.parse(await state(page)), pasted: PersonalFit = after.writes[1]
  expect(after.writes).toHaveLength(2)
  expect(pasted.id).toMatch(/^personal-[\da-f-]{36}$/)
  expect(pasted.id).not.toBe(first.id); expect(pasted.id).not.toBe(otherId)
  expect(pasted).toEqual({ ...diskBefore.fits.find(fit => fit.id === otherId)!, id: pasted.id, name: 'Renamed synthetic Paste source · 副本' })
  await expect(page.locator('.library-row').nth(dirty ? 1 : 0)).toHaveAttribute('data-fit-id', pasted.id)
  if (dirty) await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', first.id)
  expect(await stored(page)).toEqual({ ...diskBefore, fits: [...diskBefore.fits, pasted], selectedId: pasted.id })
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'storage']) expect(after[key]).toEqual(before[key])
})

test('Library acknowledged row order: failed Paste retains Rename promotion and persisted order', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  const dialog = await openRename(page, first.id)
  await dialog.getByRole('textbox').fill('Renamed synthetic source before failed Paste')
  await dialog.getByRole('textbox').press('Enter'); await expect(dialog).not.toBeVisible()
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', first.id)
  await page.locator(`[data-fit-id="${first.id}"]`).press('Shift+F10')
  await page.getByRole('menuitem', { name: '复制', exact: true }).click()
  const before = JSON.parse(await state(page)), diskBefore = await stored(page), orderBefore = await order(page)
  await page.evaluate(() => { (window as unknown as Harness).failRename = true })
  await page.locator('.library-paste-space').press('Shift+F10')
  await page.getByRole('menuitem', { name: '粘贴', exact: true }).click()
  await expect(page.locator('.library-notice')).toContainText('LIBRARY_IO')
  const after = JSON.parse(await state(page))
  expect(after.writes).toHaveLength(2)
  await expect(page.locator(`[data-fit-id="${after.writes[1].id}"]`)).toHaveCount(0)
  expect(await order(page)).toEqual(orderBefore)
  expect(await stored(page)).toEqual(diskBefore)
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'storage']) expect(after[key]).toEqual(before[key])
})

test('Library acknowledged row order: Rename preserves query/tag/hull filters and never forces an excluded row visible', async ({ page }) => {
  test.skip(test.info().project.name !== 'new', 'New GUI regression only')
  await setup(page)
  for (const path of [['舰船', '护卫舰'], ['舰船', '护卫舰', '标准护卫舰'], ['舰船', '护卫舰', '标准护卫舰', '米玛塔尔']]) {
    await page.locator(`button[data-library-filter='g:${JSON.stringify(path)}']`).click()
  }
  const hull = page.locator('[data-library-filter="h:587"]')
  await hull.click()
  await page.getByRole('button', { name: '添加筛选标签', exact: true }).click()
  await page.locator('.library-tag-choices button').filter({ hasText: '无标签' }).click()
  const search = page.locator('#library-search')
  await search.fill('synthetic')
  await expect(page.locator('.library-row')).toHaveCount(2)
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', otherId)
  const dialog = await openRename(page, first.id)
  await dialog.getByRole('textbox').fill('Synthetic renamed under filters')
  await dialog.getByRole('textbox').press('Enter'); await expect(dialog).not.toBeVisible()
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', first.id)
  await expect(search).toHaveValue('synthetic')
  await expect(hull).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.filter-tag > span')).toHaveText('无标签')
  await openRename(page, first.id)
  await dialog.getByRole('textbox').fill('Outside active query')
  await dialog.getByRole('textbox').press('Enter'); await expect(dialog).not.toBeVisible()
  await expect(page.locator(`[data-fit-id="${first.id}"]`)).toHaveCount(0)
  await expect(page.locator('.library-row')).toHaveCount(1)
  await expect(search).toHaveValue('synthetic')
  await expect(hull).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.filter-tag > span')).toHaveText('无标签')
  await search.fill('')
  await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', first.id)
  expect((await stored(page)).fits.map(fit => fit.id)).toEqual([otherId, first.id])
})

for (const nextView of ['closed', 'filtered', 'hidden', 'new-visit', 'new-dialog'] as const) {
  test(`Library Rename late receipt ${nextView}: persistence remains valid without hijacking newer view/feedback/focus`, async ({ page }) => {
    test.skip(test.info().project.name !== 'new', 'New GUI regression only')
    await setup(page)
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      workbench.edit({ ...workbench.fit, notes: 'Unrelated dirty editor survives' }, { key: 'workbenchTitle.notesChanged', params: {} })
    })
    const before = JSON.parse(await state(page)), diskBefore = await stored(page)
    await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', first.id)
    await page.evaluate(() => { (window as unknown as Harness).pauseRename = true })
    const dialog = await openRename(page, otherId)
    await dialog.getByRole('textbox').fill('Delayed synthetic acknowledged name')
    await dialog.getByRole('textbox').press('Enter')
    await expect(page.locator(`[data-fit-id="${otherId}"]`)).toBeDisabled()
    await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', first.id)
    if (nextView === 'closed') {
      // Hold the native queued close notification until after the ACK. Escape
      // must retire ownership synchronously, not depend on that later event.
      await dialog.evaluate(el => el.addEventListener('close', event => {
        if (event.isTrusted) event.stopImmediatePropagation()
      }, { capture: true }))
    }
    await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible()
    if (nextView === 'hidden' || nextView === 'new-visit' || nextView === 'new-dialog') {
      await page.evaluate(() => { location.hash = '#characters' })
      await expect(page.locator('#library-page')).not.toBeVisible()
    }
    if (nextView === 'new-visit') {
      await page.evaluate(() => { location.hash = '#library' })
      await expect(page.locator('#library-page')).toBeVisible()
    }
    const focus = nextView === 'new-dialog' ? page.locator('.character-action-dialog input')
      : nextView === 'hidden' ? page.locator('#character-search') : page.locator('#library-search')
    if (nextView === 'new-dialog') {
      await page.locator('#character-add').click()
      await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
      await focus.fill('Newer unsent dialog')
    } else if (nextView === 'filtered') await focus.fill('synthetic')
    await focus.focus()
    await releaseWrite(page)
    await expect(focus).toBeFocused()
    await expect(dialog).not.toBeVisible()
    await expect(page.locator('#library-page .library-notice')).toHaveCount(0)
    if (nextView === 'closed') {
      await dialog.dispatchEvent('close')
      await expect(focus).toBeFocused()
      await expect(page.locator('#library-page .library-notice')).toHaveCount(0)
    }
    if (nextView === 'new-dialog') {
      await expect(page.locator('.character-action-dialog')).toBeVisible()
      await expect(focus).toHaveValue('Newer unsent dialog')
    }
    if (nextView === 'hidden' || nextView === 'new-dialog') {
      if (nextView === 'new-dialog') await page.keyboard.press('Escape')
      await page.evaluate(() => { location.hash = '#library' })
      await expect(page.locator('#library-page')).toBeVisible()
    }
    // Closing alone retires feedback, not the explicit same-view promotion.
    // Filter/navigation changes retire that presentation ownership as well.
    await expect(page.locator('.library-row').first()).toHaveAttribute('data-fit-id', nextView === 'closed' ? otherId : first.id)
    const after = JSON.parse(await state(page)), diskAfter = await stored(page)
    for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'storage']) expect(after[key]).toEqual(before[key])
    expect(after.writes).toHaveLength(1)
    expect(diskAfter).toEqual({ ...diskBefore, fits: diskBefore.fits.map(fit => fit.id === otherId
      ? { ...fit, name: 'Delayed synthetic acknowledged name' } : fit) })
  })
}
