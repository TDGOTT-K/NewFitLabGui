import { expect, test, type Page } from '@playwright/test'
import fixture from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }

type Harness = { writes: number; evaluations: number; calls: number; hold: boolean; fail: boolean; release?: () => void }
const errors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New GUI synthetic behavior only')
  const messages: string[] = []; errors.set(page, messages)
  page.on('pageerror', error => messages.push(error.message))
})
test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]))

// Synthetic UI evidence only: no user library, native window or live-Host claim.
async function library(page: Page, personal = false, official = false) {
  await page.addInitScript(() => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    const path = ['舰船', '护卫舰', '标准护卫舰', '米玛塔尔']
    localStorage.setItem('fitlab.examples.library-expanded', JSON.stringify(path.map((_, i) => JSON.stringify(path.slice(0, i + 1)))))
  })
  await page.addInitScript(({ personal, official, items }) => {
    const state: Harness = { writes: 0, evaluations: 0, calls: 0, hold: false, fail: false }
    Object.assign(window, { hullContextTest: state })
    let records: unknown[] = []
    if (personal) Object.assign(window, { fitlabPersonalFits: {
      list: async () => ({ ok: true, library: { version: 1, fits: records, selectedId: null } }),
      save: async (fit: unknown) => {
        state.writes++
        if (state.hold) await new Promise<void>(resolve => { state.release = resolve })
        if (state.fail) return { ok: false, code: 'LIBRARY_IO' }
        records = [structuredClone(fit)]
        return { ok: true, library: { version: 1, fits: records, selectedId: null } }
      },
      select: async () => ({ ok: true, library: { version: 1, fits: records, selectedId: null } }),
      delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
    } })
    if (official) Object.assign(window, { fitlabEngine: {
      engineInfo: async () => ({ ok: true, result: { schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic-hull-context', dataBuild: 1,
        dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 6, groups: [{ groupId: 25, name: 'Frigate', published: true }] }] } }),
      catalogType: async ({ typeId }: { typeId: number }) => {
        state.calls++
        const result = items.find(item => item.type.typeId === typeId)
        return result ? { ok: true, result } : { ok: false, error: { code: -32602, message: 'Synthetic fixture boundary' } }
      },
      searchCatalog: async () => ({ ok: true, result: { total: 0, offset: 0, types: [] } }),
      catalogCharges: async () => ({ ok: true, result: { total: 0, offset: 0, types: [] } }),
      evaluateFit: async () => { state.evaluations++; return { ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'Synthetic catalog only' } } },
    } })
  }, { personal, official, items: fixture.items })
  await page.goto('/#library')
}
const hull = (page: Page) => page.locator('[data-library-filter="h:587"]')
const menu = (page: Page) => page.locator('#library-hull-menu')
const form = (page: Page) => page.locator('#create-fit-dialog')
const harness = (page: Page) => page.evaluate(() => (window as unknown as { hullContextTest: Harness }).hullContextTest)
async function createForm(page: Page) {
  await hull(page).press('Shift+F10')
  await menu(page).getByRole('menuitem', { name: '新建装配', exact: true }).click()
  await expect(form(page)).toBeVisible()
}
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future, storage: { ...localStorage } })
  })
}

async function openEft(page: Page) {
  await createForm(page)
  await form(page).getByRole('button', { name: '从文本导入装配' }).click()
  await expect(form(page)).not.toBeVisible()
  const dialog = page.getByRole('dialog', { name: '导入游戏装配文本' })
  await expect(dialog.locator('textarea')).toBeFocused()
  return dialog
}

