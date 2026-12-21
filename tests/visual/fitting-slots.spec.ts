import { expect, test, type Page } from '@playwright/test'
import type { FitInput, ModuleState } from '../../src/lib/engine/types'

type PersonalFit = { id: string; name: string; notes: string; tags: string[]; characterName: string;
  request: FitInput & { schemaVersion: 'fit-eval-v1' } }

type StateMenuHarness = { evaluations: number; saves: PersonalFit[]; writes: string[][] }

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI fitting interactions only')
  await page.goto('/#library'); await page.locator('.library-row').click()
})

async function connectTestCatalog(page: Page) {
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const items = [
      { typeId: 42, name: '测试装备', englishName: 'Test Module', groupId: 0, path: ['测试'] },
      { typeId: 99, name: '测试弹药', englishName: 'Test Charge', groupId: 0, path: ['测试'] },
      { typeId: 100, name: '测试不兼容弹药', englishName: 'Test Incompatible', groupId: 0, path: ['测试'] },
      { typeId: 123, name: '测试无人机', englishName: 'Test Drone', groupId: 0, path: ['测试'] },
    ]
    const available = <T,>(value: T) => ({ status: 'available' as const, value })
    // Tests supply synthetic catalog metadata; the default display catalog still cannot install.
    workbench.catalogClient = {
      type: async (id: number) => { const item = items.find(item => item.typeId === id); return item ? available(item) : { status: 'unavailable', reason: 'unknown' } },
      rack: async () => available('high' as const), charges: async () => available([99]),
      states: async () => available(['offline', 'online', 'active', 'overload'] as ModuleState[]),
      inventory: async () => available('drone' as const), requirements: async () => available([]),
      layout: async () => available({ source: 'engine' as const, racks: { high: 3, med: 3, low: 4, rig: 3, sub: 0 } }),
      search: async (request: { query: string; filter?: import('../../src/lib/catalog/types').CatalogFilter }) => {
        let found = items
        if (request.filter && 'rack' in request.filter && !('moduleTypeId' in request.filter)) found = items.filter(item => item.typeId === 42)
        if (request.filter && 'moduleTypeId' in request.filter) found = items.filter(item => item.typeId === 99)
        if (request.filter && 'bay' in request.filter && request.filter.bay === 'drone') found = items.filter(item => item.typeId === 123)
        return { source: 'engine', items: found.filter(item => item.name.includes(request.query) || item.englishName.includes(request.query)) }
      },
    }
  })
  await page.locator('#search').fill('测试')
  await expect(page.locator('#tree [data-id="42"]')).toBeVisible()
}
async function readState(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.parse(JSON.stringify({ input: workbench.input, fitting: workbench.fitting, past: workbench.past.length, future: workbench.future.length }))
  })
}
const slot = (page: Page, index = 0) => page.locator(`.slot[data-rack="high"][data-index="${index}"]`)

async function transferFixture(page: Page) {
  await connectTestCatalog(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const base = workbench.catalogClient
    workbench.catalogClient = {
      ...base,
      type: (id: number) => id === 43 ? Promise.resolve({ status: 'available', value: {
        typeId: 43, name: '测试装置', englishName: 'Synthetic B', groupId: 0, path: ['测试'],
      } }) : base.type(id),
      rack: async (id: number) => id === 42 || id === 43 ? { status: 'available', value: 'high' } : { status: 'unavailable', reason: 'no rack' },
      charges: async (id: number) => ({ status: 'available', value: id === 43 ? [99, 100] : [99] }),
    }
    workbench.fitting.input.modules = [
      { rack: 'high', index: 0, typeId: 42, state: 'active', chargeTypeId: 99 },
      { rack: 'high', index: 1, typeId: 43, state: 'offline' },
    ]
    workbench.selectedTarget = { rack: 'high', index: 0 }
  })
  await expect(slot(page, 1).locator('.ammo')).toBeVisible()
}

test('installed module and nested ammo use move, swap and browser unload, one undo per drop', async ({ page }) => {
  await transferFixture(page)
  const left = slot(page), right = slot(page, 1), hole = slot(page, 2)
  const before = await readState(page)
  await left.locator('.module').dragTo(right.locator('.module'))
  await expect(right.locator('.ammo')).toHaveAttribute('data-fitted-type-id', '99')
  await expect(left).toHaveClass(/offline/)
  const swapped = await readState(page)
  expect(swapped.input.modules).toEqual([
    { ...before.input.modules[1], index: 0 }, { ...before.input.modules[0], index: 1 },
  ])
  expect(swapped.past).toBe(before.past + 1)
  await right.locator('.ammo').dragTo(left.locator('.module'))
  await expect(left.locator('.ammo')).toHaveAttribute('data-fitted-type-id', '99')
  await left.locator('.ammo').dragTo(right.locator('.ammo'))
  await expect(right.locator('.ammo')).toHaveAttribute('data-fitted-type-id', '99')
  await right.locator('.ammo').dragTo(page.locator('.browser .panel-title'))
  await expect(right.locator('.ammo')).not.toHaveAttribute('data-fitted-type-id', '99')
  await expect(right.locator('.module')).toHaveAttribute('data-fitted-type-id', '42')
  await page.locator('#undo').click()
  expect((await readState(page)).fitting).toEqual(swapped.fitting)
  await right.locator('.module').dragTo(hole.locator('.module'))
  await expect(hole.locator('.ammo')).toHaveAttribute('data-fitted-type-id', '99')
  await hole.locator('.module').dragTo(page.locator('#tree'))
  await expect(hole.locator('.module')).not.toHaveAttribute('data-fitted-type-id', '42')
  expect((await readState(page)).input.modules).toEqual([swapped.input.modules[0]])
})

