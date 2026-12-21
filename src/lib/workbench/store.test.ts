import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Availability, CatalogClient, CatalogItem, FittingLayout } from '../catalog/types'
import type { ModuleState, Rack } from '../engine/types'
import { exampleFits } from '../library/model'
import { metadata } from './drafts'
import { WorkbenchStore, fittingFailure, renderWorkbenchNotice, type WorkbenchNotice } from './store.svelte'
import { HostClientError } from '../engine/host-contract'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import { renderMessage, type Message } from '../i18n/keyed/messages'
import { languages, type Language } from '../i18n/languages'
import codes from '../share/fixtures.json'
import { decodeFitCodes, evaluationLimit } from '../share/codec'

const available = <T>(value: T): Availability<T> => ({ status: 'available', value })
const item = (typeId: number) => available<CatalogItem>({ typeId, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] })
const catalog: CatalogClient = {
  search: async () => ({ items: [], source: 'engine' }),
  type: async typeId => item(typeId),
  rack: async () => available<Rack>('med'),
  charges: async () => available([99]),
  requirements: async () => available([]),
  layout: async () => available<FittingLayout>({ source: 'engine', racks: { high: 0, med: 3, low: 0, rig: 0, sub: 0 } }),
  states: async () => available<ModuleState[]>(['offline', 'online', 'active']),
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const cargo = (typeId: number) => ({ typeId, gesture: 'keyboard' as const, target: { bay: 'cargo' as const } })
const moduleRequest = (typeId = 42) => ({ typeId, gesture: 'keyboard' as const, target: null })
function delayedCatalog(store: WorkbenchStore) {
  const first = deferred<Availability<CatalogItem>>()
  const second = deferred<Availability<CatalogItem>>()
  const type = vi.fn((typeId: number) => typeId === 42 ? first.promise : second.promise)
  store.catalogClient = { ...catalog, type }
  return { first, second, type }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); Object.defineProperty(personalLibrary, 'bridge', { value: undefined, configurable: true }) })

it('retires the visible application target immediately without mutating the retained fit or publishing a late reply', async () => {
  const store = new WorkbenchStore(), pending = deferred<import('../engine/derived-contract').TurretApplication>()
  const target = { signatureRadiusMeters: 10, rangeMeters: 7, angularSpeedRadPerSecond: 0, speedMetersPerSecond: 0 }
  const { syntheticTurret } = await import('../engine/derived.synthetic')
  const { decodeTurretApplication } = await import('../engine/derived-contract')
  const before = JSON.stringify({ snapshot: store.snapshot(), history: store.past, future: store.future, revision: store.revision, dirty: store.dirty })
  store.applicationTarget = target
  const publishing = store.derived.updateApplication({ input: { ...store.input, modules: [{ rack: 'high', index: 0, typeId: 1, state: 'active' }] },
    client: { evaluateFit: vi.fn(), turretApplication: () => pending.promise }, modulePath: 'high:0', target })
  expect(store.derived.application.turret.status).toBe('pending')
  store.clearApplicationTarget()
  expect(store.applicationTarget).toBeNull()
  expect(store.derived.application.turret).toEqual({ status: 'unavailable', value: null })
  pending.resolve(decodeTurretApplication(syntheticTurret)); await publishing
  expect(store.derived.application.turret).toEqual({ status: 'unavailable', value: null })
  store.clearApplicationTarget()
  expect(JSON.stringify({ snapshot: store.snapshot(), history: store.past, future: store.future, revision: store.revision, dirty: store.dirty })).toBe(before)
})