test('EFT creation owns file reads, pilot snapshots and a retryable independent write', async ({ page }) => {
  await library(page, true)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const ship = { typeId: 587, englishName: 'Rifter' }
    workbench.catalogClient = {
      search: async () => ({ source: 'engine', items: [ship] }),
      layout: async () => ({ status: 'available', value: { source: 'engine', racks: {} } }),
      loadout: async () => ({ status: 'unavailable' }),
    }
    workbench.engineClient = { evaluateFit: async () => { throw new Error('Synthetic unavailable') } }
    await workbench.newPersonal(587, 'Dirty owner')
    ;(window as unknown as { hullContextTest: Harness }).hullContextTest.fail = true
  })
  const before = await snapshot(page)
  const dialog = await openEft(page), input = dialog.locator('textarea'), file = dialog.locator('input[type=file]')
  const parse = dialog.locator('[data-parse]'), save = dialog.locator('[data-save]')
  await expect(input).toHaveAttribute('maxlength', '100000')
  await expect(dialog.locator('select')).toHaveValue('all5')
  await input.fill('[Rifter, Test]\n<img src=x>')
  await parse.click()
  await expect(dialog.locator('li')).toContainText('第 2 行')
  await expect(dialog.locator('pre')).toHaveText('<img src=x>')
  await expect(dialog.locator('img')).toHaveCount(0)
  await expect(save).toBeDisabled()
  await file.setInputFiles({ name: 'fit.eft', mimeType: 'text/plain', buffer: Buffer.from('[Rifter, From EFT]'.padEnd(400000)) })
  await expect.poll(() => input.evaluate(el => (el as HTMLTextAreaElement).value.length)).toBe(400000)
  await parse.click()
  await expect(save).toBeEnabled()
  await expect(dialog.getByRole('status')).toContainText('计算不可用')
  await expect(dialog.locator('details')).toContainText('Synthetic unavailable')
  await file.setInputFiles({ name: 'large.fit', mimeType: 'text/plain', buffer: Buffer.alloc(400001) })
  await expect(dialog.getByRole('status')).toContainText('文件过大')
  await expect(save).toBeDisabled()
  await parse.click()
  await expect(save).toBeEnabled()
  await dialog.locator('select').selectOption('none')
  await expect(save).toBeDisabled()
  await parse.click()
  expect((await harness(page)).writes).toBe(0)
  await save.click()
  await expect(save).toBeEnabled()
  await expect(dialog.locator('h3')).toHaveText('From EFT')
  await page.evaluate(() => { (window as unknown as { hullContextTest: Harness }).hullContextTest.fail = false })
  await save.click()
  await expect(dialog).not.toBeVisible()
  await expect(page.locator('.library-row').first()).toContainText('From EFT')
  expect((await harness(page)).writes).toBe(2)
  expect(await snapshot(page)).toBe(before)
  expect(await page.evaluate(async () => {
    const path = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ path)
    return { selected: personalLibrary.selectedId, ...personalLibrary.fits[0].request.skills }
  })).toEqual({ selected: null, defaultLevel: 0, levels: {} })
})

test('late EFT file, calculation and acknowledged save cannot replace a later intent', async ({ page }) => {
  await library(page, true)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = (window as unknown as { hullContextTest: Harness }).hullContextTest
    workbench.catalogClient = {
      search: async () => ({ source: 'engine', items: [{ typeId: 587, englishName: 'Rifter' }] }),
      layout: async () => ({ status: 'available', value: { source: 'engine', racks: {} } }),
    }
    workbench.engineClient = { evaluateFit: async () => {
      if (state.hold) await new Promise<void>(resolve => { state.release = resolve })
      throw new Error('Synthetic offline')
    } }
    File.prototype.text = () => new Promise(resolve => { state.release = () => resolve('[Rifter, Delayed]') })
  })
  const dialog = await openEft(page), input = dialog.locator('textarea')
  const release = () => page.evaluate(() => {
    const state = (window as unknown as { hullContextTest: Harness }).hullContextTest
    state.release!(); delete state.release
    state.hold = true
  })
  await dialog.locator('input').setInputFiles({ name: 'a.fit', mimeType: 'text/plain', buffer: Buffer.from('abc') })
  await input.fill('[Rifter, Current]')
  await release()
  await expect(input).toHaveValue('[Rifter, Current]')
  await dialog.locator('[data-parse]').click()
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { hullContextTest: Harness }).hullContextTest.release)).toBe(true)
  await input.fill('[Rifter, To save]')
  await release()
  await expect(dialog.locator('[data-save]')).toBeDisabled()
  await page.evaluate(() => { (window as unknown as { hullContextTest: Harness }).hullContextTest.hold = false })
  await dialog.locator('[data-parse]').click()
  await expect(dialog.locator('h3')).toHaveText('To save')
  await page.evaluate(() => { (window as unknown as { hullContextTest: Harness }).hullContextTest.hold = true })
  await dialog.locator('[data-save]').click()
  await page.keyboard.press('Escape')
  await expect(hull(page)).toBeFocused()
  await openEft(page)
  await input.fill('[Rifter, New owner]')
  await release()
  await expect(page.locator('.library-row').filter({ hasText: 'To save' })).toHaveCount(1)
  await expect(input).toHaveValue('[Rifter, New owner]')
  await expect(dialog.locator('[data-save]')).toBeDisabled()
  expect((await harness(page)).writes).toBe(1)
})