test('portrait ignores selected slot: first hole, never replace, then load every compatible module', async ({ page }) => {
  await transferFixture(page)
  const module = page.locator('#tree [data-id="42"]'), charge = page.locator('#tree [data-id="99"]')
  const ship = page.locator('#ship'), right = slot(page, 1)
  await module.dragTo(ship)
  await expect(slot(page, 2).locator('.module')).toHaveAttribute('data-fitted-type-id', '42')
  const full = await readState(page)
  await module.dragTo(ship)
  await expect(page.locator('#message')).toContainText('拖到指定槽位')
  expect(await readState(page)).toEqual(full)
  await charge.dragTo(ship)
  await expect(page.locator('#slots .ammo[data-fitted-type-id="99"]')).toHaveCount(3)
  expect((await readState(page)).past).toBe(full.past + 1)
  await module.dragTo(right.locator('.module'))
  await expect(right.locator('.module')).toHaveAttribute('data-fitted-type-id', '42')
  await expect(right).toHaveClass(/offline/)
  await expect(right.locator('.ammo')).toHaveAttribute('data-fitted-type-id', '99')
  await page.locator('#undo').click()
  await page.locator('#undo').click()
  expect((await readState(page)).fitting).toEqual(full.fitting)
})

test('owned drag feedback and cancellation never turn installed sources into catalog copies', async ({ page }) => {
  await transferFixture(page)
  const source = slot(page).locator('.module'), dest = slot(page, 1), browser = page.locator('.browser')
  const before = await readState(page)
  for (const end of ['Escape', 'dragend', 'blur']) {
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
    await source.dispatchEvent('dragstart', { dataTransfer })
    await expect(source).toHaveCSS('opacity', '0.45')
    await expect(dest).toHaveClass(/compatible/)
    await expect(page.locator('.slot[data-rack="med"]').first()).toHaveCSS('opacity', '0.4')
    await expect(browser).toHaveCSS('outline-style', 'dashed')
    await expect(browser).toHaveCSS('outline-offset', '-3px')
    await dest.dispatchEvent('dragover', { dataTransfer })
    await expect(dest).toHaveCSS('outline-offset', '2px')
    if (end === 'Escape') await page.keyboard.press('Escape')
    else if (end === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    else await source.dispatchEvent('dragend', { dataTransfer })
    await expect(page.locator('.installed-drag-source, .compatible, .incompatible, .unload-drop-target, .preview-target')).toHaveCount(0)
    await browser.dispatchEvent('drop', { dataTransfer })
    await dataTransfer.dispose()
  }
  for (const target of [source, dest.locator('.ammo'), page.locator('.slot[data-rack="med"]').first(),
    page.locator('#ship'), page.locator('[data-bay="cargo"]')]) {
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
    await source.dispatchEvent('dragstart', { dataTransfer })
    await target.dispatchEvent('drop', { dataTransfer })
    await dataTransfer.dispose()
  }
  expect(await readState(page)).toEqual(before)
})

for (const theme of ['dark', 'light']) test(`rack ammo-only removal preserves modules and other racks, cancels quietly and undoes once (${theme})`, async ({ page }) => {
  await connectTestCatalog(page)
  await page.evaluate(async theme => {
    const themePath = '/src/lib/theme.svelte.ts', { theme: settings } = await import(/* @vite-ignore */ themePath)
    if (settings.light !== (theme === 'light')) settings.toggle()
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.modules = [
      { rack: 'high', index: 0, typeId: 42, state: 'active', chargeTypeId: 99 },
      { rack: 'high', index: 1, typeId: 42, state: 'offline', chargeTypeId: 99 },
      { rack: 'high', index: 2, typeId: 42, state: 'online' },
      { rack: 'med', index: 0, typeId: 42, state: 'online', chargeTypeId: 99 },
    ]
  }, theme)
  const trigger = page.getByRole('button', { name: '高槽批量操作' }), menu = page.getByRole('menu')
  const ammo = menu.getByRole('menuitem', { name: '卸载弹药', exact: true })
  const snapshot = () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.parse(JSON.stringify({ fit: workbench.snapshot(), past: workbench.past, future: workbench.future,
      revision: workbench.revision, inputVersion: workbench.computation.inputVersion,
      local: Object.entries(localStorage), session: Object.entries(sessionStorage) }))
  })
  const before = await snapshot()
  await trigger.click(); await expect(ammo).toBeEnabled()
  await page.keyboard.press('End'); await expect(ammo).toBeFocused()
  await page.keyboard.press('Escape'); await expect(trigger).toBeFocused()
  expect(await snapshot()).toEqual(before)
  for (const cancel of ['outside', 'wheel', 'resize']) {
    await trigger.click(); await page.locator('#search').focus()
    if (cancel === 'outside') await page.locator('#search').click()
    if (cancel === 'wheel') await page.locator('#search').dispatchEvent('wheel', { deltaY: 120 })
    if (cancel === 'resize') await page.setViewportSize({ width: 1420, height: 900 })
    await expect(menu).not.toBeVisible(); await expect(page.locator('#search')).toBeFocused()
    expect(await snapshot()).toEqual(before)
  }
  await trigger.click(); await ammo.click(); await expect(trigger).toBeFocused()
  const after = await readState(page)
  expect(after.input.modules).toEqual(before.fit.fitting.input.modules.map((m: FitInput['modules'][number]) => {
    if (m.rack !== 'high') return m
    const { chargeTypeId: _ammo, ...module } = m; return module
  }))
  expect(after.past).toBe(before.past.length + 1)
  await trigger.click(); await expect(ammo).toBeDisabled()
  await ammo.evaluate(button => (button as HTMLButtonElement).click()); await page.keyboard.press('Escape')
  expect(await readState(page)).toEqual(after)
  await page.locator('#undo').click(); expect((await readState(page)).fitting).toEqual(before.fit.fitting)
  await page.locator('#redo').click(); expect((await readState(page)).input).toEqual(after.input)
  expect((await snapshot()).local).toEqual(before.local); expect((await snapshot()).session).toEqual(before.session)
  await page.getByRole('button', { name: '低槽批量操作' }).click(); await expect(ammo).toBeDisabled()
})