describe('keyed title seam', () => {
  it('rejects raw strings at the notice, nested notice, edit and commit type boundaries without invoking edits', () => {
    expectTypeOf<string>().not.toMatchTypeOf<WorkbenchNotice>()
    expectTypeOf<{ kind: 'cancelled'; notice: string }>().not.toMatchTypeOf<WorkbenchNotice>()
    expectTypeOf<string>().not.toMatchTypeOf<Parameters<WorkbenchStore['edit']>[1]>()
    expectTypeOf<string>().not.toMatchTypeOf<Parameters<WorkbenchStore['commit']>[1]>()
  })

  it('keeps workbench notice rendering independent of the legacy translator', () => {
    const source = readFileSync(new URL('./store.svelte.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('../i18n/translator')
    expect(source).not.toMatch(/\btranslateFor\b/)
  })

  it('renders retained and recursively nested descriptors exactly in seven locales without changing data or making requests', () => {
    const read = vi.fn(() => null), write = vi.fn(), evaluate = vi.fn(), type = vi.fn(catalog.type)
    vi.stubGlobal('localStorage', { getItem: read, setItem: write })
    const store = new WorkbenchStore()
    store.catalogClient = { ...catalog, type }
    store.engineClient = { evaluateFit: evaluate }
    const opaque = '保存 {count} · $& <b>opaquê</b>'
    store.edit({ name: opaque, notes: opaque, tags: [opaque] }, { key: 'workbenchTitle.nameChanged', params: {} })
    const diagnostic = fittingFailure(new HostClientError('private/path', 'private stderr {name}', { secret: 'private' }))
    const rejected: WorkbenchNotice = { kind: 'rejected', typeId: 42, diagnostic }
    const cancelled: WorkbenchNotice = { kind: 'cancelled', notice: { kind: 'cancelled', notice: rejected } }
    const parameterized = { key: 'workbenchTitle.switchPilot', params: { name: opaque } } satisfies Message
    const before = () => JSON.stringify({ snapshot: store.snapshot(), input: store.input, past: store.past,
      future: store.future, message: store.message, save: store.saveLabel, evaluation: store.evaluation, revision: store.revision })
    const retained = before(), reads = read.mock.calls.length, writes = write.mock.calls.length
    const descriptors = JSON.stringify({ rejected, cancelled, parameterized })
    for (const locale of Object.keys(languages) as Language[]) {
      expect(renderWorkbenchNotice(locale, store.message)).toBe(renderMessage(locale, { key: 'workbenchTitle.nameChanged', params: {} }))
      expect(renderWorkbenchNotice(locale, parameterized)).toBe(renderMessage(locale, parameterized))
      expect(renderWorkbenchNotice(locale, parameterized)).toContain(opaque)
      const rejection = renderMessage(locale, { key: 'fitting.rejected', params: { typeId: 42, diagnostic: renderMessage(locale, diagnostic) } })
      expect(renderWorkbenchNotice(locale, rejected)).toBe(rejection)
      const once = renderMessage(locale, { key: 'fitting.cancelledNotice', params: { message: rejection } })
      expect(renderWorkbenchNotice(locale, cancelled)).toBe(renderMessage(locale, { key: 'fitting.cancelledNotice', params: { message: once } }))
      expect(renderWorkbenchNotice(locale, cancelled)).not.toMatch(/private|stderr|secret|\{name\}/)
      expect(before()).toBe(retained)
    }
    expect(JSON.stringify({ rejected, cancelled, parameterized })).toBe(descriptors)
    expect(read).toHaveBeenCalledTimes(reads); expect(write).toHaveBeenCalledTimes(writes)
    expect(type).not.toHaveBeenCalled(); expect(evaluate).not.toHaveBeenCalled()
  })

  it('retains typed metadata notices and every draft indicator without changing opaque data during rendering', async () => {
    const write = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: write })
    const store = new WorkbenchStore()
    const indicators: Message[] = [store.saveLabel]
    for (const key of ['workbenchTitle.nameChanged', 'workbenchTitle.tagsChanged', 'workbenchTitle.notesChanged'] as const) {
      const notice = { key, params: {} } satisfies Message
      store.edit({ name: '设置 <b>{name} $&</b>', tags: [key, 'タグ'], notes: key }, notice)
      expect(store.message).toEqual(notice)
      const before = JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, input: store.input })
      const writes = write.mock.calls.length
      for (const locale of Object.keys(languages) as Language[]) expect(renderMessage(locale, notice)).not.toBe(key)
      expect(JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, input: store.input })).toBe(before)
      expect(write).toHaveBeenCalledTimes(writes)
    }
    indicators.push(store.saveLabel)
    store.retain(true); indicators.push(store.saveLabel)
    expect(renderWorkbenchNotice('zh-CN', store.message)).toBe('GUI 草稿已保存，不会修改固定样例或个人存档')
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('blocked') } })
    store.retain(true); indicators.push(store.saveLabel)
    expect(renderWorkbenchNotice('zh-CN', store.message)).toBe('GUI 草稿存储失败，请勿关闭窗口')
    const share = await decodeFitCodes(codes.evf2)
    store.importShare(share); indicators.push(store.saveLabel)
    expect(store.fitting.share).toEqual(share)
    expect(indicators.map(message => message.key)).toEqual(['workbenchTitle.draft', 'workbenchTitle.retainedDraft',
      'workbenchTitle.savedDraft', 'workbenchTitle.failedDraft', 'workbenchTitle.importedDraft'])
    for (const locale of Object.keys(languages) as Language[]) {
      for (const message of indicators) expect(renderMessage(locale, message)).not.toBe(message.key)
    }
    store.retain(true)
    expect(renderWorkbenchNotice('zh-CN', store.message)).toBe('导入草稿及全部便携字段仅保留于本窗口；请勿关闭，不写入存档')
  })

  it('accepts typed notices during queued edits and retains cancellation/footer behavior', async () => {
    const store = new WorkbenchStore(), original = store.fit.name
    const { first, type } = delayedCatalog(store)
    const pending = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    store.edit({ ...metadata(store.fit), name: 'Opaque {name}' }, { key: 'workbenchTitle.nameChanged', params: {} })
    expect(store.message).toEqual({ key: 'workbenchTitle.nameChanged', params: {} })
    store.undo(); await pending
    expect(store.fit.name).toBe(original)
    expect(renderWorkbenchNotice('zh-CN', store.message)).toBe('已撤销编辑 · 待处理装备编辑已取消')
    first.reject(new Error('late'))
    await Promise.resolve(); await Promise.resolve()
    expect(renderWorkbenchNotice('zh-CN', store.message)).toBe('已撤销编辑 · 待处理装备编辑已取消')
    store.redo()
    expect(store.fit.name).toBe('Opaque {name}')
    expect(store.input.modules).toEqual([])
  })
})

