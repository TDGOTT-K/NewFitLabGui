import { describe, expect, it } from 'vitest'
import type { CatalogClient, LoadoutSlot } from '../catalog/types'
import { admitPlanClipboard, encodePlanClipboard, parsePlanClipboard, pastedPlan } from './clipboard'
import { validPlan, type LoadoutPlan } from './model'

const source: LoadoutPlan = { id: 'gui-source', name: 'Fixture Alpha <b>{count} $&</b>', items: [
  { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 },
] }
const legacy = (plan: object = { name: 'Fixture Alpha', folder: '', implants: [], boosters: [] }) => JSON.stringify({ format: 'fitlab-loadout', plan })
// Fictional metadata doubles: source labels exercise the adapter gate only;
// these are NOT authoritative runtime/catalog/effect/admission evidence.
function catalog(result: (id: number) => Promise<LoadoutSlot | null> = async id => ({ kind: id === 9950 ? 'booster' : 'implant', slot: 1 })) {
  const calls: number[] = []
  const client = { source: 'engine', loadout: async (id: number) => {
    calls.push(id); const value = await result(id)
    return value ? { status: 'available', value } : { status: 'unavailable', reason: 'Fictional unavailable metadata' }
  } } as CatalogClient
  return { client, calls }
}

describe('bounded plan clipboard representation', () => {
  it('round-trips exact basic IDs/kinds/slots/names without inventing an effect marker', () => {
    const before = structuredClone(source), raw = encodePlanClipboard(source)!
    const encoded = JSON.parse(raw)
    expect(encoded).toEqual({ format: 'fitlab-loadout', plan: { name: source.name, folder: '',
      implants: [{ typeId: 19540, slot: 1 }], boosters: [{ typeId: 9950, slot: 1 }] } })
    expect(parsePlanClipboard(raw)).toEqual({ status: 'available', value: { name: source.name, items: source.items } })
    expect(source).toEqual(before)
  })
  it('retires validated legacy source identity/revision/time, preserving content', () => {
    const raw = legacy({ name: 'Opaque', id: 'old-source', revision: 7, updatedAt: '2026-10-29T00:00:00Z', implants: [], boosters: [] })
    const parsed = parsePlanClipboard(raw)
    expect(parsed).toEqual({ status: 'available', value: { name: 'Opaque', items: [], sourceId: 'old-source' } })
    if (parsed.status !== 'available') throw new Error('Expected basic empty plan')
    expect(pastedPlan(parsed.value, [], 'old-source')).toBeNull()
    const copy = pastedPlan(parsed.value, [], 'new-gui-id')!
    expect(copy).toEqual({ id: 'new-gui-id', name: 'Opaque · 副本', items: [] })
  })
  it('admits empty old plans without calling any metadata provider', async () => {
    const { client, calls } = catalog(async () => { throw new Error('Must not be called') })
    expect(await admitPlanClipboard(legacy(), { ...client, source: 'unavailable' })).toMatchObject({ status: 'available' })
    expect(calls).toEqual([])
  })
  it('checks every exact basic item against available metadata without evaluating', async () => {
    const { client, calls } = catalog()
    expect(await admitPlanClipboard(encodePlanClipboard(source)!, client)).toEqual({ status: 'available', value: { name: source.name, items: source.items } })
    expect(calls).toEqual([19540, 9950])
  })
  it.each([{ effects: [] }, { effects: [9] }])('keeps explicit legacy enabledSideEffects %j unavailable, even empty', async ({ effects }) => {
    const raw = legacy({ name: 'Old booster', implants: [], boosters: [{ typeId: 9950, slot: 1, enabledSideEffects: effects }] })
    const { client, calls } = catalog()
    expect(parsePlanClipboard(raw)).toEqual({ status: 'unavailable' })
    expect(await admitPlanClipboard(raw, client)).toEqual({ status: 'unavailable' })
    expect(calls).toEqual([])
  })
  it.each([
    { name: 'Advanced', implants: [], boosters: [], pilot: { name: 'Local', skills: [] } },
    { name: 'Advanced', implants: [], boosters: [], rollReceipt: null },
    { name: 'Advanced', implants: [], boosters: [], receipt: {} },
    { name: 'Advanced', implants: [], boosters: [], folder: 'Not representable' },
    { name: 'Advanced', implants: [{ typeId: 19540, slot: 1, benefits: [] }], boosters: [] },
  ])('does not project away unsupported fields: %j', plan => {
    expect(parsePlanClipboard(legacy(plan))).toEqual({ status: 'unavailable' })
  })
  it.each(['', '{', 'null', '[]', '{}', JSON.stringify({ format: 'EVF2', plan: {} }), 'x'.repeat(256 * 1024 + 1),
    legacy({ name: ' ', implants: [], boosters: [] }), legacy({ name: 'x'.repeat(81), implants: [], boosters: [] }),
    legacy({ name: 'Invalid', implants: [19540], boosters: [] }),
    legacy({ name: 'Invalid', implants: [{ typeId: 19540, slot: 0 }], boosters: [] }),
    legacy({ name: 'Invalid', implants: [{ typeId: 19540, slot: 11 }], boosters: [] }),
    legacy({ name: 'Invalid', implants: [{ typeId: 1.5, slot: 1 }], boosters: [] }),
    legacy({ name: 'Invalid', implants: [{ typeId: 19540, slot: 1 }, { typeId: 42, slot: 1 }], boosters: [] }),
    legacy({ name: 'Invalid', implants: [{ typeId: 19540, slot: 1 }], boosters: [{ typeId: 19540, slot: 1 }] }),
    legacy({ name: 'Invalid', id: '', implants: [], boosters: [] }),
    legacy({ name: 'Invalid', revision: -1, implants: [], boosters: [] }),
  ])('rejects malformed/bounded/duplicate input without admission: %s', raw => {
    expect(parsePlanClipboard(raw)).toEqual({ status: 'invalid' })
  })
  it('never serializes unknown/advanced fields by narrowing a source', () => {
    expect(encodePlanClipboard({ ...source, effects: [] })).toBeNull()
    expect(encodePlanClipboard({ ...source, items: [{ ...source.items[0], enabledSideEffects: [] }] })).toBeNull()
    expect(encodePlanClipboard({ ...source, pilot: { name: 'Synthetic', profile: { defaultLevel: 5, levels: { 3301: 0 } } } })).toBeNull()
  })
  it('requires engine-source metadata and never uses guessed slots or numeric/name fallback', async () => {
    const raw = encodePlanClipboard(source)!, { client, calls } = catalog()
    for (const source of ['display-fixture', 'unavailable', undefined] as const) {
      expect(await admitPlanClipboard(raw, { ...client, source })).toEqual({ status: 'unavailable' })
    }
    expect(await admitPlanClipboard(raw, { ...client, loadout: undefined })).toEqual({ status: 'unavailable' })
    expect(calls).toEqual([])
    expect(await admitPlanClipboard(raw, catalog(async () => null).client)).toEqual({ status: 'unavailable' })
    expect(await admitPlanClipboard(raw, catalog(async () => { throw new Error('Synthetic provider detail') }).client)).toEqual({ status: 'unavailable' })
    expect(await admitPlanClipboard(raw, catalog(async () => ({ kind: 'booster', slot: 1 })).client)).toEqual({ status: 'invalid' })
    expect(await admitPlanClipboard(raw, catalog(async () => ({ kind: 'implant', slot: 2 })).client)).toEqual({ status: 'invalid' })
  })
  it('rejects a capability replaced while metadata is pending', async () => {
    const { client } = catalog(async () => { client.loadout = async () => ({ status: 'unavailable', reason: 'replaced' }); return { kind: 'implant', slot: 1 } })
    expect(await admitPlanClipboard(encodePlanClipboard(source)!, client)).toEqual({ status: 'unavailable' })
  })
  it('creates deep independent collision-safe max80 unsaved-copy content without changing originals', () => {
    const value = { name: '😀'.repeat(40), items: structuredClone(source.items) }, before = structuredClone(value)
    const first = pastedPlan(value, [], 'first')!, second = pastedPlan(value, [first], 'second')!
    expect(first.name.length <= 80).toBe(true); expect(second.name.length <= 80).toBe(true)
    expect(second.name).not.toBe(first.name); expect(validPlan(second)).toBe(true)
    second.items[0]!.typeId = 42; expect(value).toEqual(before); expect(first.items).toEqual(before.items)
    expect(pastedPlan(value, [first], 'first')).toBeNull()
  })
})