test('equipment menu installation remains a single undoable edit', async ({ page }) => {
  await connectTestCatalog(page)
  const item = page.locator('#tree [data-id="42"]'), before = await readState(page)
  await item.press('Shift+F10')
  await page.keyboard.press('Escape')
  expect(await readState(page)).toEqual(before)
  await item.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '安装装备', exact: true }).click()
  await expect(page.getByRole('menu')).not.toBeVisible()
  await expect(item).toBeFocused()
  await expect(slot(page).locator('.module')).toContainText('测试装备在线')
  expect((await readState(page)).past).toBe(before.past + 1)
  await page.locator('#undo').click()
  expect((await readState(page)).input).toEqual(before.input)
  await page.locator('#redo').click()
  expect((await readState(page)).input.modules).toEqual([{ rack: 'high', index: 0, typeId: 42, state: 'online' }])
})

test('current module state is marked and inert while another state remains one undoable edit', async ({ page }) => {
  const record: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic state menu',
    notes: '', tags: [], characterName: 'Synthetic pilot', request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587,
      modules: [{ rack: 'high', index: 0, typeId: 42, state: 'online' }], drones: [], cargo: null,
      implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }
  // Isolated synthetic IPC and counters, never a real library or live Host claim.
  await page.addInitScript(record => {
    const state: StateMenuHarness = { evaluations: 0, saves: [], writes: [] }
    let saved = record
    const reply = () => ({ ok: true, library: { version: 1, fits: [structuredClone(saved)], selectedId: saved.id } })
    Object.assign(window, { moduleStateTest: state, fitlabPersonalFits: {
      list: async () => reply(), select: async () => reply(),
      save: async (fit: PersonalFit) => { state.saves.push(structuredClone(fit)); saved = structuredClone(fit); return reply() },
      delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
    } })
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      state.writes.push([this === localStorage ? 'local' : 'session', key, value])
      setItem.call(this, key, value)
    }
  }, record)
  await page.goto('/?module-state-test#library')
  await expect(page.locator('#editor-page h1')).toHaveText(record.name)
  await connectTestCatalog(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = (window as unknown as { moduleStateTest: StateMenuHarness }).moduleStateTest
    workbench.engineClient = { evaluateFit: async () => { state.evaluations++; throw new Error('Synthetic unavailable engine') } }
  })
  const calls = () => page.evaluate(() => (window as unknown as { moduleStateTest: StateMenuHarness }).moduleStateTest)
  await expect.poll(async () => (await calls()).evaluations).toBe(1)
  const module = slot(page).locator('.module'), menu = page.getByRole('menu')
  await expect(module).toContainText('测试装备在线')
  const snapshot = () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.parse(JSON.stringify({ fit: workbench.fit, fitting: workbench.fitting,
      past: workbench.past, future: workbench.future, dirty: workbench.dirty, revision: workbench.revision,
      inputVersion: workbench.computation.inputVersion,
      local: Object.entries(localStorage), session: Object.entries(sessionStorage),
      calls: (window as unknown as { moduleStateTest: StateMenuHarness }).moduleStateTest }))
  })
  const before = await snapshot()
  await module.press('Shift+F10')
  const current = menu.getByRole('menuitem', { name: '在线', exact: true })
  await expect(current).toBeDisabled()
  await expect(current).toHaveAttribute('aria-current', 'true')
  await expect(current.locator('.menu-selected-icon')).toBeVisible()
  // The disabled HTML button's click cannot enqueue even a no-op edit.
  await current.evaluate(button => (button as HTMLButtonElement).click())
  expect(await snapshot()).toEqual(before)
  await expect(menu.getByRole('menuitem', { name: '筛选槽位装备', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: '离线', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: '激活', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(menu.getByRole('menuitem', { name: '离线', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).not.toBeVisible()
  await expect(module).toBeFocused()
  expect(await snapshot()).toEqual(before)
  await module.press('ContextMenu')
  await expect(current).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(module).toBeFocused()
  expect(await snapshot()).toEqual(before)

  await module.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '激活', exact: true }).click()
  await expect(slot(page)).toHaveClass(/state-active/)
  await expect(module).toBeFocused()
  const changed = await readState(page)
  expect(changed.past).toBe(before.past.length + 1)
  expect(changed.future).toBe(0)
  const { schemaVersion: _schema, ...input } = record.request
  expect(changed.input).toEqual({ ...input, modules: [{ ...record.request.modules[0], state: 'active' }] })
  await expect.poll(async () => (await calls()).evaluations).toBe(before.calls.evaluations + 1)
  expect((await calls()).saves).toEqual([])
  expect((await calls()).writes).toEqual(before.calls.writes)
  expect((await snapshot()).dirty).toBe(true)
  await module.press('Shift+F10')
  await expect(menu.getByRole('menuitem', { name: '激活', exact: true })).toBeDisabled()
  await expect(menu.getByRole('menuitem', { name: '激活', exact: true })).toHaveAttribute('aria-current', 'true')
  await expect(menu.getByRole('menuitem', { name: '在线', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.locator('#undo').click()
  expect((await readState(page)).fitting).toEqual(before.fitting)
  expect((await readState(page)).past).toBe(before.past.length)
  expect((await readState(page)).future).toBe(1)
  await page.locator('#redo').click()
  expect((await readState(page)).input).toEqual(changed.input)
  expect((await calls()).saves).toEqual([])
  expect((await calls()).writes).toEqual(before.calls.writes)
  await page.locator('#save-fit').click()
  await expect.poll(async () => (await calls()).saves).toHaveLength(1)
  expect((await calls()).saves[0]).toEqual({ ...record, request: { ...record.request, modules: changed.input.modules } })
  expect((await snapshot()).dirty).toBe(false)
})

test('module state menu retains declared capabilities without inventing unsupported actions', async ({ page }) => {
  await connectTestCatalog(page)
  await page.locator('#tree [data-id="42"]').press('Enter')
  await expect(slot(page).locator('.module')).toContainText('测试装备在线')
  const before = await readState(page)
  for (const declared of [['offline', 'online'], []] as ModuleState[][]) {
    await page.evaluate(async declared => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      workbench.catalogClient = { ...workbench.catalogClient, states: async () => ({ status: 'available', value: declared }) }
    }, declared)
    await slot(page).locator('.module').press('Shift+F10')
    const menu = page.getByRole('menu')
    await expect(menu.locator('.module-state-action')).toHaveCount(declared.length)
    await expect(menu.getByRole('menuitem', { name: '激活', exact: true })).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: '超载', exact: true })).toHaveCount(0)
    if (declared.length) {
      await expect(menu.getByRole('menuitem', { name: '在线', exact: true })).toBeDisabled()
      await expect(menu.getByRole('menuitem', { name: '离线', exact: true })).toBeEnabled()
    }
    await page.keyboard.press('Escape')
    expect(await readState(page)).toEqual(before)
  }
})

