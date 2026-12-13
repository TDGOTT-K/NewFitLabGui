import { expect, test, type Page } from '@playwright/test'
import type { FitInput, ModuleState } from '../../src/lib/engine/types'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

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

const selectedKeys = (page: Page) => page.locator('.slot.multi-selected').evaluateAll(rows =>
  rows.map(row => row.getAttribute('data-rack') + ':' + row.getAttribute('data-index')))

test('pointer and native keyboard modifiers union rendered ranges without retargeting the catalog', async ({ page }) => {
  await connectTestCatalog(page)
  const high = (index: number) => slot(page, index).locator('.module')
  const mid = page.locator('.slot[data-rack="med"][data-index="1"] .module')
  const menu = page.getByRole('menu'), filter = page.locator('#filter button')
  const snapshot = () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ fit: workbench.snapshot(), dirty: workbench.dirty, past: workbench.past, future: workbench.future,
      revision: workbench.revision, version: workbench.computation.inputVersion, local: { ...localStorage }, session: { ...sessionStorage } })
  })
  const before = await snapshot()
  await high(2).press('Shift+Space')
  expect(await selectedKeys(page)).toEqual(['high:2'])
  await mid.click({ modifiers: ['Control', 'Shift'] })
  expect(await selectedKeys(page)).toEqual(['high:2', 'med:0', 'med:1'])
  await high(0).press('Meta+Shift+Enter')
  expect(await selectedKeys(page)).toEqual(['high:0', 'high:1', 'high:2', 'med:0', 'med:1'])
  await expect(filter).toHaveCount(0)
  await high(1).press('ContextMenu')
  await expect(menu.getByRole('menuitem', { disabled: true })).toHaveCount(6)
  await page.keyboard.press('Escape'); await expect(high(1)).toBeFocused()

  await high(0).click()
  expect(await selectedKeys(page)).toEqual(['high:0'])
  await expect(filter).toContainText('高槽 · 槽位 1')
  await expect(page.locator('#tree [data-id="99"]')).toHaveCount(0)
  const treeItem = await page.locator('#tree [data-id="42"]').elementHandle()
  await high(2).click({ modifiers: ['Control'] })
  await mid.press('Shift+Enter')
  expect(await selectedKeys(page)).toEqual(['high:0', 'high:2', 'med:0', 'med:1'])
  await high(0).click({ modifiers: ['Meta'] })
  await expect(slot(page)).toHaveClass(/\bselected\b/)
  await expect(high(0)).toHaveAttribute('aria-pressed', 'false')
  await high(2).press('Control+Space')
  await high(1).press('Meta+Enter')
  expect(await selectedKeys(page)).toEqual(['high:1', 'med:0', 'med:1'])
  await expect(filter).toContainText('高槽 · 槽位 1')
  expect(await treeItem.evaluate(item => item.isConnected)).toBe(true)
  await high(0).press('Space')
  await expect(filter).toHaveCount(0)
  expect(await selectedKeys(page)).toEqual([])
  await high(2).press('Enter')
  await high(0).click({ modifiers: ['Shift'] })
  expect(await selectedKeys(page)).toEqual(['high:0', 'high:1', 'high:2'])
  await filter.click()
  expect(await selectedKeys(page)).toEqual([])
  expect(await snapshot()).toEqual(before)
})

async function cohortFit(page: Page) {
  await connectTestCatalog(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.modules = [
      { rack: 'high', index: 0, typeId: 42, state: 'online', chargeTypeId: 99 },
      { rack: 'high', index: 1, typeId: 42, state: 'offline', chargeTypeId: 99 },
      { rack: 'high', index: 2, typeId: 42, state: 'active' },
      { rack: 'med', index: 0, typeId: 42, state: 'online', chargeTypeId: 99 },
    ]
  })
  const first = slot(page).locator('.module'), third = slot(page, 2).locator('.module')
  const mid = page.locator('.slot[data-rack="med"][data-index="0"] .module')
  await first.click(); await third.press('Control+Enter'); await mid.click({ modifiers: ['Shift'] })
  return { first, third, mid, ammo: slot(page).locator('.ammo'), menu: page.getByRole('menu') }
}