test('keyboard EFT export, manual copy and actual text download leave the fitting untouched', async ({ page }) => {
  await library(page)
  await page.locator('.library-row').first().click()
  const trigger = page.locator('#export-fit')
  await trigger.press('Enter')
  await expect(page.locator('#fit-export-menu [data-text]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  const before = await snapshot(page)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied') } } })
  })
  await trigger.click()
  await page.locator('#fit-export-menu [data-text]').click()
  await expect(page.locator('#fit-export-menu')).not.toBeVisible()
  const dialog = page.getByRole('dialog', { name: '导出装配文本' }), output = dialog.locator('textarea')
  await expect(output).toHaveValue(/^\[Rifter, /)
  await dialog.locator('[data-copy]').click()
  await expect(dialog.getByRole('status')).toContainText('Ctrl+C')
  expect(await output.evaluate(el => {
    const box = el as HTMLTextAreaElement
    return box.selectionStart === 0 && box.selectionEnd === box.value.length
  })).toBe(true)
  const pending = page.waitForEvent('download')
  await dialog.locator('[data-download]').click()
  expect((await pending).suggestedFilename()).toMatch(/\.txt$/)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(await snapshot(page)).toBe(before)
})

test('explicit hull context offers old two actions without selecting or committing', async ({ page }) => {
  await library(page)
  const before = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future, storage: { ...localStorage } })
  })
  await hull(page).click({ button: 'right' })
  await expect(menu(page)).toBeVisible()
  await expect(menu(page).getByRole('menuitem')).toHaveText(['新建装配', '舰船详情'])
  await expect(menu(page).getByRole('menuitem').first()).toBeFocused()
  await expect(hull(page)).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  await expect(hull(page)).toBeFocused()
  expect(await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future, storage: { ...localStorage } })
  })).toBe(before)
})

test('hull and personal-row keyboard menus replace each other without changing the working draft', async ({ page }) => {
  await library(page, true)
  const id = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(587, 'Synthetic menu draft')
    return workbench.fit.id
  })
  const row = page.locator(`[data-fit-id="${id}"]`), before = await snapshot(page)
  await row.press('Shift+F10')
  await expect(page.locator('.library-row-menu')).toBeVisible()
  await hull(page).press('ContextMenu')
  await expect(menu(page)).toBeVisible()
  await expect(page.locator('.library-row-menu')).not.toBeVisible()
  await row.press('ContextMenu')
  await expect(menu(page)).not.toBeVisible()
  await expect(page.locator('.library-row-menu')).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '编辑备注', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
  expect(await snapshot(page)).toBe(before)
  expect((await harness(page)).writes).toBe(0)
})

test('hull form edits do not evaluate or save, and creation preserves independent plan drafts', async ({ page }) => {
  await library(page, true, true)
  await expect(hull(page)).toContainText('裂谷级')
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return workbench.computation.evaluation?.status
  })).toBe('unavailable')
  const plans = await page.evaluate(async () => {
    const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
    loadoutDrafts.fitting.plan = { id: 'synthetic-fitting-plan', name: 'Independent fitting plan', items: [] }
    loadoutDrafts.characters.plan = { id: 'synthetic-character-plan', name: 'Independent character plan', items: [] }
    return [loadoutDrafts.fitting, loadoutDrafts.characters].map(draft => ({ plan: draft.plan, baseline: draft.baseline,
      baseRevision: draft.baseRevision, dirty: draft.dirty, busy: draft.busy, blocksUnload: draft.blocksUnload }))
  })
  const before = await snapshot(page), calls = await harness(page)
  await createForm(page)
  await form(page).locator('#create-fit-name').fill('Synthetic independent creation')
  await form(page).getByRole('button', { name: '添加标签', exact: true }).click()
  await form(page).locator('.fit-tag-input').fill('Local only')
  await form(page).locator('.fit-tag-input').press('Enter')
  expect(await snapshot(page)).toBe(before)
  expect((await harness(page)).evaluations).toBe(calls.evaluations)
  expect((await harness(page)).writes).toBe(0)
  await form(page).getByRole('button', { name: '创建装配', exact: true }).click()
  await expect(page).toHaveURL(/#fitting$/)
  expect((await harness(page)).writes).toBe(0)
  expect(await page.evaluate(async () => {
    const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
    return [loadoutDrafts.fitting, loadoutDrafts.characters].map(draft => ({ plan: draft.plan, baseline: draft.baseline,
      baseRevision: draft.baseRevision, dirty: draft.dirty, busy: draft.busy, blocksUnload: draft.blocksUnload }))
  })).toEqual(plans)
})