test('mixed rack state actions change only eligible modules and keep current choices inert', async ({ page }) => {
  await connectTestCatalog(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogClient = { ...workbench.catalogClient,
      states: async (id: number) => ({ status: 'available', value: id === 42 ? ['offline', 'online', 'active', 'overload'] : ['offline', 'online'] }),
      // Wire admission may be broader than presentation capabilities; do not
      // activate the passive type just because the wire accepts that value.
      acceptedStates: async () => ({ status: 'available', value: ['offline', 'online', 'active', 'overload'] }),
    }
    workbench.fitting.input.modules = [
      { rack: 'high', index: 0, typeId: 42, state: 'online', chargeTypeId: 99 },
      { rack: 'high', index: 1, typeId: 99, state: 'online' },
      { rack: 'high', index: 2, typeId: 42, state: 'active' },
      { rack: 'med', index: 0, typeId: 42, state: 'online' },
    ]
  })
  await expect(slot(page, 1).locator('.module')).toContainText('测试弹药在线')
  const snapshot = () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.parse(JSON.stringify({ fit: workbench.fit, fitting: workbench.fitting, past: workbench.past,
      future: workbench.future, revision: workbench.revision, inputVersion: workbench.computation.inputVersion,
      selected: workbench.selectedTarget, filter: workbench.catalogFilter,
      local: Object.entries(localStorage), session: Object.entries(sessionStorage) }))
  })
  const before = await snapshot(), trigger = page.getByRole('button', { name: '高槽批量操作' }), menu = page.getByRole('menu')
  await trigger.click()
  const activate = menu.getByRole('menuitem', { name: '启用', exact: true })
  await expect(activate).toBeEnabled()
  await expect(activate).toBeFocused() // Old order: Active, Online, Offline, Overload.
  await expect(menu.getByRole('menuitem').first()).toHaveText('启用')
  await expect(menu.getByRole('menuitem', { name: '超载', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(await snapshot()).toEqual(before)
  await trigger.click()
  await activate.click()
  await expect(slot(page)).toHaveClass(/state-active/)
  const changed = await readState(page)
  expect(changed.input.modules).toEqual(before.fitting.input.modules.map((module: FitInput['modules'][number]) =>
    module.rack === 'high' && module.index === 0 ? { ...module, state: 'active' } : module))
  expect(changed.past).toBe(before.past.length + 1)
  await expect(trigger).toBeFocused()
  const after = await snapshot()
  await trigger.click()
  await expect(activate).toBeDisabled()
  await activate.evaluate(button => (button as HTMLButtonElement).click())
  await expect(menu.getByRole('menuitem', { name: '关闭', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  expect(await snapshot()).toEqual(after)
  await page.locator('#undo').click()
  expect((await readState(page)).fitting).toEqual(before.fitting)
  await page.locator('#redo').click()
  expect((await readState(page)).input).toEqual(changed.input)
  expect((await snapshot()).local).toEqual(before.local)
  expect((await snapshot()).session).toEqual(before.session)
})

test('empty, passive-only and already-current racks retain four disabled or eligible state choices', async ({ page }) => {
  await connectTestCatalog(page)
  const trigger = page.getByRole('button', { name: '高槽批量操作' }), menu = page.getByRole('menu')
  await trigger.click()
  for (const state of ['启用', '关闭', '离线', '超载']) await expect(menu.getByRole('menuitem', { name: state, exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogClient = { ...workbench.catalogClient, states: async () => ({ status: 'available', value: ['offline', 'online'] }) }
    workbench.fitting.input.modules = [{ rack: 'high', index: 0, typeId: 42, state: 'online' }]
  })
  await expect(slot(page).locator('.module')).toContainText('测试装备在线')
  await trigger.click()
  for (const state of ['启用', '关闭', '超载']) await expect(menu.getByRole('menuitem', { name: state, exact: true })).toBeDisabled()
  await expect(menu.getByRole('menuitem', { name: '离线', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  expect((await readState(page)).past).toBe(0)
})

test('fixed layout, slot/bay selection, default unavailable capabilities and legacy isolation', async ({ page }) => {
  await expect(page.locator('.slot')).toHaveCount(13)
  await expect(page.locator('#fitting-source')).toContainText('固定视觉样例，非实时引擎')
  await page.evaluate(() => localStorage.setItem('fitlab-working-draft', '{"slots":[{"item":999}],"cargo":[{"item":999}]}'))
  await slot(page).locator('.module').click()
  await expect(page.locator('#filter')).toContainText('高槽 · 槽位 1')
  await expect(slot(page)).toHaveClass(/selected/)
  await slot(page).locator('.module').press('Enter')
  await expect(page.locator('#filter button')).toHaveCount(0)
  await page.locator('#search').fill('碳铅弹 S'); await page.locator('#tree [data-id="178"]').dblclick()
  await expect(page.locator('#message')).toContainText('装配未修改')
  expect((await readState(page)).input.modules).toEqual([])
  await page.locator('[data-bay="drone"] .bay-config-empty').click()
  await expect(page.locator('#filter')).toContainText('无人机仓')
  await expect(page.locator('[data-bay="drone"]')).toContainText('— / —')
  await expect(page.locator('#undo')).toBeDisabled()
  await page.reload()
  expect((await readState(page)).fitting.cargo).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('fitlab-working-draft'))).toContain('999')
})

test('install by keyboard/drag, state changes, compatible ammo and module removal share GUI history', async ({ page }) => {
  await connectTestCatalog(page)
  await page.locator('#tree [data-id="42"]').press('Enter')
  await expect(slot(page).locator('.module')).toContainText('测试装备在线')
  expect((await readState(page)).input.modules).toEqual([{ rack: 'high', index: 0, typeId: 42, state: 'online' }])
  await slot(page).locator('.module').press('Shift+F10')
  await page.getByRole('menuitem', { name: '激活', exact: true }).click()
  await expect(slot(page)).toHaveClass(/state-active/)
  await expect(slot(page).locator('.module')).toBeFocused()
  await slot(page).locator('.ammo').click()
  await expect(page.locator('#filter')).toContainText('兼容弹药 · 42')
  await page.locator('#tree [data-id="99"]').dblclick()
  await expect(slot(page).locator('.ammo')).toContainText('测试弹药')
  expect((await readState(page)).input.modules[0]).toEqual({ rack: 'high', index: 0, typeId: 42, state: 'active', chargeTypeId: 99 })
  const beforeRejectedAmmo = await readState(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    await workbench.requestEquipmentEdit({ typeId: 100, gesture: 'keyboard', target: { moduleTypeId: 42, rack: 'high', index: 0 } })
  })
  await expect(page.locator('#message')).toContainText('未声明此弹药与装备兼容')
  expect(await readState(page)).toEqual(beforeRejectedAmmo)
  const chip = page.locator('#filter button'), search = page.locator('#search')
  const branch = page.locator('#tree details').first()
  await slot(page).locator('.ammo').press('Delete')
  await expect(slot(page).locator('.ammo')).toContainText('弹药槽 · 点击筛选')
  await page.keyboard.press('Control+z')
  await expect(slot(page).locator('.ammo')).toContainText('测试弹药')
  await expect(chip).toHaveCount(0)
  await expect(slot(page).locator('.ammo')).toHaveClass(/selected/)
  await slot(page).locator('.module').press('Delete')
  await expect(slot(page).locator('.module')).toContainText('高槽')
  expect((await readState(page)).input.modules).toEqual([])
  await slot(page, 1).locator('.module').click()
  await expect(chip).toContainText('高槽 · 槽位 2')
  await page.locator('#undo').click()
  expect((await readState(page)).input.modules[0]?.chargeTypeId).toBe(99)
  await expect(chip).toHaveCount(0)
  await expect(slot(page, 1)).toHaveClass(/selected/)
  await slot(page).locator('.ammo').click()
  await expect(chip).toContainText('兼容弹药 · 42')
  await expect(page.locator('#tree [data-id="99"]')).toBeVisible()
  await branch.locator('summary').click()
  await expect(branch).not.toHaveAttribute('open', '')
  await page.locator('#redo').click()
  expect((await readState(page)).input.modules).toEqual([])
  await expect(chip).toHaveCount(0)
  await expect(search).toHaveValue('测试')
  await expect(branch).not.toHaveAttribute('open', '')
  await branch.locator('summary').click()
  await expect(page.locator('#tree [data-id="100"]')).toBeVisible()

  const droneBay = page.locator('[data-bay="drone"]')
  await droneBay.locator('.bay-config-empty').click()
  await expect(chip).toContainText('无人机仓')
  await page.keyboard.press('Control+z')
  await expect(slot(page).locator('.ammo')).toContainText('测试弹药')
  await expect(chip).toHaveCount(0)
  await expect(droneBay).toHaveClass(/bay-selected/)
  await slot(page).locator('.ammo').click()
  await expect(chip).toContainText('兼容弹药 · 42')
  await page.keyboard.press('Control+Shift+z')
  await expect(slot(page).locator('.module')).toContainText('高槽')
  await expect(chip).toHaveCount(0)
  await expect(search).toHaveValue('测试')
  await search.fill('测试不兼容')
  await expect(page.locator('#tree .item')).toHaveCount(1)
  await expect(page.locator('#tree [data-id="100"]')).toBeVisible()
  await search.fill('测试')
  await page.locator('#tree [data-id="42"]').dragTo(slot(page, 2).locator('.module'))
  expect((await readState(page)).input.modules[0]?.index).toBe(2)
  await expect(page.locator('#redo')).toBeDisabled()
})

test('rack actions are atomic, mixed metadata/fitting undo restores full GUI state', async ({ page }) => {
  await connectTestCatalog(page)
  await page.locator('#tree [data-id="42"]').dblclick(); await expect(slot(page).locator('.module')).toContainText('测试装备')
  await page.locator('#tree [data-id="42"]').dblclick(); await expect(slot(page, 1).locator('.module')).toContainText('测试装备')
  await page.getByRole('button', { name: '高槽批量操作' }).click()
  await page.getByRole('menuitem', { name: '超载' }).click()
  await expect(page.locator('.state-overload')).toHaveCount(2)
  const past = (await readState(page)).past
  await page.getByRole('button', { name: '编辑装配名称' }).click()
  await page.getByRole('textbox', { name: '装配名称', exact: true }).fill('Mixed edit')
  await page.getByRole('textbox', { name: '装配名称', exact: true }).press('Enter')
  await page.locator('#undo').click()
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
  await expect(page.locator('.state-overload')).toHaveCount(2)
  await page.locator('#undo').click()
  await expect(page.locator('.state-overload')).toHaveCount(0)
  expect((await readState(page)).past).toBe(past - 1)
  await page.locator('#redo').click(); await expect(page.locator('.state-overload')).toHaveCount(2)
  await page.getByRole('button', { name: '高槽批量操作' }).click()
  await page.getByRole('menuitem', { name: '卸载装备' }).click()
  expect((await readState(page)).input.modules).toEqual([])
  await page.locator('#undo').click(); await expect(page.locator('.state-overload')).toHaveCount(2)
})

test('context-menu filtering is idempotent for an already selected slot or ammo row', async ({ page }) => {
  await connectTestCatalog(page)
  const module = slot(page).locator('.module')
  await module.click()
  await expect(slot(page)).toHaveClass(/selected/)
  await module.press('Shift+F10')
  await page.getByRole('menuitem', { name: '筛选槽位装备', exact: true }).click()
  await expect(slot(page)).toHaveClass(/selected/)
  await expect(page.locator('#filter')).toContainText('高槽 · 槽位 1')
  await expect(module).toBeFocused()
  await page.locator('#tree [data-id="42"]').dblclick()
  const ammo = slot(page).locator('.ammo')
  await ammo.click()
  await expect(ammo).toHaveClass(/selected/)
  await ammo.press('Shift+F10')
  await page.getByRole('menuitem', { name: '筛选兼容弹药', exact: true }).click()
  await expect(ammo).toHaveClass(/selected/)
  await expect(page.locator('#filter')).toContainText('兼容弹药 · 42')
  await expect(page.locator('#tree [data-id="99"]')).toBeVisible()
  await expect(ammo).toBeFocused()
})

test('drone/cargo quantities and removal undo separately; cargo enters Host FitInput as quantity stacks', async ({ page }) => {
  await connectTestCatalog(page)
  await page.locator('[data-bay="drone"] .bay-config-empty').click()
  await page.locator('#tree [data-id="123"]').dblclick()
  await expect(page.locator('[data-bay="drone"] [data-type-id="123"]')).toContainText('测试无人机')
  const count = page.getByRole('spinbutton', { name: '测试无人机携带数量' })
  await count.fill('3'); await count.press('Tab')
  const active = page.getByRole('spinbutton', { name: '测试无人机出动数量' })
  await active.fill('2'); await active.press('Tab')
  expect((await readState(page)).input.drones).toEqual([{ typeId: 123, index: 0, count: 3, active: 2 }])
  await count.fill('1'); await count.press('Tab')
  await expect(active).toHaveValue('1')
  await page.locator('#undo').click(); await expect(active).toHaveValue('2')
  await page.locator('[data-bay="cargo"] .bay-config-empty').click()
  await page.locator('#tree [data-id="99"]').dblclick()
  const cargo = page.getByRole('spinbutton', { name: '测试弹药携带数量' })
  await cargo.fill('50'); await cargo.press('Tab')
  const state = await readState(page)
  expect(state.fitting.cargo).toEqual([{ typeId: 99, count: 50 }])
  expect(state.input.cargo).toEqual([{ typeId: 99, quantity: 50 }])
  expect(state.input.modules).toEqual([])
  await page.getByRole('button', { name: '移除测试弹药' }).click()
  await expect(cargo).not.toBeVisible()
  await page.locator('#undo').click(); await expect(cargo).toHaveValue('50')
  await page.locator('#save-fit').click()
  await expect(page.locator('#message')).toContainText('装备及库存仅保留于本窗口')
  page.once('dialog', dialog => dialog.accept()) // Explicit browser reload discard; fitting is window-only.
  await page.reload(); expect((await readState(page)).input.drones).toEqual([])
})

for (const index of [0, 1]) {
  test(`duplicate cargo removal targets row ${index} without a preceding edit`, async ({ page }) => {
    await connectTestCatalog(page)
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      workbench.fitting.cargo = [{ typeId: 99, count: 2 }, { typeId: 99, count: 7 }]
    })
    const rows = page.locator('[data-bay="cargo"] .bay-config-item')
    await expect(rows).toHaveCount(2)
    await rows.nth(index).getByRole('button', { name: '移除测试弹药' }).click()
    await expect(rows).toHaveCount(1)
    expect((await readState(page)).input.cargo).toEqual([{ typeId: 99, quantity: [2, 7][1 - index] }])
    await page.locator('#undo').click()
    expect((await readState(page)).input.cargo).toEqual([{ typeId: 99, quantity: 2 }, { typeId: 99, quantity: 7 }])
    await page.locator('#redo').click()
    expect((await readState(page)).input.cargo).toEqual([{ typeId: 99, quantity: [2, 7][1 - index] }])
  })

  test(`duplicate cargo row ${index} edits and removes independently through the UI and undo/redo`, async ({ page }) => {
    await connectTestCatalog(page)
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      // Synthetic ordered stacks of the same item, as permitted by saved FitInput.
      workbench.fitting.cargo = [{ typeId: 99, count: 2 }, { typeId: 99, count: 7 }]
    })
    const rows = page.locator('[data-bay="cargo"] .bay-config-item')
    await expect(rows).toHaveCount(2)
    const quantity = rows.nth(index).getByRole('spinbutton',{name:'测试弹药携带数量'})
    await quantity.fill('9'); await quantity.press('Tab')
    const edited = [2, 7]; edited[index] = 9
    expect((await readState(page)).input.cargo).toEqual(edited.map(quantity => ({ typeId: 99, quantity })))
    await expect(rows.nth(1 - index).getByRole('spinbutton')).toHaveValue(String([2, 7][1 - index]))
    await page.locator('#undo').click()
    expect((await readState(page)).input.cargo).toEqual([{ typeId: 99, quantity: 2 }, { typeId: 99, quantity: 7 }])
    await page.locator('#redo').click()
    await expect(quantity).toHaveValue('9')
    await rows.nth(index).getByRole('button',{name:'移除测试弹药'}).click()
    await expect(rows).toHaveCount(1)
    expect((await readState(page)).input.cargo).toEqual([{ typeId: 99, quantity: [2, 7][1 - index] }])
    await page.locator('#undo').click()
    expect((await readState(page)).input.cargo).toEqual(edited.map(quantity => ({ typeId: 99, quantity })))
    await page.locator('#redo').click(); await expect(rows).toHaveCount(1)
    await page.locator('#undo').click(); await page.locator('#undo').click()
    const restored = await readState(page)
    expect(restored.input.cargo).toEqual([{ typeId: 99, quantity: 2 }, { typeId: 99, quantity: 7 }])
    expect(restored.input.modules).toEqual([])
    expect(restored.input.drones).toEqual([])
  })
}

test('a rename and temporary library navigation preserve pending installs and separate undo steps', async ({ page }) => {
  await connectTestCatalog(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const rack = workbench.catalogClient.rack
    workbench.catalogClient.rack = async (id: number) => {
      await new Promise<void>(resolve => { (window as unknown as { release: () => void }).release = resolve })
      return rack(id)
    }
  })
  await page.locator('#tree [data-id="42"]').dblclick()
  await page.getByRole('button', { name: '编辑装配名称' }).click()
  await page.getByRole('textbox', { name: '装配名称', exact: true }).fill('Later edit')
  await page.getByRole('textbox', { name: '装配名称', exact: true }).press('Enter')
  await page.evaluate(() => (window as unknown as { release: () => void }).release())
  await expect(slot(page).locator('.module')).toContainText('测试装备')
  expect((await readState(page)).input.modules).toEqual([{ rack: 'high', index: 0, typeId: 42, state: 'online' }])
  await expect(page.locator('#editor-page h1')).toHaveText('Later edit')
  await page.locator('#tree [data-id="42"]').dblclick()
  await page.getByRole('link', { name: '← 装配库', exact: true }).click()
  await expect(page.locator('#editor-page')).not.toBeVisible()
  await page.evaluate(() => (window as unknown as { release: () => void }).release())
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  expect((await readState(page)).input.modules).toEqual([
    { rack: 'high', index: 0, typeId: 42, state: 'online' },
    { rack: 'high', index: 1, typeId: 42, state: 'online' },
  ])
  await page.locator('.library-row').click()
  await expect(slot(page, 1).locator('.module')).toContainText('测试装备')
  await expect(page.locator('#message')).not.toContainText('待处理装备编辑已取消')
  expect((await readState(page)).input.modules).toHaveLength(2)
  await page.locator('#undo').click()
  expect((await readState(page)).input.modules).toHaveLength(1)
  await page.locator('#undo').click()
  expect((await readState(page)).input.modules).toEqual([])
  await expect(page.locator('#editor-page h1')).toHaveText('Later edit')
  await page.locator('#undo').click()
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
})