describe('static hull modes (synthetic renderer adapter only)', () => {
  type Editor = NonNullable<WorkbenchStore['modeEditor']>
  // A private in-memory fixture projection. Neither Host nor the desktop
  // validator accepts this; no production client or saved file is used.
  type FixtureInput = Parameters<Editor['read']>[0] & { fixtureChoice?: number | null }
  const signal = () => new AbortController().signal
  const connected = () => true
  function setup() {
    Object.defineProperty(personalLibrary, 'bridge', { value: {}, configurable: true })
    const save = vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
    vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    store.engineClient = { evaluateFit: vi.fn() }
    const admit = vi.fn<Editor['admit']>().mockResolvedValue(true)
    const editor: Editor = {
      catalog, engine: store.engineClient, admit,
      discover: async hullTypeId => ({ hullTypeId, candidates: [
        { typeId: 71, labels: { en: 'Same' } }, { typeId: 45, labels: { en: 'Same' } },
      ] }),
      read: (input: FixtureInput) => input.fixtureChoice,
      write(input: FixtureInput, value) {
        if (value === undefined) delete input.fixtureChoice
        else input.fixtureChoice = value
      },
    }
    store.modeEditor = editor
    return { store, editor, admit, save }
  }

  it('hides undeclared, wrong-hull, malformed, duplicate or untranslated choices and ignores retired discovery', async () => {
    const { store, editor, admit, save } = setup()
    const before = store.snapshot()
    store.modeEditor = null
    expect(await store.tacticalModes('en', signal())).toBeNull()
    store.modeEditor = editor
    const hullTypeId = store.fit.shipId, candidate = { typeId: 71, labels: { en: 'Name' } }
    for (const candidates of [[], [candidate, candidate], [{ ...candidate, typeId: 1.5 }],
      [{ ...candidate, labels: { en: ' ' } }], [{ ...candidate, labels: { de: 'Name' } }]]) {
      editor.discover = async () => ({ hullTypeId, candidates })
      expect(await store.tacticalModes('en', signal())).toBeNull()
    }
    editor.discover = async () => ({ hullTypeId: hullTypeId + 1, candidates: [candidate] })
    expect(await store.tacticalModes('en', signal())).toBeNull()
    const late = deferred<Awaited<ReturnType<Editor['discover']>>>()
    editor.discover = () => late.promise
    const pending = store.tacticalModes('en', signal())
    store.catalogClient = { ...catalog }
    late.resolve({ hullTypeId, candidates: [candidate] })
    expect(await pending).toBeNull()
    expect(store.snapshot()).toEqual(before)
    expect(store.dirty).toBe(false)
    expect(admit).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('retires both a late discovery error and the old chooser on a same-ID reopen', async () => {
    const { store, editor, save, admit } = setup()
    await store.newPersonal(587)
    await store.savePersonal()
    const modes = (await store.tacticalModes('en', signal()))!
    const late = deferred<Awaited<ReturnType<Editor['discover']>>>()
    editor.discover = () => late.promise
    const pending = store.tacticalModes('en', signal())
    await store.openPersonal(save.mock.calls[0]![0])
    const message = store.message
    late.reject(new Error('retired lookup'))
    expect(await pending).toBeNull()
    expect(await modes.choose(71, signal(), connected)).toBe(false)
    expect(store.message).toBe(message)
    expect(admit).not.toHaveBeenCalled()
    expect(store.dirty).toBe(false)
  })

  it('rejects a detached projection that changes equipment before admission', async () => {
    const { store, editor, save, admit } = setup()
    const write = editor.write
    editor.write = (input, value) => {
      write(input, value)
      input.modules.push({ rack: 'sub', typeId: 90, index: 1, state: 'online' })
    }
    const before = store.snapshot()
    const modes = (await store.tacticalModes('en', signal()))!
    expect(await modes.choose(71, signal(), connected)).toBe(false)
    expect(store.snapshot()).toEqual(before)
    expect(store.dirty).toBe(false)
    expect(store.past).toHaveLength(0)
    expect(admit).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('retains the whole draft, queues one change per distinct ID, and round-trips absent, value and null on explicit Save', async () => {
    const { store, editor, admit, save } = setup()
    await store.newPersonal(587)
    store.fit.notes = 'Keep'
    store.fit.characterId = 'local'
    store.fitting.input.modules = [{ rack: 'sub', index: 3, typeId: 8, state: 'online' },
      { rack: 'high', index: 1, typeId: 42, chargeTypeId: 99, state: 'active' }]
    store.fitting.input.skills.levels[2] = 4
    store.fitting.cargo = [{ typeId: 99, count: 12 }]
    store.fitting.drones = [{ typeId: 6, index: 0, count: 2, active: 1 }]
    store.fitting.appliedPlan = { plan: { id: 'local', name: 'Plan', items: [] }, customized: false }
    const before = store.snapshot()
    for (const value of [undefined, 45, null]) {
      const modes = (await store.tacticalModes('en', signal()))!
      const count = save.mock.calls.length
      if (value !== undefined) {
        expect(await modes.choose(value, signal(), connected)).toBe(true)
        expect(store.past).toHaveLength(1)
        expect(store.dirty).toBe(true)
        const changed = store.snapshot()
        store.undo()
        expect(editor.read(store.input)).toBe(value === 45 ? undefined : 45)
        store.redo()
        expect(store.snapshot()).toEqual(changed)
      }
      expect(await modes.choose(value ?? null, signal(), connected)).toBe(false)
      expect(await modes.choose(999, signal(), connected)).toBe(false)
      expect(save).toHaveBeenCalledTimes(count)
      expect(await store.savePersonal()).toBe(true)
      expect(await store.openPersonal(save.mock.calls[count]![0])).toBe(true)
      const actual = store.snapshot()
      expect(editor.read(actual.fitting.input)).toBe(value)
      editor.write(actual.fitting.input, undefined)
      expect(actual).toEqual(before)
      expect(store.dirty).toBe(false)
    }
    expect(admit).toHaveBeenCalledTimes(2)
    expect(admit.mock.calls[0]![0]).toMatchObject({ fixtureChoice: 45, cargo: [{ typeId: 99, quantity: 12 }] })
  })

  it.each([undefined, null, 999])('keeps unknown selections opaque and retains an immutable import with mode %s', async value => {
    const { store, editor, admit, save } = setup()
    editor.write(store.fitting.input, 999)
    const modes = (await store.tacticalModes('en', signal()))!
    expect(modes.selected()).toBeUndefined()
    expect(await modes.choose(null, signal(), connected)).toBe(false)
    expect(editor.read(store.input)).toBe(999)
    editor.write(store.fitting.input, undefined)
    const share = { format: 'EVF4' as const, hullTypeId: 587, name: 'Imported', notes: '', tags: [], pilot: '',
      ...(value === undefined ? { crystals: [{ typeId: 42, quantity: 3 }] } : { options: { tacticalModeTypeId: value } }),
      slots: [], drones: [] }
    await store.importShare(share)
    expect(await store.tacticalModes('en', signal())).toBeNull()
    expect(await modes.choose(45, signal(), connected)).toBe(false)
    expect(store.fitting.share).toStrictEqual(share)
    expect(evaluationLimit(store.snapshot().fitting.share!)?.key).toBe('share.limitUnsupported')
    expect(admit).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(await store.savePersonal()).toBe(true)
    expect(await store.openPersonal(save.mock.calls[0]![0])).toBe(true)
    expect(store.snapshot().fitting.share).toStrictEqual(share)
  })

  it.each(['reject', 'error', 'hull', 'deleted', 'engine', 'catalog', 'disconnected', 'abort', 'undo', 'success'])(
    'publishes deferred admission only to its live owner: %s', async outcome => {
      const { store, admit, save } = setup()
      const gate = deferred<boolean>(), owner = new AbortController()
      admit.mockImplementationOnce(input => { input.modules.length = 0; return gate.promise })
      store.fitting.input.modules = [{ rack: 'med', index: 2, typeId: 44, state: 'online' }]
      const modes = (await store.tacticalModes('en', signal()))!
      let attached = true
      const change = modes.choose(71, owner.signal, () => attached)
      await vi.waitFor(() => expect(admit).toHaveBeenCalledOnce())
      if (outcome === 'hull') store.fitting.input.hullTypeId++
      if (outcome === 'deleted') store.editorDeleted = true
      if (outcome === 'engine') store.engineClient = { evaluateFit: vi.fn() }
      if (outcome === 'catalog') store.catalogClient = { ...catalog }
      if (outcome === 'disconnected') attached = false
      if (outcome === 'abort') owner.abort()
      if (outcome === 'undo') store.undo()
      const before = store.snapshot()
      if (outcome === 'error') gate.reject(new Error('private'))
      else gate.resolve(outcome !== 'reject')
      expect(await change).toBe(outcome === 'success')
      if (outcome === 'success') {
        owner.abort()
        expect(modes.selected()?.typeId).toBe(71)
        expect(store.past).toHaveLength(1)
        store.undo()
      }
      expect(store.snapshot()).toEqual(before)
      expect(store.past).toHaveLength(0)
      expect(save).not.toHaveBeenCalled()
      expect(JSON.stringify(store.message)).not.toContain('private')
    })
})

describe('complete personal saves and edit ordering', () => {
  function desktop() {
    Object.defineProperty(personalLibrary, 'bridge', { value: {}, configurable: true })
    vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
    return vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
  }
  it('waits for pending equipment edits and captures a concurrent rename in the full saved request', async () => {
    const save = desktop(), store = new WorkbenchStore()
    store.newPersonal(587)
    const { first, type } = delayedCatalog(store)
    const edit = store.requestEquipmentEdit(cargo(42))
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    const saving = store.savePersonal()
    store.edit({ ...metadata(store.fit), name: 'Concurrent rename' }, { key: 'workbenchTitle.nameChanged', params: {} })
    expect(save).not.toHaveBeenCalled()
    first.resolve(item(42)); await edit
    expect(await saving).toBe(true)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Concurrent rename', request: expect.objectContaining({
      schemaVersion: 'fit-eval-v1', hullTypeId: 587, cargo: [{ typeId: 42, quantity: 1 }],
    }) }))
  })
  it('keeps a later edit visibly unsaved while an atomic write is pending', async () => {
    const save = desktop(), written = deferred<boolean>(), store = new WorkbenchStore()
    store.newPersonal(587)
    save.mockReturnValue(written.promise)
    const saving = store.savePersonal()
    store.edit({ ...metadata(store.fit), name: 'After write started' }, { key: 'workbenchTitle.nameChanged', params: {} })
    written.resolve(true); await saving
    expect(store.personalStatus).toEqual({ key: 'personal.unsaved', params: {} })
    expect(store.fit.name).toBe('After write started')
  })
  it('does not save the wrong fit after switching with an outstanding lookup, and surfaces cancellation', async () => {
    const save = desktop(), store = new WorkbenchStore()
    store.newPersonal(587)
    const { first, type } = delayedCatalog(store)
    const edit = store.requestEquipmentEdit(cargo(42))
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    const saving = store.savePersonal()
    store.newPersonal(588)
    expect(store.transition).not.toBeNull()
    await store.resolveTransition('discard')
    expect(store.message).toEqual({ key: 'personal.cancelled', params: {} })
    expect(await saving).toBe(false)
    first.resolve(item(42)); await edit
    expect(save).not.toHaveBeenCalled()
    expect(store.input.cargo).toEqual([])
  })
  it('preserves an explicit unsupported module state when opening a persisted fit', () => {
    desktop()
    const store = new WorkbenchStore()
    const fit: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Imported explicit state', tags: [], notes: '', characterName: '',
      request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [{ rack: 'low', index: 0, typeId: 2048, state: 'active' }],
        drones: [], implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} }, cargo: null } }
    store.openPersonal(fit)
    expect(personalLibrary.select).toHaveBeenCalledWith(fit.id)
    expect(store.input.modules).toEqual(fit.request.modules)
    expect(store.input.cargo).toBeNull()
  })
  it('keeps undo/redo inside a saved sample copy and inside an independent duplicate', async () => {
    desktop()
    const store = new WorkbenchStore()
    const sourceId = store.fit.id
    store.edit({ ...metadata(store.fit), name: 'Personal copy' }, { key: 'workbenchTitle.nameChanged', params: {} })
    await store.savePersonal()
    const personalId = store.fit.id
    expect(personalId).not.toBe(sourceId)
    store.undo(); expect(store.fit.id).toBe(personalId)
    store.redo(); expect(store.fit.id).toBe(personalId)
    expect(store.fit.name).toBe('Personal copy')
    await store.savePersonal(true)
    const duplicateId = store.fit.id
    expect(duplicateId).not.toBe(personalId)
    store.undo(); expect(store.fit.id).toBe(duplicateId)
    store.redo(); expect(store.fit.id).toBe(duplicateId)
  })
})