test('only selected module members open the subset menu; ammo modifiers stay filter-only', async ({ page }) => {
  const { first, third, mid, ammo, menu } = await cohortFit(page)
  const before = await readState(page)
  const keys = ['high:0', 'high:2', 'med:0']
  await slot(page, 1).locator('.module').click({ button: 'right' })
  await expect(menu.getByText('筛选槽位装备')).toBeVisible()
  await page.keyboard.press('Escape')
  await ammo.press('Shift+F10')
  await expect(menu.getByText('筛选兼容弹药')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await selectedKeys(page)).toEqual(keys)
  await ammo.click({ modifiers: ['Shift', 'Control'] })
  await expect(page.locator('#filter')).toContainText('兼容弹药 · 42')
  expect(await selectedKeys(page)).toEqual(keys)
  await mid.press('ContextMenu')
  await expect(menu.locator('.menu-title')).toHaveText(t('zh-CN', 'slots.selectedTitle', { count: 3 }))
  await page.keyboard.press('End'); await expect(menu.getByText('卸载弹药')).toBeFocused()
  await page.keyboard.press('ArrowDown'); await expect(menu.getByText('启用')).toBeFocused()
  await page.keyboard.press('Escape'); await expect(mid).toBeFocused()
  for (const action of ['outside', 'wheel', 'resize']) {
    await third.click({ button: 'right' })
    await expect(menu.locator('.menu-title')).toBeVisible()
    const search = page.locator('#search')
    await search.focus()
    if (action === 'outside') await search.click()
    if (action === 'wheel') await search.dispatchEvent('wheel', { deltaY: 120 })
    if (action === 'resize') await page.setViewportSize({ width: 1420, height: 900 })
    await expect(menu).not.toBeVisible()
    await expect(search).toBeFocused()
  }
  expect(await selectedKeys(page)).toEqual(keys)
  await ammo.press('Meta+Space')
  await expect(page.locator('#filter button')).toHaveCount(0)
  expect(await selectedKeys(page)).toEqual([])
  await first.press('Control+Enter'); await first.press('Shift+F10')
  await expect(menu.getByText('筛选槽位装备')).toBeVisible()
  expect(await readState(page)).toEqual(before)
})

test('batch actions use the shown keys once, independent of the rack and later selection', async ({ page }) => {
  const { first, third, mid, menu } = await cohortFit(page)
  const before = await readState(page), modules: FitInput['modules'] = before.input.modules
  await first.press('Shift+F10')
  await expect(menu.getByText('启用')).toBeEnabled()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.selectedSlots = new Set(['high:1', 'high:2'])
  })
  await menu.getByText('启用').click()
  await expect(menu).not.toBeVisible(); await expect(first).not.toBeFocused()
  await expect(mid.locator('..')).toHaveClass(/state-active/)
  const active = await readState(page)
  expect(active.input.modules).toEqual(modules.map((m, i) => i === 1 ? m : { ...m, state: 'active' }))
  expect(active.past).toBe(before.past + 1)
  await page.locator('#undo').click()
  expect((await readState(page)).fitting).toEqual(before.fitting)
  await page.locator('#redo').click()
  expect((await readState(page)).fitting).toEqual(active.fitting)

  await first.click(); await third.click({ modifiers: ['Meta'] }); await mid.press('Shift+Space')
  await third.click({ button: 'right' })
  await expect(menu.getByText('启用')).toBeDisabled()
  await menu.getByText('卸载弹药').click()
  const unloaded = await readState(page)
  expect(unloaded.input.modules).toEqual(active.input.modules.map((m: FitInput['modules'][number], i: number) => {
    const { chargeTypeId: _charge, ...rest } = m
    return i === 1 ? m : rest
  }))
  expect(unloaded.past).toBe(active.past + 1)
  await first.press('ContextMenu')
  await expect(menu.getByText('卸载弹药')).toBeDisabled()
  await menu.getByText('卸载装备').click()
  const removed = await readState(page)
  expect(removed.input.modules).toEqual([modules[1]])
  expect(removed.past).toBe(unloaded.past + 1)
  await page.locator('#undo').click()
  expect((await readState(page)).fitting).toEqual(unloaded.fitting)
  await page.locator('#undo').click()
  expect((await readState(page)).fitting).toEqual(active.fitting)
})