test('quick cargo adds retain requested order with deferred catalog replies and separate undo steps', async ({ page }) => {
  await connectTestCatalog(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const type = workbench.catalogClient.type
    const gates = new Map<number, Promise<void>>()
    const releases: Record<number, () => void> = {}
    for (const id of [42, 99]) gates.set(id, new Promise<void>(resolve => { releases[id] = resolve }))
    ;(window as unknown as { releaseCargo: typeof releases }).releaseCargo = releases
    workbench.catalogClient.type = async (id: number) => { await gates.get(id); return type(id) }
  })
  await page.locator('[data-bay="cargo"] .bay-config-empty').click()
  await page.locator('#tree [data-id="42"]').dblclick()
  await page.locator('#tree [data-id="99"]').dblclick()
  await page.evaluate(() => (window as unknown as { releaseCargo: Record<number, () => void> }).releaseCargo[99]!())
  expect((await readState(page)).fitting.cargo).toEqual([])
  await page.evaluate(() => (window as unknown as { releaseCargo: Record<number, () => void> }).releaseCargo[42]!())
  await expect(page.locator('[data-bay="cargo"] [data-type-id]')).toHaveCount(2)
  expect((await readState(page)).fitting.cargo).toEqual([{ typeId: 42, count: 1 }, { typeId: 99, count: 1 }])
  await page.locator('#undo').click()
  expect((await readState(page)).fitting.cargo).toEqual([{ typeId: 42, count: 1 }])
  await page.locator('#undo').click()
  expect((await readState(page)).fitting.cargo).toEqual([])
})

