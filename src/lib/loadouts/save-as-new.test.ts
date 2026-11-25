import { describe, expect, it } from 'vitest'
import { readPlans, writePlans, type LoadoutLibrary, type LoadoutPlan } from './model'
import { savePlanAsNew } from './save-as-new'

// Fictional local records. No catalog, effects, computation or Host claim.
const original: LoadoutPlan = { id: 'alpha', name: 'Opaque <b>{count} $&</b>', items: [
  { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 },
] }
const initial = (): LoadoutLibrary => ({ version: 1, revision: 7, plans: [structuredClone(original), { id: 'beta', name: 'Beta', items: [] }] })
function memory(raw: string | null = JSON.stringify(initial())) {
  const calls = { reads: 0, writes: [] as { key: string; value: string }[] }
  return { calls, raw: () => raw, storage: {
    getItem: (_key: string) => { calls.reads++; return raw },
    setItem: (key: string, value: string) => { calls.writes.push({ key, value }); raw = value },
  } }
}

describe('explicit saved independent plan', () => {
  it('keeps ordinary Save on the same ID; Save As New appends and acknowledges an independent ID', () => {
    const m = memory(), library = initial(), draft = { ...structuredClone(original), name: 'Saved Alpha' }
    const same = writePlans(m.storage, library, [draft, library.plans[1]!])
    expect(same.ok).toBe(true)
    if (!same.ok) throw new Error('Expected same-ID Save')
    expect(same.data.plans.map(plan => plan.id)).toEqual(['alpha', 'beta'])
    const before = structuredClone(same.data)
    const result = savePlanAsNew(m.storage, same.data, draft, [], 'new-alpha')
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected saved independent record')
    expect(result.plan).toEqual({ id: 'new-alpha', name: 'Saved Alpha · 副本', items: draft.items })
    expect(result.data.plans).toEqual([...before.plans, result.plan])
    expect(result.data.revision).toBe(9)
    expect(same.data).toEqual(before)
    expect(draft.id).toBe('alpha')
    expect(readPlans(m.storage)).toEqual({ status: 'ok', data: result.data })
    expect(m.calls.writes.map(call => call.key)).toEqual(['newfitlab.gui.loadouts.v1', 'newfitlab.gui.loadouts.v1'])
    result.plan.items[0]!.typeId = 42
    expect(result.data.plans.at(-1)!.items).toEqual(original.items)
    expect(draft.items).toEqual(original.items)
    expect(readPlans(m.storage)).toEqual({ status: 'ok', data: result.data })
  })
  it('saves an independent unsaved draft without adding or overwriting its source ID', () => {
    const m = memory(), library = initial(), draft = { ...structuredClone(original), id: 'unsaved', name: 'Unsaved Alpha' }
    draft.items[1]!.enabledSideEffects = [2737, 2749]
    const before = structuredClone(draft), result = savePlanAsNew(m.storage, library, draft, [], 'saved-copy')
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('save')
    expect(result.data.plans.map(plan => plan.id)).toEqual(['alpha', 'beta', 'saved-copy'])
    expect(result.plan.name).toBe('Unsaved Alpha · 副本')
    expect(result.plan.items).toEqual(before.items)
    result.plan.items[1]!.enabledSideEffects!.pop()
    expect(draft).toEqual(before)
  })
  it('reserves exact library and other-owner names through repeated collisions', () => {
    const m = memory(), library = initial(), other = { id: 'other', name: original.name + ' · 副本' }
    const first = savePlanAsNew(m.storage, library, original, [other], 'copy-2')
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error('save')
    expect(first.plan.name).toBe(original.name + ' · 副本 2')
    const second = savePlanAsNew(m.storage, first.data, original, [other], 'copy-3')
    expect(second.ok).toBe(true)
    if (!second.ok) throw new Error('save')
    expect(second.plan.name).toBe(original.name + ' · 副本 3')
    expect(other).toEqual({ id: 'other', name: original.name + ' · 副本' })
  })
  it('bounds names without leaving a trailing high surrogate in the stem', () => {
    const m = memory(), source = { ...original, name: '😀'.repeat(40) }
    const result = savePlanAsNew(m.storage, initial(), source, [], 'bounded')
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('save')
    expect(result.plan.name.length <= 80).toBe(true)
    expect(result.plan.name).toBe('😀'.repeat(32) + ' · 副本')
    expect(source.name).toBe('😀'.repeat(40))
  })
  it.each(['alpha', 'other', ' ', 'x'.repeat(81)])('rejects invalid or reused GUI ID %s before writing', id => {
    const m = memory(), before = m.raw()
    expect(savePlanAsNew(m.storage, initial(), original, [{ id: 'other', name: 'Other' }], id)).toEqual({ ok: false, reason: 'invalid' })
    expect(m.calls.writes).toEqual([]); expect(m.raw()).toBe(before)
  })
  it.each([
    null, { ...original, name: ' ' }, { ...original, name: 'x'.repeat(81) }, { ...original, effects: [] },
    { ...original, pilot: {} }, { ...original, rollReceipt: {} },
    { ...original, items: [{ ...original.items[1], enabledSideEffects: [] }] },
    { ...original, items: [{ ...original.items[1], enabledSideEffects: [9, 9] }] },
    { ...original, items: [original.items[0], original.items[0]] },
  ])('rejects invalid and unsupported full content, never projecting fields: %j', bad => {
    const m = memory(), before = m.raw(), snapshot = structuredClone(bad)
    expect(savePlanAsNew(m.storage, initial(), bad, [], 'copy')).toEqual({ ok: false, reason: 'invalid' })
    expect(m.calls.writes).toEqual([]); expect(m.raw()).toBe(before); expect(bad).toEqual(snapshot)
  })
  it('preserves a newer library and the exact dirty source on revision conflict', () => {
    const current = initial(), newer = { ...initial(), revision: 8, plans: [original] }, m = memory(JSON.stringify(newer))
    const draft = { ...structuredClone(original), name: 'Dirty', items: [] }, before = structuredClone(draft)
    expect(savePlanAsNew(m.storage, current, draft, [], 'copy')).toEqual({ ok: false, reason: 'conflict' })
    expect(m.calls.writes).toEqual([]); expect(JSON.parse(m.raw()!)).toEqual(newer); expect(draft).toEqual(before)
  })
  it.each(['', '{', '{"version":2}', JSON.stringify({ ...initial(), unknown: true })])('leaves corrupt original bytes intact: %s', raw => {
    const m = memory(raw)
    expect(savePlanAsNew(m.storage, initial(), original, [], 'copy')).toEqual({ ok: false, reason: 'corrupt' })
    expect(m.calls.writes).toEqual([]); expect(m.raw()).toBe(raw)
  })
  it('leaves originals unchanged on unavailable reads and quota/failed writes', () => {
    for (const phase of ['read', 'write']) {
      const m = memory(), before = m.raw(), source = structuredClone(original)
      const storage = { ...m.storage,
        ...(phase === 'read' ? { getItem: () => { throw new Error('Synthetic unavailable storage') } } :
          { setItem: () => { throw new Error('Synthetic quota failure') } }),
      }
      expect(savePlanAsNew(storage, initial(), source, [], 'copy')).toEqual({ ok: false, reason: phase === 'read' ? 'unavailable' : 'write-failed' })
      expect(m.raw()).toBe(before); expect(m.calls.writes).toEqual([]); expect(source).toEqual(original)
    }
  })
  it('rejects full libraries without dropping an original to make room', () => {
    const full: LoadoutLibrary = { version: 1, revision: 7, plans: Array.from({ length: 500 }, (_, n) => ({ id: `id-${n}`, name: `Plan ${n}`, items: [] })) }
    const m = memory(JSON.stringify(full)), before = m.raw()
    expect(savePlanAsNew(m.storage, full, original, [], 'copy')).toEqual({ ok: false, reason: 'invalid' })
    expect(m.raw()).toBe(before); expect(m.calls.writes).toEqual([])
  })
})
