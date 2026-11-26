import { describe, expect, it } from 'vitest'
import { copyPlan } from './copy'
import { validPlan, type LoadoutPlan } from './model'

const source: LoadoutPlan = { id: 'synthetic-original', name: 'Fixture Alpha', items: [
  { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 },
] }
const suffix = ' · 副本'

describe('local saved-plan Create Copy', () => {
  it('deep-clones all representable data with a new identity and opaque name', () => {
    const original = structuredClone(source), saved = [source]
    const copy = copyPlan(source, saved, suffix, 'fresh-gui-id')!
    expect(copy).toEqual({ ...source, id: 'fresh-gui-id', name: source.name + suffix })
    expect(validPlan(copy)).toBe(true)
    copy.items[0]!.typeId = 42; copy.items[1]!.slot = 2; copy.name = '<b>{count} $&</b>'
    expect(source).toEqual(original); expect(saved).toEqual([original])
  })
  it('deep-clones the saved calculation pilot, including an explicit level-zero override', () => {
    const pilot = { name: 'Synthetic Alpha', profile: { defaultLevel: 5 as const, levels: { 3300: 3 as const, 3301: 0 as const } } }
    const plan: LoadoutPlan = { ...source, pilot }
    const next = copyPlan(plan, [plan], suffix, 'fresh')!
    expect(next.pilot).toEqual(pilot)
    expect(next.pilot).not.toBe(pilot)
    next.pilot!.profile.levels[3301] = 2
    expect(plan.pilot?.profile.levels[3301]).toBe(0)
  })
  it('reserves saved names and both independent unsaved owner drafts', () => {
    const occupied = [source, { id: 'saved-copy', name: source.name + suffix },
      { id: 'fitting-copy', name: source.name + suffix + ' 2' }, { id: 'characters-copy', name: source.name + suffix + ' 3' }]
    const before = structuredClone(occupied)
    expect(copyPlan(source, occupied, suffix, 'first')!.name).toBe(source.name + suffix + ' 4')
    expect(occupied).toEqual(before)
  })
  it('allocates repeated copies without writing a library or reusing identities', () => {
    const first = copyPlan(source, [source], suffix, 'first')!
    const second = copyPlan(source, [source, first], suffix, 'second')!
    expect(first.name).toBe(source.name + suffix)
    expect(second.name).toBe(source.name + suffix + ' 2')
    expect(second.id).toBe('second'); expect(second.items).toEqual(first.items)
    second.items[0]!.slot = 2
    expect(first.items).toEqual(source.items)
  })
  it('keeps long opaque names unique and at most 80 UTF-16 code units', () => {
    const long = { ...source, name: ('<b>{count} $&</b>' + '长'.repeat(64)).slice(0, 80) }
    const reserved = Array.from({ length: 105 }, (_, i) => ({ id: `reserved-${i}`, name: long.name.slice(0, 65) + suffix + (i ? ` ${i + 1}` : '') }))
    const copy = copyPlan(long, reserved, suffix, 'fresh')!
    expect(copy.name).toBe(long.name.slice(0, 65) + suffix + ' 106')
    expect(copy.name.length <= 80).toBe(true); expect(validPlan(copy)).toBe(true)
    expect(copy.name.startsWith('<b>{count} $&</b>')).toBe(true)
  })
  it('does not split a supplementary character at the stem boundary', () => {
    const copy = copyPlan({ ...source, name: 'x'.repeat(64) + '😀' }, [], suffix, 'fresh')!
    expect(copy.name).toBe('x'.repeat(64) + suffix)
  })
  it('supports localized suffixes and preserves empty plan arrays', () => {
    const empty = { ...source, items: [] }
    for (const localized of [' · Copy', ' · Kopie', ' · Copie', ' · コピー', ' · Копия', ' · 副本']) {
      const copy = copyPlan(empty, [empty], localized, 'fresh')!
      expect(copy.name).toBe(source.name + localized)
      expect(copy.items).toEqual([]); expect(validPlan(copy)).toBe(true)
    }
  })
  it('rejects reused/malformed identities and invalid suffixes without changing source', () => {
    for (const id of [source.id, 'reserved', '', ' '.repeat(2), 'x'.repeat(81)]) {
      expect(copyPlan(source, [{ id: 'reserved', name: 'Reserved' }], suffix, id)).toBeNull()
    }
    for (const bad of ['', ' ', 'x'.repeat(21)]) expect(copyPlan(source, [], bad, 'fresh')).toBeNull()
    expect(source.id).toBe('synthetic-original')
  })
  it.each([
    { ...source, effects: [] }, { ...source, receipt: {} }, { ...source, pilot: {} },
    { ...source, items: [{ ...source.items[0], enabledSideEffects: [] }] },
    { ...source, items: [source.items[0], source.items[0]] },
    { ...source, items: [{ typeId: 0, kind: 'implant', slot: 1 }] },
    { ...source, name: ' ' }, null,
  ])('rejects malformed or advanced fields instead of losing them: %j', bad => {
    const before = structuredClone(bad)
    expect(copyPlan(bad, [], suffix, 'fresh')).toBeNull()
    expect(bad).toEqual(before)
  })
})
