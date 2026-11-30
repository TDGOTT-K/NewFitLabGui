import { expect, test, type Page } from '@playwright/test'
import type { FitInput } from '../../src/lib/engine/types'
type PersonalFit = { id: string; name: string; notes: string; tags: string[]; characterName: string; characterId?: string;
  request: FitInput & { schemaVersion: 'fit-eval-v1' } }

const first: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic <b>{name}</b>',
  notes: 'Saved notes', tags: ['{opaque}', '<tag>'], characterName: 'Local pilot', characterId: 'gui-pilot',
  request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587,
    modules: [{ rack: 'high', index: 1, typeId: 2889, state: 'overload', chargeTypeId: 12608 }],
    drones: [{ typeId: 2456, index: 0, count: 3, active: 1 }], cargo: [{ typeId: 34, quantity: 2 }, { typeId: 34, quantity: 7 }],
    implants: [10208], boosters: [9950], skills: { defaultLevel: 5, levels: { 3300: 0, 3301: 3 } } } }
const other = { ...structuredClone(first), id: first.id.replace('abc', 'abd'), name: 'Other saved row', notes: 'Other notes' }
type Harness = { saves: PersonalFit[]; evaluations: number; clipboardCalls: number; hold: boolean; fail: boolean; release?: () => void }
const errors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic renderer clipboard regression, not live Host/native evidence')
  const messages: string[] = []; errors.set(page, messages)
  page.on('pageerror', error => messages.push(error.message))
})
test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]))
async function setup(page: Page) {
  await page.addInitScript(({ first, other }) => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    const state: Harness = { saves: [], evaluations: 0, clipboardCalls: 0, hold: false, fail: false }
    Object.defineProperty(navigator, 'clipboard', { value: {
      read: () => { state.clipboardCalls++; throw Error('Must not use OS clipboard') },
      readText: () => { state.clipboardCalls++; throw Error('Must not use OS clipboard') },
      write: () => { state.clipboardCalls++; throw Error('Must not use OS clipboard') },
      writeText: () => { state.clipboardCalls++; throw Error('Must not use OS clipboard') },
    } })
    let records = [first, other]
    Object.assign(window, { libraryClipboardTest: state, fitlabPersonalFits: {
      list: async () => ({ ok: true, library: { version: 1, fits: structuredClone(records), selectedId: null } }),
      save: async (fit: PersonalFit) => {
        state.saves.push(structuredClone(fit))
        if (state.hold) await new Promise<void>(resolve => { state.release = resolve })
        if (state.fail) return { ok: false, code: 'LIBRARY_IO' }
        // Match the real save contract: new records append and become selected.
        records = [...records.filter(row => row.id !== fit.id), structuredClone(fit)]
        return { ok: true, library: { version: 1, fits: structuredClone(records), selectedId: fit.id } }
      },
      select: async (id: string) => ({ ok: true, library: { version: 1, fits: structuredClone(records), selectedId: id } }),
      delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
    } })
  }, { first, other })
  await page.goto('/#library')
  await expect(page.locator(`[data-fit-id="${first.id}"]`)).toBeVisible()
  await page.evaluate(async first => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest
    workbench.engineClient = { evaluateFit: async () => { state.evaluations++; throw new Error('Synthetic unavailable engine') } }
    await workbench.openPersonal(first)
    workbench.edit({ ...workbench.fit, notes: 'Current unsaved snapshot' }, { key: 'workbenchTitle.notesChanged', params: {} })
  }, first)
  await expect.poll(() => page.evaluate(() => (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest.evaluations)).toBe(2)
}
async function copy(page: Page, id = first.id) {
  await page.locator(`[data-fit-id="${id}"]`).press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: '复制', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: '复制', exact: true }).click()
}
async function blankMenu(page: Page) {
  await page.locator('.library-paste-space').press('Shift+F10')
  return page.getByRole('menuitem', { name: '粘贴', exact: true })
}
async function draft(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      dirty: workbench.dirty, revision: workbench.revision, evaluations: state.evaluations, storage: { ...localStorage } })
  })
}

test('row Copy captures the visible dirty snapshot without library writes, history changes or OS clipboard', async ({ page }) => {
  await setup(page)
  const before = await draft(page)
  await copy(page)
  expect(await draft(page)).toBe(before)
  expect(await page.evaluate(() => (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest.saves)).toEqual([])
  await expect(page.locator('.library-notice')).toContainText(first.name)
  await expect(page.locator('.library-notice b')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest.clipboardCalls)).toBe(0)
})

