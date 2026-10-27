import { expect, test, type Page } from '@playwright/test'
import type { FitInput } from '../../src/lib/engine/types'

type PersonalFit = { id: string; name: string; notes: string; tags: string[]; characterName: string;
  request: FitInput & { schemaVersion: 'fit-eval-v1' } }
const first: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic delete {name} $& <b>',
  notes: '', tags: [], characterName: '', request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587,
    modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }
const otherId = first.id.replace('abc', 'abd')
type Harness = { deleteCalls: string[]; saves: PersonalFit[]; holdDelete: boolean; failDelete: boolean; releaseDelete?: () => void }

// Synthetic renderer persistence only; never labeled live Host/native acceptance.
async function setup(page: Page) {
  await page.addInitScript(first => {
    let library = { version: 1 as const, fits: [first, { ...structuredClone(first), id: first.id.replace('abc', 'abd'), name: 'Other synthetic' }], selectedId: first.id as string | null }
    const harness = window as unknown as Harness & { fitlabPersonalFits: unknown }
    harness.deleteCalls = []; harness.saves = []; harness.holdDelete = false; harness.failDelete = false
    const reply = () => ({ ok: true, library: structuredClone(library) })
    harness.fitlabPersonalFits = {
      list: async () => reply(),
      select: async (id: string) => { library.selectedId = id; return reply() },
      save: async (fit: PersonalFit) => {
        harness.saves.push(structuredClone(fit))
        library.fits = [structuredClone(fit), ...library.fits.filter(row => row.id !== fit.id)]; library.selectedId = fit.id
        return reply()
      },
      delete: async (id: string) => {
        harness.deleteCalls.push(id)
        if (harness.holdDelete) await new Promise<void>(resolve => { harness.releaseDelete = resolve })
        if (harness.failDelete) return { ok: false, code: 'LIBRARY_IO' }
        library.fits = library.fits.filter(row => row.id !== id)
        if (library.selectedId === id) library.selectedId = null
        return reply()
      },
    }
  }, first)
  await page.goto('/#library')
  await expect(page.locator('#editor-page h1')).toHaveText(first.name)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.edit({ ...workbench.fit, notes: 'Unsaved fitting kept until confirmed deletion' }, { key: 'workbenchTitle.notesChanged', params: {} })
  })
  await page.locator('#fit-library').click()
  await expect(page.locator('#library-page')).toBeVisible()
}
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const lib = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ lib)
    const harness = window as unknown as Harness
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      revision: workbench.revision, dirty: workbench.dirty, deleted: workbench.editorDeleted,
      selectedId: personalLibrary.selectedId, storage: { ...localStorage }, saves: harness.saves, calls: harness.deleteCalls })
  })
}
async function menuDelete(page: Page, id = first.id) {
  const row = page.locator(`[data-fit-id="${id}"]`)
  await expect(row).toBeVisible(); await row.focus(); await row.press('Shift+F10')
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '删除装配', exact: true })).toBeVisible()
}
test.beforeEach(() => { test.skip(test.info().project.name !== 'new', 'New GUI regression only') })

test('quiet Library delete: keyboard menu navigation reaches Delete and wraps without writing', async ({ page }) => {
  await setup(page)
  const before = await state(page), row = page.locator(`[data-fit-id="${first.id}"]`)
  await row.press('ContextMenu')
  const rename = page.getByRole('menuitem', { name: '重命名', exact: true })
  const notes = page.getByRole('menuitem', { name: '编辑备注', exact: true })
  const copy = page.getByRole('menuitem', { name: '复制', exact: true })
  const remove = page.getByRole('menuitem', { name: '删除', exact: true })
  await expect(notes).toBeFocused()
  await page.keyboard.press('ArrowDown'); await expect(rename).toBeFocused()
  await page.keyboard.press('ArrowDown'); await expect(copy).toBeFocused()
  await page.keyboard.press('ArrowDown'); await expect(remove).toBeFocused()
  await page.keyboard.press('ArrowDown'); await expect(notes).toBeFocused()
  await page.keyboard.press('ArrowUp'); await expect(remove).toBeFocused()
  await page.keyboard.press('Home'); await expect(notes).toBeFocused()
  await page.keyboard.press('End'); await expect(remove).toBeFocused()
  await page.keyboard.press('Enter'); await expect(page.locator('.library-delete-dialog')).toBeVisible()
  await page.keyboard.press('Escape'); await expect(row).toBeFocused()
  expect(await state(page)).toBe(before)
})