test('hull menu keyboard, viewport and outside/route cancellation preserve tree scope', async ({ page }) => {
  await library(page)
  const before = await snapshot(page)
  await hull(page).press('Shift+F10')
  await expect(menu(page).getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(menu(page).getByRole('menuitem').last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(menu(page).getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(menu(page).getByRole('menuitem').last()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page).getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(menu(page)).not.toBeVisible()
  await hull(page).press('ContextMenu')
  await page.locator('#library-search').focus()
  await page.keyboard.press('Escape')
  await expect(hull(page)).toBeFocused()
  await hull(page).dispatchEvent('contextmenu', { clientX: 1438, clientY: 898 })
  await expect(menu(page)).toBeVisible()
  await expect.poll(async () => menu(page).evaluate(element => {
    const r = element.getBoundingClientRect(); return r.width === 250 && r.right <= innerWidth - 8 && r.bottom <= innerHeight - 8
  })).toBe(true)
  await page.locator('h1').dispatchEvent('wheel')
  await expect(menu(page)).not.toBeVisible()
  await hull(page).press('Shift+F10')
  await page.locator('h1').click()
  await expect(menu(page)).not.toBeVisible()
  await hull(page).press('Shift+F10')
  await page.setViewportSize({ width: 1400, height: 900 })
  await expect(menu(page)).not.toBeVisible()
  expect(await snapshot(page)).toBe(before)
  await hull(page).press('Shift+F10')
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(menu(page)).not.toBeVisible()
})

test('hull naming form focus, whitespace validation, tag edit/blur/Escape and cancel are local only', async ({ page }) => {
  await library(page)
  const before = await snapshot(page)
  await createForm(page)
  const name = form(page).locator('#create-fit-name')
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('裂谷级 · 新装配')
  expect(await name.evaluate(element => { const input = element as HTMLInputElement; return input.selectionStart === 0 && input.selectionEnd === input.value.length })).toBe(true)
  await name.fill('   ')
  await form(page).getByRole('button', { name: '创建装配', exact: true }).click()
  await expect(form(page).getByRole('alert')).toHaveText('请输入装配名称')
  const add = form(page).getByRole('button', { name: '添加标签', exact: true })
  await add.click()
  let tag = form(page).locator('.fit-tag-input')
  await tag.fill('  Local <tag>  '); await tag.press('Enter')
  await expect(add).toBeFocused()
  await add.click(); await tag.fill('Local <tag>'); await tag.press('Enter')
  await expect(form(page).locator('.fit-tag')).toHaveCount(1)
  await form(page).locator('.fit-tag').click(); await tag.fill('Cancelled'); await tag.press('Escape')
  await expect(form(page).locator('.fit-tag')).toHaveText('Local <tag>')
  await form(page).locator('.fit-tag').click(); await tag.fill(''); await name.focus()
  await expect(form(page).locator('.fit-tag')).toHaveCount(0)
  await add.click(); tag = form(page).locator('.fit-tag-input')
  await tag.fill('Uncommitted'); await page.keyboard.press('Escape')
  await expect(form(page)).toBeVisible(); await expect(add).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form(page)).not.toBeVisible(); await expect(hull(page)).toBeFocused()
  expect(await snapshot(page)).toBe(before)
  await createForm(page)
  await form(page).getByRole('button', { name: '导入分享码', exact: true }).click()
  await expect(form(page)).not.toBeVisible()
  await expect(page.getByRole('dialog', { name: '导入分享码', exact: true })).toContainText('图片扫描尚未接入')
  await page.keyboard.press('Escape')
  expect(await snapshot(page)).toBe(before)
})

test('hull create captures the active tag and enters an unsaved empty draft; only explicit Save writes', async ({ page }) => {
  await library(page, true)
  await createForm(page)
  await form(page).locator('#create-fit-name').fill('  Synthetic new <name>  ')
  await form(page).getByRole('button', { name: '添加标签', exact: true }).click()
  await form(page).locator('.fit-tag-input').fill('  Captured  ')
  await form(page).getByRole('button', { name: '创建装配', exact: true }).click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText('Synthetic new <name>')
  expect((await harness(page)).writes).toBe(0)
  expect(await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return { tags: [...workbench.fit.tags], dirty: workbench.dirty, past: workbench.past.length, modules: workbench.input.modules.length }
  })).toEqual({ tags: ['Captured'], dirty: true, past: 0, modules: 0 })
  await page.locator('#save-fit').click()
  await expect.poll(async () => (await harness(page)).writes).toBe(1)
})