test('blank-space keyboard menu is focusable and Paste is disabled without a local snapshot; cancellation is zero-write', async ({ page }) => {
  await setup(page)
  const before = await draft(page), blank = page.locator('.library-paste-space')
  await expect(blank).toHaveAttribute('tabindex', '0')
  await expect(await blankMenu(page)).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(blank).toBeFocused(); expect(await draft(page)).toBe(before)
  expect(await page.evaluate(() => (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest.saves)).toEqual([])
})

test('a retained local copy cannot Paste without persistence and the blank context menu remains cancellable', async ({ page }) => {
  await page.addInitScript(first => {
    const { id: _id, ...value } = first
    sessionStorage.setItem('newfitlab.gui.library-clipboard.v1', JSON.stringify({ version: 1, value }))
  }, first)
  await page.goto('/#library')
  const blank = page.locator('.library-paste-space')
  await blank.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: '粘贴', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape'); await expect(blank).toBeFocused()
})

test('opening a row or blank menu retires the hull menu without saving or losing keyboard navigation', async ({ page }) => {
  await page.addInitScript(() => {
    const path = ['舰船', '护卫舰', '标准护卫舰', '米玛塔尔']
    localStorage.setItem('fitlab.examples.library-expanded', JSON.stringify(path.map((_, i) => JSON.stringify(path.slice(0, i + 1)))))
  })
  await setup(page)
  const before = await draft(page), hull = page.locator('[data-library-filter="h:587"]')
  // Paste selects the captured hull in the existing tree without changing expansion preferences.
  await copy(page); await (await blankMenu(page)).click()
  await expect(hull).toBeVisible()
  const afterPaste = await draft(page)
  expect(afterPaste).toBe(before)
  await hull.press('Shift+F10')
  await expect(page.locator('#library-hull-menu')).toBeVisible()
  await page.locator(`[data-fit-id="${first.id}"]`).press('Shift+F10')
  await expect(page.locator('#library-hull-menu')).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '重命名', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '复制', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await hull.press('Shift+F10'); await blankMenu(page)
  await expect(page.locator('#library-hull-menu')).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(await saves(page)).toHaveLength(1); expect(await draft(page)).toBe(afterPaste)
})

const saves = (page: Page) => page.evaluate(() => (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest.saves)
async function changeHarness(page: Page, values: Partial<Harness>) {
  await page.evaluate(values => Object.assign((window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest, values), values)
}
async function release(page: Page) {
  await page.evaluate(() => (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest.release?.())
}

test('explicit Paste saves exactly one immutable current snapshot with a fresh identity, leaves draft/history alone and reveals its hull', async ({ page }) => {
  await setup(page); await copy(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.edit({ ...workbench.fit, notes: 'Edit after Copy' }, { key: 'workbenchTitle.notesChanged', params: {} })
  })
  await expect.poll(() => page.evaluate(() => (window as unknown as { libraryClipboardTest: Harness }).libraryClipboardTest.evaluations)).toBe(3)
  const before = await draft(page)
  await page.locator('#library-search').fill('no matches')
  await (await blankMenu(page)).click()
  await expect.poll(() => saves(page)).toHaveLength(1)
  const saved = (await saves(page))[0]!
  expect(saved.id).not.toBe(first.id); expect(saved.id).toMatch(/^personal-[\da-f-]{36}$/)
  expect(saved).toEqual({ ...first, id: saved.id, name: first.name + ' · 副本', notes: 'Current unsaved snapshot' })
  await expect(page.locator(`[data-fit-id="${saved.id}"]`)).toBeVisible()
  // The dirty current row is projected first; the pasted saved row leads storage rows.
  await expect(page.locator('.library-row').nth(1)).toHaveAttribute('data-fit-id', saved.id)
  await expect(page.locator('#library-search')).toHaveValue('')
  await expect(page.locator('[data-library-filter="h:587"]')).toHaveAttribute('aria-pressed', 'true')
  expect(await draft(page)).toBe(before)
  // Paste neither saves the dirty sender nor consumes its undo/explicit Save.
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.undo()
  })
  expect((await saves(page)).length).toBe(1)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.savePersonal()
  })
  expect((await saves(page))[1]).toEqual({ ...first, notes: 'Current unsaved snapshot' })
})

test('another row copies its own complete saved record and repeated Paste allocates unique names without switching the editor', async ({ page }) => {
  await setup(page); const before = await draft(page)
  await copy(page, other.id)
  await (await blankMenu(page)).click()
  await expect.poll(() => saves(page)).toHaveLength(1)
  await expect(page.locator('.library-notice')).toContainText('已粘贴')
  await (await blankMenu(page)).click()
  await expect.poll(() => saves(page)).toHaveLength(2)
  const [one, two] = await saves(page)
  expect(one).toEqual({ ...other, id: one!.id, name: other.name + ' · 副本' })
  expect(two).toEqual({ ...other, id: two!.id, name: other.name + ' · 副本 2' })
  expect(one!.id).not.toBe(two!.id); expect(await draft(page)).toBe(before)
})