test('quiet Library delete: named confirmation and Escape/close are zero-write cancellations with row focus', async ({ page }) => {
  await setup(page)
  const before = await state(page), row = page.locator(`[data-fit-id="${first.id}"]`)
  await menuDelete(page)
  const dialog = page.locator('.library-delete-dialog')
  await expect(dialog.locator('.flow-body p')).toHaveText(`删除「${first.name}」？`)
  await expect(dialog.locator('b')).toHaveText('删除装配')
  await expect(dialog.locator('b b')).toHaveCount(0) // Opaque names are never HTML.
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible(); await expect(row).toBeFocused(); expect(await state(page)).toBe(before)
  await row.click({ button: 'right' }); await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(row).toBeFocused(); expect(await state(page)).toBe(before)
})

test('quiet Library delete: current saved row disappears without switching to a sample, resurrecting on route or implicit save', async ({ page }) => {
  await setup(page)
  const before = JSON.parse(await state(page))
  await menuDelete(page); await page.locator('#library-confirm-delete').click()
  await expect(page.locator('.library-delete-dialog')).not.toBeVisible()
  await expect(page.locator(`[data-fit-id="${first.id}"]`)).toHaveCount(0)
  await expect(page.locator('#library-search')).toBeFocused()
  const after = JSON.parse(await state(page))
  expect(after.snapshot).toEqual(before.snapshot); expect(after.past).toEqual(before.past)
  expect(after.deleted).toBe(true); expect(after.dirty).toBe(false)
  expect(after.calls).toEqual([first.id]); expect(after.saves).toEqual([]); expect(after.selectedId).toBeNull()
  await page.evaluate(() => { location.hash = '#fitting' })
  await expect(page).toHaveURL(/#library$/); await expect(page.locator('#editor-page')).toHaveCount(0)
  expect(JSON.parse(await state(page)).saves).toEqual([])
  await page.locator(`[data-fit-id="${otherId}"]`).click()
  await expect(page.locator('#editor-page h1')).toHaveText('Other synthetic')
})

test('quiet Library delete: unrelated saved row removal preserves the selected dirty fitting and independent plan draft', async ({ page }) => {
  await setup(page)
  await page.evaluate(async () => {
    const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
    // Existing #136 owns the plan navigation/close guards; retain its independent editor.
    loadoutDrafts.characters.plan = { id: 'synthetic-independent-plan', name: 'Independent plan', items: [] }
  })
  const before = JSON.parse(await state(page))
  await menuDelete(page, otherId); await page.locator('#library-confirm-delete').click()
  await expect(page.locator(`[data-fit-id="${otherId}"]`)).toHaveCount(0)
  const after = JSON.parse(await state(page))
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'selectedId', 'storage', 'saves']) expect(after[key]).toEqual(before[key])
  expect(after.calls).toEqual([otherId]); expect(after.deleted).toBe(false)
  expect(await page.evaluate(async () => {
    const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
    return { name: loadoutDrafts.characters.plan?.name, dirty: loadoutDrafts.characters.dirty }
  })).toEqual({ name: 'Independent plan', dirty: true })
})

test('quiet Library delete: failed write retains error/dialog/row/draft; cancel does not retry', async ({ page }) => {
  await setup(page)
  const before = JSON.parse(await state(page))
  await page.evaluate(() => { (window as unknown as Harness).failDelete = true })
  await menuDelete(page); await page.locator('#library-confirm-delete').click()
  const dialog = page.locator('.library-delete-dialog')
  await expect(dialog.getByRole('alert')).toContainText('LIBRARY_IO'); await expect(dialog).toBeVisible()
  await expect(page.locator('#library-confirm-delete')).toBeEnabled()
  const after = JSON.parse(await state(page))
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'selectedId', 'storage', 'saves', 'deleted']) expect(after[key]).toEqual(before[key])
  await page.keyboard.press('Escape'); await expect(page.locator(`[data-fit-id="${first.id}"]`)).toBeFocused()
  expect(JSON.parse(await state(page)).calls).toEqual([first.id])
})

