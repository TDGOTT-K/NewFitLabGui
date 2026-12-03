import { expect, test, type Page } from '@playwright/test'
import { pickCreationHull, createPersonalFit } from '../helpers/create-personal-fit'
import fixture from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }

type Proof = { writes: number; selections: number; deletions: number; evaluations: number; errors: string[]; fail: boolean; hold: boolean; release?: () => void }

// Synthetic DOM behavior only; no native/live Host or user library acceptance.
test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New GUI behavior only')
  await page.route('https://**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    const path = ['舰船', '护卫舰', '标准护卫舰', '米玛塔尔']
    localStorage.setItem('fitlab.examples.library-expanded', JSON.stringify(path.map((_, i) => JSON.stringify(path.slice(0, i + 1)))))
    const state: Proof = { writes: 0, selections: 0, deletions: 0, evaluations: 0, errors: [], fail: false, hold: false }
    let records: unknown[] = []
    Object.assign(window, { pickerProof: state })
    addEventListener('error', event => state.errors.push(event.message))
    Object.assign(window, { fitlabPersonalFits: {
      list: async () => ({ ok: true, library: { version: 1, fits: records, selectedId: null } }),
      save: async (fit: unknown) => {
        state.writes++
        if (state.hold) await new Promise<void>(resolve => { state.release = resolve })
        if (state.fail) return { ok: false, code: 'LIBRARY_IO' }
        records = [structuredClone(fit)]
        return { ok: true, library: { version: 1, fits: records, selectedId: null } }
      },
      select: async () => { state.selections++; return { ok: false, code: 'LIBRARY_NOT_FOUND' } },
      delete: async () => { state.deletions++; return { ok: false, code: 'LIBRARY_NOT_FOUND' } },
    } })
  })
  await page.goto('/#library')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const evaluate = workbench.engineClient.evaluateFit.bind(workbench.engineClient)
    workbench.engineClient.evaluateFit = (...args: unknown[]) => {
      (window as unknown as { pickerProof: Proof }).pickerProof.evaluations++
      return evaluate(...args)
    }
  })
})
test.afterEach(async ({ page }) => {
  expect(await page.evaluate(() => (window as unknown as { pickerProof: { errors: string[] } }).pickerProof.errors)).toEqual([])
})
const picker = (page: Page) => page.locator('#hull-picker-dialog')
const group = (page: Page) => page.locator('#library-nav [data-library-filter=\'g:["舰船","护卫舰","标准护卫舰","米玛塔尔"]\']')
const blank = (page: Page) => page.locator('.library-paste-space')
const blankNew = (page: Page) => page.getByRole('menuitem', { name: '新建装配', exact: true })
async function libraryCalls(page: Page) {
  return page.evaluate(() => {
    const { writes, selections, deletions, evaluations } = (window as unknown as { pickerProof: Proof }).pickerProof
    return { writes, selections, deletions, evaluations }
  })
}
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future, storage: { ...localStorage } })
  })
}

test('blank New works without clipboard data and creates an independent unsaved draft only on submit', async ({ page }) => {
  await page.locator('#library-nav [data-library-filter="h:587"]').click()
  const originalId = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return workbench.fit.id
  })
  const before = await snapshot(page), calls = await libraryCalls(page)
  await blank(page).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: '粘贴', exact: true })).toBeDisabled()
  await expect(blankNew(page)).toBeFocused()
  await blankNew(page).click()
  await expect(page.locator('.library-row-menu')).toHaveCount(0)
  await expect(picker(page)).not.toBeVisible()
  const name = page.locator('#create-fit-name')
  await expect(name).toBeFocused()
  await name.fill('Cancelled blank-space name')
  await page.keyboard.press('Escape')
  await expect(blank(page)).toBeFocused()
  expect(await snapshot(page)).toBe(before)

  await blank(page).press('ContextMenu')
  await expect(blankNew(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await name.fill('New from Library blank space')
  await page.locator('#create-fit-tags .add-fit-tag').click()
  await page.locator('#create-fit-tags input').fill('Independent')
  expect(await snapshot(page)).toBe(before)
  expect(await libraryCalls(page)).toEqual(calls)
  await page.locator('#create-fit-form button[type="submit"]').click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText('New from Library blank space')
  const created = await page.evaluate(async () => {
    const benchPath = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ benchPath)
    const libraryPath = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
    return { id: workbench.fit.id, hull: workbench.fit.shipId, tags: [...workbench.fit.tags], dirty: workbench.dirty,
      stored: personalLibrary.fits.some((fit: { id: string }) => fit.id === workbench.fit.id), selectedId: personalLibrary.selectedId }
  })
  expect(created.id).toMatch(/^personal-/)
  expect(created.id).not.toBe(originalId)
  expect(created).toMatchObject({ hull: 587, tags: ['Independent'], dirty: true, stored: false, selectedId: null })
  const { evaluations: _before, ...beforeWrites } = calls
  const { evaluations: _after, ...afterWrites } = await libraryCalls(page)
  expect(afterWrites).toEqual(beforeWrites)
})