test('hull creation dirty cancel/failure and route departure cannot revive a late Save intent', async ({ page }) => {
  await library(page, true)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(588, 'Synthetic independent unsaved')
  })
  const before = await snapshot(page)
  await createForm(page)
  await form(page).getByRole('button', { name: '创建装配', exact: true }).click()
  const guard = page.locator('#draft-transition-dialog')
  await expect(guard).toBeVisible()
  await guard.locator('[data-draft-choice="cancel"]').click()
  await expect(form(page)).toBeVisible()
  expect(await snapshot(page)).toBe(before)
  await page.evaluate(() => { (window as unknown as { hullContextTest: Harness }).hullContextTest.fail = true })
  await form(page).getByRole('button', { name: '创建装配', exact: true }).click()
  await guard.locator('[data-draft-choice="save"]').click()
  await expect(guard.getByRole('alert')).toBeVisible()
  await guard.locator('[data-draft-choice="cancel"]').click()
  expect(await snapshot(page)).toBe(before)
  await page.evaluate(() => { const state = (window as unknown as { hullContextTest: Harness }).hullContextTest; state.fail = false; state.hold = true })
  await form(page).getByRole('button', { name: '创建装配', exact: true }).click()
  await guard.locator('[data-draft-choice="save"]').click()
  await expect.poll(async () => (await harness(page)).writes).toBe(2)
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(form(page)).not.toBeVisible(); await expect(guard).not.toBeVisible()
  await page.evaluate(() => { (window as unknown as { hullContextTest: Harness }).hullContextTest.release?.() })
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return workbench.saving
  })).toBe(false)
  await expect(page).toHaveURL(/#characters$/)
  expect(await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return workbench.fit.name
  })).toBe('Synthetic independent unsaved')
})

test('hull details uses existing Host catalog adapter without evaluation/write and late data cannot reopen it', async ({ page }) => {
  await library(page, true, true)
  await expect(hull(page)).toContainText('裂谷级')
  // Delay presentation after the real HostCatalogClient decoder, not fake live data.
  await page.evaluate(async () => {
    const path = '/src/lib/catalog/adapter.ts', { defaultCatalogClient } = await import(/* @vite-ignore */ path)
    const type = defaultCatalogClient.type.bind(defaultCatalogClient)
    defaultCatalogClient.type = async (id: number) => {
      const result = await type(id)
      await new Promise<void>(resolve => { (window as unknown as { hullContextTest: Harness }).hullContextTest.release = resolve })
      return result
    }
  })
  const before = await snapshot(page), calls = await harness(page)
  await hull(page).press('Shift+F10')
  await menu(page).getByRole('menuitem', { name: '舰船详情', exact: true }).click()
  await expect(page.locator('#info-window')).toHaveCount(1)
  await expect(page.locator('#info-content')).toHaveAttribute('aria-busy', 'true')
  await page.keyboard.press('Escape')
  await expect(page.locator('#info-window')).not.toBeVisible(); await expect(hull(page)).toBeFocused()
  await page.evaluate(() => { (window as unknown as { hullContextTest: Harness }).hullContextTest.release?.() })
  await expect(page.locator('#info-window')).not.toBeVisible()
  await hull(page).press('Shift+F10')
  await menu(page).getByRole('menuitem', { name: '舰船详情', exact: true }).click()
  await expect(page.locator('#info-content')).toHaveAttribute('aria-busy', 'true')
  await page.evaluate(() => { (window as unknown as { hullContextTest: Harness }).hullContextTest.release?.() })
  await expect(page.locator('#info-window')).toHaveAttribute('data-source', 'engine')
  await expect(page.locator('.info-identity')).toContainText('裂谷级')
  const after = await harness(page)
  expect(after.evaluations).toBe(calls.evaluations); expect(after.writes).toBe(0)
  expect(await snapshot(page)).toBe(before)
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(page.locator('#info-window')).not.toBeVisible()
})

