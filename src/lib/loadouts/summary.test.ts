import { describe, expect, it } from 'vitest'
import { planItemCounts } from './summary'
import { formatNumber, t } from '../i18n/keyed/messages'
import { languages, type Language } from '../i18n/languages'
import type { LoadoutPlan } from './model'

describe('local saved-plan record counts', () => {
  it.each([
    { items: [], counts: { implants: 0, boosters: 0 } },
    { items: [{ kind: 'implant' as const }], counts: { implants: 1, boosters: 0 } },
    { items: [{ kind: 'booster' as const }], counts: { implants: 0, boosters: 1 } },
    { items: [{ kind: 'implant' as const }, { kind: 'booster' as const }, { kind: 'implant' as const }],
      counts: { implants: 2, boosters: 1 } },
  ])('counts $counts from the declared array only', ({ items, counts }) => {
    expect(planItemCounts(Object.freeze(items.map(item => Object.freeze(item))))).toEqual(counts)
  })

  it('does not read or modify names, IDs, slots, or unrelated records', () => {
    const plan: LoadoutPlan = { id: 'opaque-id', name: '<b>{count} $&</b>', items: [
      { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 },
    ] }
    const before = structuredClone(plan)
    const counts = planItemCounts(plan.items)
    expect(counts).toEqual({ implants: 1, boosters: 1 })
    expect(plan).toEqual(before)
    counts.implants = 99
    expect(planItemCounts(plan.items)).toEqual({ implants: 1, boosters: 1 })
    const opaqueItem = { kind: 'implant' as const, get typeId() { throw new Error('not needed') } }
    expect(planItemCounts([opaqueItem])).toEqual({ implants: 1, boosters: 0 })
  })

  it('formats zero and large local counts in all seven keyed locales', () => {
    const counts = planItemCounts(Array.from({ length: 1000 }, () => ({ kind: 'implant' as const })))
    for (const locale of Object.keys(languages) as Language[]) {
      const message = t(locale, 'loadouts.itemCounts', counts)
      expect(message).toContain(formatNumber(locale, 1000))
      expect(message).toContain(formatNumber(locale, 0))
      expect(message).not.toContain('{')
    }
  })
})