test('blank New from a singleton group still requires Next and preserves dirty draft on Cancel', async ({ page }) => {
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(587, 'Keep current dirty fit')
  })
  await page.locator('#library-nav [data-library-filter=\'g:["舰船","轻型护卫舰"]\']').click()
  const single = page.locator('#library-nav [data-library-filter=\'g:["舰船","轻型护卫舰","米玛塔尔"]\']')
  await single.click()
  await page.locator('#library-search').fill('Retained query')
  const before = await snapshot(page), calls = await libraryCalls(page)
  await blank(page).press('Shift+F10')
  await expect(blankNew(page)).toBeFocused()
  await page.keyboard.press('Enter')
  const next = picker(page).locator('#new-fit-hull-next')
  await expect(next).toBeDisabled()
  await expect(picker(page).locator('button.active')).toHaveText('米玛塔尔')
  await picker(page).locator('[data-ship-id="588"]').click()
  await expect(next).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(blank(page)).toBeFocused()

  await blank(page).press('Shift+F10')
  await blankNew(page).click()
  await expect(next).toBeDisabled()
  await picker(page).locator('[data-ship-id="588"]').click()
  await next.click()
  const name = page.locator('#create-fit-name')
  await expect(name).toBeFocused()
  await name.fill('Do not replace the dirty fit')
  expect(await snapshot(page)).toBe(before)
  await page.locator('#create-fit-form button[type="submit"]').click()
  const guard = page.locator('#draft-transition-dialog')
  await expect(guard).toBeVisible()
  await guard.locator('[data-draft-choice="cancel"]').click()
  await expect(name).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(blank(page)).toBeFocused()
  await expect(single).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#library-search')).toHaveValue('Retained query')
  expect(await snapshot(page)).toBe(before)
  expect(await libraryCalls(page)).toEqual(calls)
})

test('group picker requires explicit hull then Next and naming; Escape never creates a draft', async ({ page }) => {
  await group(page).click()
  const before = await snapshot(page)
  await page.locator('#new-personal-fit').click()
  await expect(picker(page)).toBeVisible()
  await expect(picker(page).locator('input')).toHaveCount(0)
  await expect(picker(page).locator('button.active')).toHaveText('米玛塔尔')
  const next = picker(page).locator('#new-fit-hull-next')
  await expect(next).toBeDisabled()
  await picker(page).locator('[data-ship-id="587"]').click()
  await expect(next).toBeEnabled()
  await expect(picker(page).locator('#new-fit-hull-name')).toHaveText('裂谷级')
  expect(await snapshot(page)).toBe(before)
  await next.click()
  await expect(picker(page)).not.toBeVisible()
  const name = page.locator('#create-fit-name')
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('裂谷级 · 新装配')
  await name.fill('Cancelled picker name')
  await page.keyboard.press('Escape')
  await expect(page.locator('#new-personal-fit')).toBeFocused()
  expect(await snapshot(page)).toBe(before)
  expect(await page.evaluate(() => (window as unknown as { pickerProof: { writes: number } }).pickerProof.writes)).toBe(0)
  expect(await page.evaluate(() => (window as unknown as { pickerProof: Proof }).pickerProof.evaluations)).toBe(0)
})

