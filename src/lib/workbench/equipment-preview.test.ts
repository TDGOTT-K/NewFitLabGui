import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CatalogClient } from '../catalog/types'
import type { FitResult } from '../engine/types'
import { emptyFitting } from './fitting'
import { EquipmentPreview } from './equipment-preview.svelte'
import { WorkbenchStore } from './store.svelte'

const available = <T,>(value: T) => ({ status: 'available' as const, value })
const catalog: CatalogClient = {
  search: async () => ({ items: [], source: 'engine' }),
  type: async typeId => available({ typeId, name: 'Synthetic', englishName: 'Synthetic', path: [], groupId: 0 }),
  rack: async () => available('high'), layout: async () => available({ source: 'engine', racks: { high: 2, med: 0, low: 0, rig: 0, sub: 0 } }),
  states: async () => available(['online']), charges: async () => available([99]), requirements: async () => available([]),
}
const result = (value: number): FitResult => ({ items: {}, stats: { 'dps.total': value }, issues: [] })
const deferred = () => {
  let resolve!: (result: FitResult) => void
  const promise = new Promise<FitResult>(yes => { resolve = yes })
  return { promise, resolve }
}
const request = (overrides: Partial<Parameters<EquipmentPreview['queue']>[0]> = {}) => ({
  typeId: 42, source: 'hover' as const, target: null, fitting: emptyFitting(587), catalog,
  engine: { evaluateFit: vi.fn(async () => result(222)) }, ready: true, isCurrent: () => true, ...overrides,
})
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('detached equipment installation preview (synthetic engine)', () => {
  it.each([['hover', 150], ['drag', 100]] as const)('%s waits exactly %dms, deduplicating repeated events', async (source, delay) => {
    const preview = new EquipmentPreview(), context = request({ source })
    const before = structuredClone(context.fitting)
    preview.queue(context)
    await vi.advanceTimersByTimeAsync(delay - 1)
    preview.queue(context)
    expect(context.engine.evaluateFit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(context.engine.evaluateFit).toHaveBeenCalledTimes(1)
    expect(context.engine.evaluateFit).toHaveBeenCalledWith(expect.objectContaining({ modules: [{ rack: 'high', index: 0, typeId: 42, state: 'online' }] }))
    expect(preview.result).toEqual(result(222))
    expect(context.fitting).toEqual(before)
    preview.cancel(); expect(preview.result).toBeNull()
  })

  it('cancels the dwell and suppresses an already running reply without aborting transport', async () => {
    const preview = new EquipmentPreview(), late = deferred(), engine = { evaluateFit: vi.fn(() => late.promise) }
    preview.queue(request({ engine })); preview.cancel()
    await vi.advanceTimersByTimeAsync(150)
    expect(engine.evaluateFit).not.toHaveBeenCalled()
    preview.queue(request({ engine })); await vi.advanceTimersByTimeAsync(150)
    expect(engine.evaluateFit).toHaveBeenCalledTimes(1)
    preview.cancel(); late.resolve(result(999)); await vi.advanceTimersByTimeAsync(0)
    expect(preview.current).toBeNull()
  })

  it('serializes a replacement behind the old RPC and never publishes the old result', async () => {
    const preview = new EquipmentPreview(), old = deferred(), next = deferred()
    const evaluateFit = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
    preview.queue(request({ engine: { evaluateFit } })); await vi.advanceTimersByTimeAsync(150)
    preview.queue(request({ typeId: 43, engine: { evaluateFit } })); await vi.advanceTimersByTimeAsync(150)
    expect(evaluateFit).toHaveBeenCalledTimes(1)
    old.resolve(result(999)); await vi.advanceTimersByTimeAsync(0)
    expect(evaluateFit).toHaveBeenCalledTimes(2)
    expect(preview.result).toBeNull()
    next.resolve(result(0)); await vi.advanceTimersByTimeAsync(0)
    expect(preview.result).toEqual(result(0))
  })

  it('does no evaluation RPC work when waiting, incompatible, full or in a bay', async () => {
    for (const context of [request({ ready: false }), request({ target: { bay: 'cargo' } }),
      request({ target: { rack: 'med', index: 0 } }),
      request({ target: { rack: 'high', index: 0 }, fitting: { ...emptyFitting(587), input: { ...emptyFitting(587).input,
        modules: [{ rack: 'high', index: 0, typeId: 43, state: 'online' }] } } })]) {
      const preview = new EquipmentPreview()
      preview.queue(context); await vi.advanceTimersByTimeAsync(150)
      expect(context.engine.evaluateFit).not.toHaveBeenCalled()
      expect(preview.result).toBeNull()
      if (context.fitting.input.modules.length) expect(preview.current?.previousTypeId).toBe(43)
    }
  })

  it('honors the existing charge admission path without changing the installed snapshot', async () => {
    const fitting = emptyFitting(587)
    fitting.input.modules = [{ rack: 'high', index: 0, typeId: 42, state: 'online' }]
    const context = request({ fitting, typeId: 99, target: { rack: 'high', index: 0, ammo: true } })
    const preview = new EquipmentPreview()
    preview.queue(context); await vi.advanceTimersByTimeAsync(150)
    expect(context.engine.evaluateFit).toHaveBeenCalledWith(expect.objectContaining({ modules: [{ ...fitting.input.modules[0], chargeTypeId: 99 }] }))
    expect(fitting.input.modules[0]?.chargeTypeId).toBeUndefined()
  })

  it('displays unavailable without invented values on failure and preserves partial/unsupported data', async () => {
    const preview = new EquipmentPreview()
    const partial: FitResult = { ...result(0), unsupported: ['hp.shield'], issues: [{ severity: 'warning', code: 'SYNTHETIC', path: null, message: 'partial' }] }
    preview.queue(request({ engine: { evaluateFit: async () => partial } })); await vi.advanceTimersByTimeAsync(150)
    expect(preview.result).toBe(partial)
    preview.cancel()
    preview.queue(request({ engine: { evaluateFit: async () => { throw new Error('private transport text') } } })); await vi.advanceTimersByTimeAsync(150)
    expect(preview.current?.phase).toBe('unavailable')
    expect(preview.result).toBeNull()
    expect(JSON.stringify(preview.current)).not.toContain('private transport text')
  })

  it.each(['input', 'catalog', 'engine', 'version', 'selection', 'undo'] as const)('store %s invalidates preview, including late success, without a draft commit', async change => {
    const store = new WorkbenchStore(), late = deferred()
    store.catalogClient = catalog; store.engineClient = { evaluateFit: () => late.promise }
    await store.computation.update({ input: store.input, client: { evaluateFit: async () => result(111) } })
    store.queueEquipmentPreview(42, 'hover'); await vi.advanceTimersByTimeAsync(150)
    const before = JSON.stringify({ input: store.input, past: store.past, future: store.future, revision: store.revision })
    if (change === 'input') store.fitting.input.skills.defaultLevel = 5
    if (change === 'catalog') store.catalogClient = { ...catalog }
    if (change === 'engine') store.engineClient = { evaluateFit: async () => result(333) }
    if (change === 'version') store.computation.invalidate()
    if (change === 'selection') store.selectedTarget = { rack: 'high', index: 1 }
    if (change === 'undo') store.undo()
    late.resolve(result(999)); await vi.advanceTimersByTimeAsync(0)
    expect(store.equipmentPreview.result).toBeNull()
    expect(store.displayEvaluation).toBe(store.computation.evaluation)
    if (change !== 'input') expect(JSON.stringify({ input: store.input, past: store.past, future: store.future, revision: store.revision })).toBe(before)
  })
})