test('failed Paste retains clipboard/draft and busy Paste cannot submit duplicates; cancellation has no extra write', async ({ page }) => {
  await setup(page); await copy(page); const before = await draft(page)
  await changeHarness(page, { hold: true, fail: true })
  await (await blankMenu(page)).click()
  await expect.poll(() => saves(page)).toHaveLength(1)
  await expect(await blankMenu(page)).toBeDisabled()
  await page.keyboard.press('Escape'); await release(page)
  // Opening a newer menu invalidates only view feedback, not the write/error.
  await expect(page.locator('#library-page > [role=alert]')).toContainText('LIBRARY_IO')
  expect(await draft(page)).toBe(before)
  await changeHarness(page, { hold: false, fail: false })
  await (await blankMenu(page)).click()
  await expect.poll(() => saves(page)).toHaveLength(2)
  await expect(page.locator('.library-notice')).toContainText('已粘贴')
  expect(await draft(page)).toBe(before)
})

test('an uninterrupted failed Paste shows actionable feedback without saving or changing the working snapshot', async ({ page }) => {
  await setup(page); await copy(page); const before = await draft(page)
  await changeHarness(page, { fail: true }); await (await blankMenu(page)).click()
  await expect(page.locator('.library-notice')).toContainText('LIBRARY_IO')
  expect(await saves(page)).toHaveLength(1); expect(await draft(page)).toBe(before)
  await expect(page.locator(`[data-fit-id="${(await saves(page))[0]!.id}"]`)).toHaveCount(0)
  await expect(await blankMenu(page)).toBeEnabled()
})

test('a late Paste receipt updates records but cannot replace a newer menu/filter/focus or the current draft', async ({ page }) => {
  await setup(page); await copy(page); const before = await draft(page)
  await changeHarness(page, { hold: true }); await (await blankMenu(page)).click()
  await expect.poll(() => saves(page)).toHaveLength(1)
  await page.locator('#library-search').fill('Other')
  await page.locator(`[data-fit-id="${other.id}"]`).press('Shift+F10')
  await page.keyboard.press('ArrowDown')
  const rename = page.getByRole('menuitem', { name: '重命名', exact: true })
  await expect(rename).toBeFocused(); await release(page)
  const saved = (await saves(page))[0]!
  await expect.poll(() => page.evaluate(async id => {
    const path = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ path)
    return personalLibrary.fits.some((fit: PersonalFit) => fit.id === id)
  }, saved.id)).toBe(true)
  await expect(rename).toBeFocused(); await expect(page.locator('#library-search')).toHaveValue('Other')
  expect(await draft(page)).toBe(before)
})

test('a routed-away Paste receipt never navigates or steals focus and reopening retains the app-local copy', async ({ page }) => {
  await setup(page); await copy(page); const before = await draft(page)
  await changeHarness(page, { hold: true }); await (await blankMenu(page)).click()
  await expect.poll(() => saves(page)).toHaveLength(1)
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(page.locator('#library-page')).toBeHidden()
  await release(page)
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ path)
    return personalLibrary.fits.length
  })).toBe(3)
  expect(new URL(page.url()).hash).toBe('#characters'); expect(await draft(page)).toBe(before)
  await page.evaluate(() => { location.hash = '#library' })
  await expect(await blankMenu(page)).toBeEnabled(); await page.keyboard.press('Escape')
  await page.reload()
  await expect(await blankMenu(page)).toBeEnabled()
  await (await blankMenu(page)).click()
  await expect.poll(() => saves(page)).toHaveLength(1)
  expect((await saves(page))[0]!.notes).toBe('Current unsaved snapshot')
})

test('menu arrows select Copy, Tab/outside dismissal and Escape never write a copy', async ({ page }) => {
  await setup(page); const before = await draft(page)
  const row = page.locator(`[data-fit-id="${first.id}"]`)
  await row.press('Shift+F10'); await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '重命名', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '复制', exact: true })).toBeFocused()
  await page.keyboard.press('End'); await expect(page.getByRole('menuitem', { name: '删除', exact: true })).toBeFocused()
  await page.keyboard.press('Home'); await expect(page.getByRole('menuitem', { name: '编辑备注', exact: true })).toBeFocused()
  await page.keyboard.press('Escape'); await expect(row).toBeFocused()
  await row.press('Shift+F10'); await page.keyboard.press('Tab'); await expect(page.getByRole('menu')).toHaveCount(0)
  await row.click({ button: 'right' }); await page.locator('#library-search').click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(await saves(page)).toEqual([]); expect(await draft(page)).toBe(before)
})