test('leaving the editor retires selection and a reopened menu, not a previously accepted batch', async ({ page }) => {
  const { first, third, menu } = await cohortFit(page)
  const gate = await page.evaluateHandle(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    workbench.catalogClient.acceptedStates = async () => {
      await pending
      return { status: 'available', value: ['active'] }
    }
    return { release }
  })
  await first.press('Shift+F10')
  await menu.getByText('启用').click()
  await third.press('ContextMenu')
  await expect(menu.locator('.menu-title')).toBeVisible()
  await page.evaluate(() => { location.hash = '#library' })
  await expect(page.locator('#editor-page')).toHaveCount(0)
  await expect(menu).not.toBeVisible()
  await gate.evaluate(gate => gate.release())
  await gate.dispose()
  await expect.poll(async () => (await readState(page)).past).toBe(1)
  await page.locator('.library-row').click()
  await expect(first).toBeVisible()
  expect(await selectedKeys(page)).toEqual([])
  await expect(menu).not.toBeVisible()
  expect((await readState(page)).input.modules.map((m: FitInput['modules'][number]) => m.state))
    .toEqual(['active', 'offline', 'active', 'active'])
})

for (const theme of ['dark', 'light']) test(`selected slot and batch menu styles and localized count (${theme})`, async ({ page }) => {
  const { third, menu } = await cohortFit(page)
  // Compute the public style.css:2,256 declarations in the same browser so
  // color-mix serialization does not depend on a hand-rounded RGB value.
  const expected = await page.evaluate(async light => {
    const path = '/src/lib/theme.svelte.ts', { theme } = await import(/* @vite-ignore */ path)
    if (theme.light !== light) theme.toggle()
    const probe = document.createElement('div')
    const accent = light ? 'rgb(23, 109, 120)' : 'rgb(134, 203, 208)'
    const panel = light ? 'rgb(241, 245, 246)' : 'rgb(17, 26, 34)'
    probe.style.background = 'color-mix(in srgb, ' + accent + ' 8%, ' + panel + ')'
    probe.style.boxShadow = 'inset 3px 0 ' + accent
    document.body.append(probe)
    const { backgroundColor, boxShadow } = getComputedStyle(probe)
    probe.remove()
    return { backgroundColor, boxShadow, panel }
  }, theme === 'light')
  await expect(slot(page, 2)).toHaveCSS('box-shadow', expected.boxShadow)
  await expect(slot(page, 2)).toHaveCSS('background-color', expected.backgroundColor)
  await third.press('Shift+F10')
  await expect(menu).toHaveCSS('width', '250px')
  await expect(menu).toHaveCSS('background-color', expected.panel)
  await expect(menu.locator('.menu-title')).toHaveCSS('padding', '7px 9px 10px')
  for (const locale of Object.keys(languages) as Language[]) {
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
      language.set(locale)
    }, locale)
    await expect(menu.locator('.menu-title')).toHaveText(t(locale, 'slots.selectedTitle', { count: 3 }))
    await expect(menu.getByRole('menuitem')).toHaveText([
      t(locale, 'slots.rackEnable'), t(locale, 'slots.rackDisable'), t(locale, 'slots.offline'),
      t(locale, 'slots.overload'), t(locale, 'slots.removeRack'), t(locale, 'slots.removeAmmo'),
    ])
  }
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
  await expect(slot(page, 1)).toHaveClass(/(?:^|\s)selected(?:\s|$)/)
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