describe('ordered workbench edits', () => {
  it('renders retained pending, rejection and mixed cancellation notices in every locale without edits, evaluation or storage writes', async () => {
    const write = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: write })
    const store = new WorkbenchStore(), evaluate = vi.fn()
    store.engineClient = { evaluateFit: evaluate }
    const { first, type } = delayedCatalog(store)
    const edit = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalledTimes(1))
    const pending: typeof store.message = JSON.parse(JSON.stringify(store.message))
    const before = JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, input: store.input })
    const writes = write.mock.calls.length
    for (const locale of Object.keys(languages) as Language[]) {
      expect(renderWorkbenchNotice(locale, pending)).toContain('42')
      expect(renderWorkbenchNotice(locale, pending)).not.toContain('fitting.pending')
    }
    expect(type).toHaveBeenCalledTimes(1); expect(evaluate).not.toHaveBeenCalled()
    expect(write).toHaveBeenCalledTimes(writes)
    expect(JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, input: store.input })).toBe(before)
    first.reject(new Error('private provider path {name}')); await edit
    expect(store.message).toEqual({ kind: 'rejected', typeId: 42, diagnostic: { key: 'fitting.queryFailed', params: {} } })
    const rejected: typeof store.message = JSON.parse(JSON.stringify(store.message))
    for (const locale of Object.keys(languages) as Language[]) expect(renderWorkbenchNotice(locale, rejected)).not.toMatch(/private|provider|\{name\}/)
    expect(JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, input: store.input })).toBe(before)
    const old = delayedCatalog(store), outstanding = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(old.type).toHaveBeenCalledTimes(1))
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('private storage') } })
    store.open({ ...exampleFits[0]!, id: 'another-fixture' })
    await store.resolveTransition('discard'); await outstanding
    expect(store.message).toEqual({ kind: 'cancelled', notice: { key: 'fitting.storageFailed', params: {} } })
    const mixed = JSON.stringify(store.message), snapshot = JSON.stringify(store.snapshot())
    for (const locale of Object.keys(languages) as Language[]) {
      expect(renderWorkbenchNotice(locale, store.message)).not.toMatch(/private|fitting\./)
      expect(renderWorkbenchNotice(locale, store.message)).not.toBe(renderWorkbenchNotice(locale, { key: 'fitting.storageFailed', params: {} }))
    }
    expect(JSON.stringify(store.message)).toBe(mixed); expect(JSON.stringify(store.snapshot())).toBe(snapshot)
    old.first.resolve(item(42)); await Promise.resolve(); await Promise.resolve()
    expect(JSON.stringify(store.message)).toBe(mixed)
  })

  it.each([
    ['ENGINE_START', 'fitting.engineStart'], ['ENGINE_EXIT', 'fitting.engineDisconnected'],
    ['ENGINE_EOF', 'fitting.engineDisconnected'], ['ENGINE_CLOSED', 'fitting.engineDisconnected'],
    ['ENGINE_TIMEOUT', 'fitting.engineTimeout'], ['ENGINE_PROTOCOL', 'fitting.engineInvalid'],
    ['ENGINE_SCHEMA', 'fitting.engineInvalid'], [-32602, 'fitting.engineRejected'],
    ['private/path', 'fitting.engineConnectionFailed'],
  ])('retains only safe Host code %s without provider/process text', (code, key) => {
    const diagnostic = fittingFailure(new HostClientError(code, 'private stderr {name}', { secret: 'private' }))
    expect(diagnostic).toEqual({ key, params: { code: code === 'private/path' ? 'ENGINE_FAILURE' : String(code) } })
    for (const locale of Object.keys(languages) as Language[]) expect(renderMessage(locale, diagnostic)).not.toMatch(/private|stderr|secret|\{name\}/)
    expect(fittingFailure(new Error('arbitrary'))).toEqual({ key: 'fitting.queryFailed', params: {} })
    expect(fittingFailure('arbitrary')).toEqual({ key: 'fitting.queryFailed', params: {} })
  })
  it('keeps two overlapping cargo adds in request order even when the second metadata is ready first; undo/redo steps separately', async () => {
    const store = new WorkbenchStore()
    const { first, second, type } = delayedCatalog(store)
    const one = store.requestEquipmentEdit(cargo(42))
    const two = store.requestEquipmentEdit(cargo(43))
    await vi.waitFor(() => expect(type).toHaveBeenCalledWith(42))
    expect(type).not.toHaveBeenCalledWith(43)
    second.resolve(item(43))
    expect(store.fitting.cargo).toEqual([])
    first.resolve(item(42))
    await Promise.all([one, two])
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 1 }, { typeId: 43, count: 1 }])
    expect(store.past).toHaveLength(2)
    store.undo()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 1 }])
    store.undo()
    expect(store.fitting.cargo).toEqual([])
    store.redo(); store.redo()
    expect(store.fitting.cargo.map(entry => entry.typeId)).toEqual([42, 43])
  })

  it('retains a rename during a pending install and undoes each committed edit independently', async () => {
    const store = new WorkbenchStore(), originalName = store.fit.name
    const { first, type } = delayedCatalog(store)
    const install = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    store.edit({ ...metadata(store.fit), name: 'Renamed' }, { key: 'workbenchTitle.nameChanged', params: {} })
    first.resolve(item(42)); await install
    expect(store.fit.name).toBe('Renamed')
    expect(store.fitting.input.modules).toEqual([{ typeId: 42, rack: 'med', index: 0, state: 'online' }])
    store.undo()
    expect(store.fit.name).toBe('Renamed')
    expect(store.fitting.input.modules).toEqual([])
    store.undo()
    expect(store.fit.name).toBe(originalName)
  })

  it('applies a rack state change after a pending install, including the newly installed module, as one undo step', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(moduleRequest(41))
    const { first, type } = delayedCatalog(store)
    const install = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    const rack = store.setRackState('med', 'active')
    first.resolve(item(42)); await Promise.all([install, rack])
    expect(store.fitting.input.modules.map(module => [module.typeId, module.state])).toEqual([[41, 'active'], [42, 'active']])
    store.undo()
    expect(store.fitting.input.modules.map(module => module.state)).toEqual(['online', 'online'])
    store.undo()
    expect(store.fitting.input.modules.map(module => module.typeId)).toEqual([41])
  })

  it('queues removals behind module-state lookups and keeps their history separate', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(moduleRequest())
    const states = deferred<Availability<ModuleState[]>>()
    const lookup = vi.fn(() => states.promise)
    store.catalogClient = { ...catalog, states: lookup }
    const state = store.setModuleState(store.fitting.input.modules[0]!, 'active')
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled())
    store.removeEquipment({ rack: 'med', index: 0 })
    states.resolve(available(['online', 'active'])); await state
    await vi.waitFor(() => expect(store.fitting.input.modules).toEqual([]))
    store.undo()
    expect(store.fitting.input.modules[0]?.state).toBe('active')
    store.undo()
    expect(store.fitting.input.modules[0]?.state).toBe('online')
  })

  it('applies a quantity edit to the latest inventory after a pending add', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(cargo(42))
    const { first, type } = delayedCatalog(store)
    const add = store.requestEquipmentEdit(cargo(42))
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    store.editInventory('cargo', { index: 0 }, 7)
    first.resolve(item(42)); await add
    await vi.waitFor(() => expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 7 }]))
    store.undo()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 2 }])
    store.undo()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 1 }])
  })

  it('captures a queued install target at request time, not when selection later changes', async () => {
    const store = new WorkbenchStore()
    const { first, second } = delayedCatalog(store)
    const add = store.requestEquipmentEdit(cargo(42))
    store.selectedTarget = { rack: 'med', index: 1 }
    const install = store.requestEquipmentEdit(moduleRequest(43))
    store.selectedTarget = { rack: 'med', index: 2 }
    first.resolve(item(42)); second.resolve(item(43))
    await Promise.all([add, install])
    expect(store.fitting.input.modules[0]?.index).toBe(1)
  })

  it('reports a failed lookup and continues the queue without adding a failed undo step', async () => {
    const store = new WorkbenchStore()
    const { first, second, type } = delayedCatalog(store)
    const one = store.requestEquipmentEdit(cargo(42))
    const two = store.requestEquipmentEdit(cargo(43))
    await vi.waitFor(() => expect(type).toHaveBeenCalledWith(42))
    first.reject(new Error('目录失败；装配未修改'))
    await one
    expect(renderWorkbenchNotice('zh-CN', store.message)).toContain('目录查询失败')
    second.resolve(item(43)); await two
    expect(store.fitting.cargo).toEqual([{ typeId: 43, count: 1 }])
    expect(store.past).toHaveLength(1)
  })

  it('undo cancels a pending install while still undoing the last committed rename; late failures cannot replace the cancellation status', async () => {
    const store = new WorkbenchStore(), originalName = store.fit.name
    store.edit({ ...metadata(store.fit), name: 'Renamed' }, { key: 'workbenchTitle.nameChanged', params: {} })
    const { first, type } = delayedCatalog(store)
    const install = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    store.undo(); await install
    expect(store.fit.name).toBe(originalName)
    expect(renderWorkbenchNotice('zh-CN', store.message)).toBe('已撤销编辑 · 待处理装备编辑已取消')
    first.reject(new Error('Late catalog failure'))
    await Promise.resolve(); await Promise.resolve()
    expect(store.fitting.input.modules).toEqual([])
    expect(renderWorkbenchNotice('zh-CN', store.message)).toBe('已撤销编辑 · 待处理装备编辑已取消')
    store.redo()
    expect(store.fit.name).toBe('Renamed')
    expect(store.fitting.input.modules).toEqual([])
  })

  it('changes the eligible rack subset atomically, then continues with the next edit', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(moduleRequest(41))
    await store.requestEquipmentEdit(moduleRequest(42))
    store.catalogClient = { ...catalog, states: async typeId => available<ModuleState[]>(typeId === 42 ? ['online'] : ['online', 'active']) }
    const state = store.setRackState('med', 'active')
    const add = store.requestEquipmentEdit(cargo(99))
    await state
    expect(store.fitting.input.modules.map(module => module.state)).toEqual(['active', 'online'])
    await add
    expect(store.past).toHaveLength(4)
    expect(store.fitting.cargo).toEqual([{ typeId: 99, count: 1 }])
    store.undo(); store.undo()
    expect(store.fitting.input.modules.map(module => module.state)).toEqual(['online', 'online'])
    expect(store.fitting.cargo).toEqual([])
    store.redo()
    expect(store.fitting.input.modules.map(module => module.state)).toEqual(['active', 'online'])
  })

  it('keeps failed or no-op rack changes out of history and does not erase redo', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(moduleRequest(41))
    await store.requestEquipmentEdit(moduleRequest(42))
    store.undo()
    const before = structuredClone({ snapshot: store.snapshot(), past: store.past, future: store.future })
    await store.setRackState('med', 'online')
    await store.setRackState('high', 'active')
    store.catalogClient = { ...catalog, states: async () => available<ModuleState[]>(['online']) }
    await store.setRackState('med', 'active')
    expect({ snapshot: store.snapshot(), past: store.past, future: store.future }).toEqual(before)
    store.catalogClient = { ...catalog, states: async () => ({ status: 'unavailable', reason: 'Synthetic unavailable' }) }
    await store.setRackState('med', 'active')
    expect(store.message).toEqual({ key: 'fitting.catalogUnavailable', params: {} })
    expect({ snapshot: store.snapshot(), past: store.past, future: store.future }).toEqual(before)
  })

  it('preserves category navigation on restore and leaves compatibility untouched when history is unavailable', () => {
    const store = new WorkbenchStore(), target = { rack: 'high', index: 0 } as const
    store.selectedTarget = target; store.catalogFilter = target
    store.undo(); store.redo()
    expect(store.catalogFilter).toEqual(target)
    store.edit({ ...metadata(store.fit), name: 'Renamed' }, { key: 'workbenchTitle.nameChanged', params: {} })
    expect(store.catalogFilter).toEqual(target)
    const category = { path: ['Synthetic'] }
    store.catalogFilter = category
    store.undo(); expect(store.catalogFilter).toEqual(category)
    expect(store.future).toHaveLength(1)
    store.redo(); expect(store.catalogFilter).toEqual(category)
    expect(store.past).toHaveLength(1)
    store.catalogFilter = target
    store.editorDeleted = true
    store.undo()
    expect(store.past).toHaveLength(1)
    expect(store.catalogFilter).toEqual(target)
    expect(store.selectedTarget).toEqual(target)
  })

  it.each(['undo', 'open', 'catalog'] as const)('retires a pending rack subset on %s and ignores late metadata', async action => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(moduleRequest(41))
    const declared = deferred<Availability<ModuleState[]>>()
    const lookup = vi.fn(() => declared.promise)
    store.catalogClient = { ...catalog, states: lookup }
    const pending = store.setRackState('med', 'active')
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled())
    if (action === 'undo') store.undo()
    if (action === 'catalog') store.catalogClient = catalog
    if (action === 'open') {
      void store.open({ ...exampleFits[0]!, id: 'new-rack-owner' })
      await store.resolveTransition('discard')
    }
    await pending
    const after = structuredClone({ snapshot: store.snapshot(), past: store.past, future: store.future, message: store.message })
    declared.resolve(available(['online', 'active']))
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    expect({ snapshot: store.snapshot(), past: store.past, future: store.future, message: store.message }).toEqual(after)
  })

  it.each(['undo', 'open', 'catalog', 'leave'] as const)('explicit %s cancels active and queued edits, reports it, and does not wait for the old client', async action => {
    const store = new WorkbenchStore()
    const filter = { bay: 'cargo' } as const
    store.catalogFilter = filter
    const { first, second, type } = delayedCatalog(store)
    const one = store.requestEquipmentEdit(cargo(42))
    const two = store.requestEquipmentEdit(cargo(43))
    await vi.waitFor(() => expect(type).toHaveBeenCalledWith(42))
    if (action === 'undo') {
      store.undo() // Must also cancel when no committed undo history exists.
      expect(store.catalogFilter).toEqual(filter)
    }
    if (action === 'open') {
      store.open({ ...exampleFits[0]!, id: 'another-fixture' })
      await store.resolveTransition('discard')
    }
    if (action === 'catalog') store.catalogClient = catalog
    if (action === 'leave') store.cancelPending()
    await Promise.all([one, two])
    expect(renderWorkbenchNotice('zh-CN', store.message)).toContain('待处理装备编辑已取消')
    expect(type).not.toHaveBeenCalledWith(43)
    store.catalogClient = catalog
    await store.requestEquipmentEdit(cargo(44))
    first.resolve(item(42)); second.resolve(item(43))
    await Promise.resolve(); await Promise.resolve()
    expect(store.fitting.cargo).toEqual([{ typeId: 44, count: 1 }])
    expect(store.past).toHaveLength(1)
  })

  it.each(['undo', 'redo', 'open'] as const)('%s preserves cancellation and storage-failure notices together when GUI persistence is blocked', async action => {
    const store = new WorkbenchStore()
    store.edit({ ...metadata(store.fit), name: 'Renamed' }, { key: 'workbenchTitle.nameChanged', params: {} })
    if (action === 'redo') store.undo()
    const { first, type } = delayedCatalog(store)
    const install = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('blocked') } })
    if (action === 'open') {
      store.open({ ...exampleFits[0]!, id: 'another-fixture' })
      await store.resolveTransition('discard')
    }
    else store[action]()
    await install
    expect(renderWorkbenchNotice('zh-CN', store.message)).toContain('草稿存储失败')
    expect(renderWorkbenchNotice('zh-CN', store.message)).toContain('待处理装备编辑已取消')
    first.resolve(item(42))
    await Promise.resolve(); await Promise.resolve()
    expect(store.fitting.input.modules).toEqual([])
  })
})