test('hull menu and naming locale changes keep opaque edits and do not replay reads or writes', async ({ page }) => {
  await library(page, true, true)
  await expect(hull(page)).toContainText('裂谷级')
  await hull(page).press('Shift+F10')
  const before = await harness(page)
  await page.evaluate(async () => {
    const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
    language.set('en')
  })
  await expect(menu(page).getByRole('menuitem')).toHaveText(['New fit', 'Ship details'])
  await menu(page).getByRole('menuitem', { name: 'New fit', exact: true }).click()
  await form(page).locator('#create-fit-name').fill('Opaque {hull} <name>')
  await page.evaluate(async () => {
    const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
    language.set('ja')
  })
  await expect(form(page).locator('#create-fit-title')).toContainText('新しい装備構成')
  await expect(form(page).locator('#create-fit-name')).toHaveValue('Opaque {hull} <name>')
  expect(await form(page).evaluate(element => [element, ...element.querySelectorAll<HTMLElement>('*')].filter(el =>
    el instanceof HTMLElement && el.checkVisibility({ checkVisibilityCSS: true }) &&
    (el.scrollWidth > el.clientWidth || el.getBoundingClientRect().left < 0 || el.getBoundingClientRect().right > innerWidth)
  ).map(el => el.tagName))).toEqual([])
  const after = await harness(page)
  expect(after.calls).toBe(before.calls); expect(after.evaluations).toBe(before.evaluations); expect(after.writes).toBe(0)
  await page.keyboard.press('Escape'); await expect(hull(page)).toBeFocused()
})

test('hull details retains unavailable metadata without synthesizing attributes or changing fit', async ({ page }) => {
  await library(page)
  await page.evaluate(async () => {
    const path = '/src/lib/catalog/adapter.ts', { defaultCatalogClient } = await import(/* @vite-ignore */ path)
    defaultCatalogClient.type = async () => ({ status: 'unavailable' })
  })
  const before = await snapshot(page)
  await hull(page).press('Shift+F10')
  await menu(page).getByRole('menuitem', { name: '舰船详情', exact: true }).click()
  await expect(page.locator('#info-window')).toHaveAttribute('data-source', 'unavailable')
  await expect(page.locator('#info-content')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.attribute-metadata tbody tr')).toHaveCount(0)
  await page.keyboard.press('Escape'); await expect(hull(page)).toBeFocused()
  expect(await snapshot(page)).toBe(before)
})

test('hull creation explicit discard keeps the submitted input and does not implicitly save either draft', async ({ page }) => {
  await library(page, true)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(588, 'Independent dirty')
  })
  await createForm(page)
  await form(page).locator('#create-fit-name').fill('Submitted after discard')
  await form(page).getByRole('button', { name: '添加标签', exact: true }).click()
  await form(page).locator('.fit-tag-input').fill('Captured after discard')
  await form(page).locator('.fit-tag-input').press('Enter')
  await form(page).getByRole('button', { name: '创建装配', exact: true }).click()
  const guard = page.locator('#draft-transition-dialog')
  await expect(guard).toBeVisible()
  await expect(form(page).locator('#create-fit-name')).toBeDisabled()
  await form(page).locator('form').dispatchEvent('submit')
  await guard.locator('[data-draft-choice="discard"]').click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText('Submitted after discard')
  expect((await harness(page)).writes).toBe(0)
  expect(await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return [...workbench.fit.tags]
  })).toEqual(['Captured after discard'])
})