test('quiet Library delete: a failed confirmation can retry successfully without saving the draft', async ({ page }) => {
  await setup(page)
  await page.evaluate(() => { (window as unknown as Harness).failDelete = true })
  await menuDelete(page); await page.locator('#library-confirm-delete').click()
  await expect(page.locator('.library-delete-dialog [role=alert]')).toContainText('LIBRARY_IO')
  await page.evaluate(() => { (window as unknown as Harness).failDelete = false })
  await page.locator('#library-confirm-delete').click()
  await expect(page.locator('.library-delete-dialog')).not.toBeVisible()
  await expect(page.locator(`[data-fit-id="${first.id}"]`)).toHaveCount(0)
  const after = JSON.parse(await state(page))
  expect(after.calls).toEqual([first.id, first.id]); expect(after.saves).toEqual([])
  expect(after.deleted).toBe(true)
})

test('quiet Library delete: busy duplicate submit is refused and late receipt cannot close a new route flow or tombstone replacement', async ({ page }) => {
  await setup(page)
  await page.evaluate(() => { (window as unknown as Harness).holdDelete = true })
  await menuDelete(page); await page.locator('#library-confirm-delete').click()
  const row = page.locator(`[data-fit-id="${first.id}"]`)
  await expect(row).toBeDisabled(); await expect(row).toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('#library-confirm-delete')).toBeDisabled()
  const pending = JSON.parse(await state(page))
  expect(pending.deleted).toBe(false); expect(pending.dirty).toBe(true)
  await page.locator('#library-confirm-delete').dispatchEvent('click')
  expect(JSON.parse(await state(page)).calls).toEqual([first.id])
  // Escape closes only the flow, not an already dispatched disk operation.
  await page.keyboard.press('Escape')
  await page.evaluate(async first => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const opening = workbench.openPersonal({ ...first, name: 'Replacement lifetime' })
    await workbench.resolveTransition('discard'); await opening
    location.hash = '#characters'
  }, first)
  const before = JSON.parse(await state(page))
  await page.evaluate(() => { (window as unknown as Harness).releaseDelete?.() })
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return workbench.deletingId
  })).toBeNull()
  // The saved row was genuinely deleted; the clean replacement editor remains
  // in memory, not projected as a nonexistent saved library record.
  await expect(row).toHaveCount(0)
  await expect(page).toHaveURL(/#characters$/)
  const after = JSON.parse(await state(page))
  for (const key of ['snapshot', 'past', 'future', 'revision', 'dirty', 'deleted', 'saves']) expect(after[key]).toEqual(before[key])
})

test('quiet Library delete: never-saved working row disappears locally without save or delete IPC', async ({ page }) => {
  await setup(page)
  const id = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const creating = workbench.newPersonal(587, 'Never saved deletion')
    await workbench.resolveTransition('discard'); await creating
    return workbench.fit.id
  })
  await expect(page.locator(`[data-fit-id="${id}"]`)).toContainText('草稿')
  await menuDelete(page, id); await page.locator('#library-confirm-delete').click()
  await expect(page.locator(`[data-fit-id="${id}"]`)).toHaveCount(0)
  const after = JSON.parse(await state(page))
  expect(after.calls).toEqual([]); expect(after.saves).toEqual([]); expect(after.deleted).toBe(true)
})

test('quiet Library delete: the existing editor action uses the same deleted lifecycle and returns to Library', async ({ page }) => {
  await setup(page)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluate(() => { location.hash = '#fitting' })
  await page.locator('#delete-personal-fit').click()
  const dialog = page.getByRole('dialog', { name: '删除个人装配', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '删除个人装配', exact: true }).click()
  await expect(page).toHaveURL(/#library$/)
  await expect(page.locator('#editor-page')).toHaveCount(0)
  await expect(page.locator(`[data-fit-id="${first.id}"]`)).toHaveCount(0)
  const after = JSON.parse(await state(page))
  expect(after.calls).toEqual([first.id]); expect(after.saves).toEqual([])
  expect(after.deleted).toBe(true); expect(errors).toEqual([])
})