test('singleton groups do not imply a hull; local expansion, Escape, route and reopen preserve Library scope', async ({ page }) => {
  await page.locator('#library-search').fill('Rifter')
  await page.locator('#library-nav [data-library-filter=\'g:["舰船","轻型护卫舰"]\']').click()
  const single = page.locator('#library-nav [data-library-filter=\'g:["舰船","轻型护卫舰","米玛塔尔"]\']')
  await single.click()
  const before = await snapshot(page)
  const trigger = page.locator('#new-personal-fit')
  await trigger.click()
  await expect(picker(page).locator('#new-fit-hull-next')).toBeDisabled()
  await expect(picker(page).locator('[data-ship-id="588"]')).toBeVisible()
  await expect(picker(page).locator('small, input, .library-tag-filter')).toHaveCount(0)
  await picker(page).locator('[data-ship-id="588"]').click()
  await expect(picker(page).locator('#new-fit-hull-next')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(await snapshot(page)).toBe(before)
  await trigger.click()
  await expect(picker(page).locator('#new-fit-hull-next')).toBeDisabled()
  await picker(page).locator('[data-ship-id="588"]').click()
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(picker(page)).not.toBeVisible()
  await page.evaluate(() => { location.hash = '#library' })
  await expect(page.locator('#library-search')).toHaveValue('Rifter')
  await trigger.click()
  await expect(picker(page).locator('#new-fit-hull-next')).toBeDisabled()
  await picker(page).getByRole('button', { name: '取消', exact: true }).click()
  expect(await snapshot(page)).toBe(before)
})

test('explicit Library hull bypasses picker; only naming submit creates and explicit Save writes', async ({ page }) => {
  await page.locator('#library-nav [data-library-filter="h:587"]').click()
  const before = await snapshot(page)
  await page.locator('#new-personal-fit').click()
  await expect(picker(page)).not.toBeVisible()
  const name = page.locator('#create-fit-name')
  await expect(name).toBeFocused()
  expect(await snapshot(page)).toBe(before)
  await name.fill('Synthetic explicit create')
  await page.locator('#create-fit-form button[type="submit"]').click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText('Synthetic explicit create')
  expect(await page.evaluate(() => (window as unknown as { pickerProof: Proof }).pickerProof.writes)).toBe(0)
  await page.locator('#save-fit').click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { pickerProof: Proof }).pickerProof.writes)).toBe(1)
})

test('picker handoff retains dirty Cancel and aborts creation intent on route departure during Save', async ({ page }) => {
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(588, 'Independent dirty')
  })
  const before = await snapshot(page)
  await page.locator('#new-personal-fit').click()
  await pickCreationHull(page)
  await page.locator('#new-fit-hull-next').click()
  await page.locator('#create-fit-name').fill('Must not replace late')
  await page.locator('#create-fit-form button[type="submit"]').click()
  const guard = page.locator('#draft-transition-dialog')
  await expect(guard).toBeVisible()
  await guard.locator('[data-draft-choice="cancel"]').click()
  await expect(page.locator('#create-fit-dialog')).toBeVisible()
  expect(await snapshot(page)).toBe(before)
  await page.evaluate(() => { (window as unknown as { pickerProof: Proof }).pickerProof.hold = true })
  await page.locator('#create-fit-form button[type="submit"]').click()
  await guard.locator('[data-draft-choice="save"]').click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { pickerProof: Proof }).pickerProof.writes)).toBe(1)
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(page.locator('#create-fit-dialog')).not.toBeVisible()
  await page.evaluate(() => (window as unknown as { pickerProof: Proof }).pickerProof.release?.())
  await expect(page).toHaveURL(/#characters$/)
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return { name: workbench.fit.name, ship: workbench.fit.shipId, saving: workbench.saving, transition: workbench.transition }
  })).toEqual({ name: 'Independent dirty', ship: 588, saving: false, transition: null })
})

test('grouped create helper exercises both steps and leaves a new draft unsaved', async ({ page }) => {
  await createPersonalFit(page)
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 新装配')
  expect(await page.evaluate(() => (window as unknown as { pickerProof: Proof }).pickerProof.writes)).toBe(0)
})

test('picker naming submit starts a fresh lifetime after tombstone deletion and captures form tags', async ({ page }) => {
  const deletedId = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(587, 'Synthetic deleted draft')
    const id = workbench.fit.id
    await workbench.deletePersonal(id)
    return id
  })
  await expect(page.locator('#editor-page')).toHaveCount(0)
  const before = await snapshot(page)
  await page.locator('#new-personal-fit').click()
  await pickCreationHull(page, 588)
  await page.locator('#new-fit-hull-next').click()
  const name = page.locator('#create-fit-name')
  await expect(name).toBeFocused()
  await name.fill('Fresh grouped draft')
  await page.locator('#create-fit-tags .add-fit-tag').click()
  await page.locator('#create-fit-tags input').fill('  Captured picker tag  ')
  expect(await snapshot(page)).toBe(before)
  await page.locator('#create-fit-form button[type="submit"]').click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText('Fresh grouped draft')
  const created = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return { id: workbench.fit.id, hull: workbench.fit.shipId, tags: [...workbench.fit.tags], deleted: workbench.editorDeleted,
      dirty: workbench.dirty, writes: (window as unknown as { pickerProof: Proof }).pickerProof.writes }
  })
  expect(created.id).not.toBe(deletedId)
  expect(created).toMatchObject({ hull: 588, tags: ['Captured picker tag'], deleted: false, dirty: true, writes: 0 })
})