test('ammo menu outside wheel and resize cancel without edits or stealing focus', async ({ page }) => {
  await connectTestCatalog(page)
  await page.locator('#tree [data-id="42"]').press('Enter')
  const ammo = slot(page).locator('.ammo'), menu = page.getByRole('menu'), search = page.locator('#search')
  await ammo.click()
  await page.locator('#tree [data-id="99"]').press('Enter')
  await expect(ammo).toContainText('测试弹药')
  const snapshot = () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.parse(JSON.stringify({ fit: workbench.fit, fitting: workbench.fitting,
      past: workbench.past, future: workbench.future, dirty: workbench.dirty, revision: workbench.revision,
      selected: workbench.selectedTarget, filter: workbench.catalogFilter,
      inputVersion: workbench.computation.inputVersion,
      local: Object.entries(localStorage), session: Object.entries(sessionStorage) }))
  })
  const before = await snapshot()
  await ammo.press('Shift+F10')
  await menu.dispatchEvent('wheel', { deltaY: 120 })
  await expect(menu).toBeVisible() // Scrolling inside the menu does not cancel it.
  await search.focus()
  await search.dispatchEvent('wheel', { deltaY: 120 })
  await expect(menu).not.toBeVisible()
  await expect(search).toBeFocused() // Outside dismissal must not restore the ammo origin.
  expect(await snapshot()).toEqual(before)

  await ammo.click({ button: 'right' })
  await search.focus()
  await page.setViewportSize({ width: 1420, height: 900 })
  await expect(menu).not.toBeVisible()
  await expect(search).toBeFocused()
  expect(await snapshot()).toEqual(before)

  await ammo.press('Shift+F10')
  await page.keyboard.press('Escape')
  await expect(menu).not.toBeVisible()
  await expect(ammo).toBeFocused() // Explicit keyboard cancellation still restores origin.
  expect(await snapshot()).toEqual(before)
  await ammo.press('Shift+F10')
  await menu.getByRole('menuitem', { name: '卸载弹药', exact: true }).click()
  await expect(ammo).toContainText('弹药槽 · 点击筛选')
  expect((await readState(page)).input.modules).toEqual([{ rack: 'high', index: 0, typeId: 42, state: 'online' }])
  expect((await readState(page)).past).toBe(before.past.length + 1)
  await page.locator('#undo').click()
  expect((await readState(page)).fitting).toEqual(before.fitting)
})