test('Next retains the pending selected-hull lookup without overwriting naming edits', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('fitlab.examples.library-expanded', JSON.stringify([JSON.stringify(['舰船'])]))
    const state = { requested: false, release: () => {} }
    const item = { type: { typeId: 588, name: 'Synthetic picker hull', groupId: 25, categoryId: 6, published: true },
      groupName: 'Frigate', rack: null, attributes: {}, requiredSkills: [] }
    Object.assign(window, { pendingPickerName: state, fitlabEngine: {
      engineInfo: async () => ({ ok: true, result: { schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic-picker', dataBuild: 1,
        dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 6, groups: [{ groupId: 25, name: 'Frigate', published: true }] }] } }),
      catalogType: async ({ typeId }: { typeId: number }) => {
        if (typeId !== 588) return { ok: false, error: { code: -32602, message: 'Synthetic unavailable boundary' } }
        state.requested = true
        await new Promise<void>(resolve => { state.release = resolve })
        return { ok: true, result: item }
      },
      searchCatalog: async () => ({ ok: true, result: { total: 0, offset: 0, types: [] } }),
      evaluateFit: async () => ({ ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'Synthetic names only' } }),
    } })
  })
  await page.reload()
  const before = await snapshot(page)
  await page.locator('#new-personal-fit').click()
  await pickCreationHull(page, 588)
  await expect.poll(() => page.evaluate(() => (window as unknown as { pendingPickerName: { requested: boolean } }).pendingPickerName.requested)).toBe(true)
  await expect(picker(page).locator('#new-fit-hull-name')).toHaveText('读取目录…')
  await page.locator('#new-fit-hull-next').click()
  const name = page.locator('#create-fit-name')
  await expect(name).toBeFocused()
  await name.fill('Opaque edited name')
  await page.evaluate(() => (window as unknown as { pendingPickerName: { release: () => void } }).pendingPickerName.release())
  await expect(page.locator('#create-fit-title')).toContainText('Synthetic picker hull')
  await expect(name).toHaveValue('Opaque edited name')
  expect(await snapshot(page)).toBe(before)
  expect(await page.evaluate(() => (window as unknown as { pickerProof: Proof }).pickerProof.writes)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('#new-personal-fit')).toBeFocused()
})

test('late official catalog names cannot reopen a cancelled picker or synthesize unavailable hull metadata', async ({ page }) => {
  await page.addInitScript(items => {
    const pending: (() => void)[] = []
    let held = true
    Object.assign(window, { releasePickerNames: () => { held = false; pending.splice(0).forEach(resolve => resolve()) }, fitlabEngine: {
      engineInfo: async () => ({ ok: true, result: { schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic-picker', dataBuild: 1,
        dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 6, groups: [{ groupId: 25, name: 'Frigate', published: true }] }] } }),
      catalogType: async ({ typeId }: { typeId: number }) => {
        if (typeId === 587 && held) await new Promise<void>(resolve => pending.push(resolve))
        const item = items.find(item => item.type.typeId === typeId)
        return item ? { ok: true, result: item } : { ok: false, error: { code: -32602, message: 'Synthetic unavailable boundary' } }
      },
      searchCatalog: async () => ({ ok: true, result: { total: 0, offset: 0, types: [] } }),
      evaluateFit: async () => ({ ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'Synthetic names only' } }),
    } })
  }, fixture.items)
  await page.reload()
  const before = await snapshot(page)
  await page.locator('#new-personal-fit').click()
  await pickCreationHull(page)
  await expect(picker(page).locator('#new-fit-hull-name')).toHaveText('读取目录…')
  await page.keyboard.press('Escape')
  await page.evaluate(() => (window as unknown as { releasePickerNames: () => void }).releasePickerNames())
  await expect(picker(page)).not.toBeVisible()
  await expect(page.locator('#new-personal-fit')).toBeFocused()
  expect(await snapshot(page)).toBe(before)
  await page.locator('#new-personal-fit').click()
  await pickCreationHull(page, 588)
  await expect(picker(page).locator('#new-fit-hull-name')).toHaveText('物品 588 · 名称不可用')
  await page.keyboard.press('Escape')
  expect(await snapshot(page)).toBe(before)
})
