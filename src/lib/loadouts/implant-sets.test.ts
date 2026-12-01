import { describe, expect, it } from 'vitest'
import type { CatalogClient, CatalogItem, CatalogResults } from '../catalog/types'
import { implantSetChanges, installedSetCount, projectImplantSet, readImplantSets, recognizeImplantSets, verifyImplantSet } from './implant-sets'
import type { LoadoutPlan } from './model'

// Fictional parser/projection fixture ONLY, not canonical EVE/Host admission.
const suffixes = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Omega']
const members = suffixes.map((suffix, i) => ({ slot: i + 1, item: {
  typeId: 900001 + i, name: `Fictional ${suffix}`, englishName: `High-grade P2cSynthetic ${suffix}`,
  groupId: 1, path: ['Category 20'], names: { en: `High-grade P2cSynthetic ${suffix}` },
} satisfies CatalogItem }))
const set = recognizeImplantSets(members)[0]!
const original: LoadoutPlan = { id: 'fictional-saved', name: 'Original', items: [
  { typeId: 910002, kind: 'implant', slot: 2 }, { typeId: 910008, kind: 'implant', slot: 8 },
  { typeId: 920002, kind: 'booster', slot: 2 },
] }
function client(rows = members): CatalogClient {
  return {
    source: 'engine', search: async () => ({ source: 'engine', items: rows.map(m => m.item), total: rows.length }),
    type: async id => ({ status: 'available', value: rows.find(m => m.item.typeId === id)!.item }),
    loadout: async id => ({ status: 'available', value: { kind: 'implant', slot: rows.find(m => m.item.typeId === id)!.slot } }),
    rack: async () => ({ status: 'unavailable', reason: 'fixture' }),
    charges: async () => ({ status: 'unavailable', reason: 'fixture' }),
    requirements: async () => ({ status: 'unavailable', reason: 'fixture' }),
  }
}
const read = (catalog: CatalogClient) => readImplantSets(catalog, new AbortController().signal)
describe('recognized implant-set draft input (fictional fixture, not Host acceptance)', () => {
  it('uses exact grade/family grammar and declared slots, not suffix-derived slot order', () => {
    const swapped = structuredClone(members)
    swapped[0]!.slot = 6; swapped[5]!.slot = 1
    const result = recognizeImplantSets(swapped)
    expect(result[0]!.members[0]!.item.englishName).toBe('High-grade P2cSynthetic Omega')
    expect(result[0]!.key).toBe('High-grade P2cSynthetic')
    result[0]!.members[0]!.item.name = 'Independent'
    expect(swapped[5]!.item.name).toBe('Fictional Omega')
  })
  it('rejects missing members, duplicate slots/IDs/suffixes, out-of-range slots and ambiguous seventh rows', () => {
    const duplicateSlot = structuredClone(members); duplicateSlot[5]!.slot = 1
    const duplicateId = structuredClone(members); duplicateId[5]!.item.typeId = duplicateId[0]!.item.typeId
    const duplicateSuffix = structuredClone(members); duplicateSuffix[5]!.item.englishName = duplicateSuffix[0]!.item.englishName
    const wrongSlot = structuredClone(members); wrongSlot[5]!.slot = 7
    for (const rows of [members.slice(0, 5), duplicateSlot, duplicateId, duplicateSuffix, wrongSlot, [...members, members[0]!]]) {
      expect(recognizeImplantSets(rows)).toEqual([])
    }
    expect(recognizeImplantSets(members.map(m => ({ ...m, item: { ...m.item, englishName: m.item.englishName.toLowerCase() } })))).toEqual([])
  })
  it('full replaces differing declared set slots only and preserves unrelated items/booster at same slot', () => {
    const before = JSON.stringify(original), projected = projectImplantSet(original, set, false)!
    expect(implantSetChanges(original.items, set, false).filter(c => c.previous)).toHaveLength(1)
    expect(implantSetChanges(original.items, set, false).filter(c => !c.previous)).toHaveLength(5)
    expect(projected.items).toHaveLength(8)
    expect(projected.items).toContainEqual(original.items[1]); expect(projected.items).toContainEqual(original.items[2])
    expect(projected.items).not.toContainEqual(original.items[0])
    expect(installedSetCount(projected.items, set)).toBe(6)
    expect(implantSetChanges(projected.items, set, false)).toEqual([])
    expect(implantSetChanges(projected.items, set, true)).toEqual([])
    projected.items[0]!.slot = 99
    expect(JSON.stringify(original)).toBe(before)
  })
  it('fill never replaces occupied slots; full remains available for a different occupied member', () => {
    const projected = projectImplantSet(original, set, true)!
    expect(projected.items).toContainEqual(original.items[0])
    expect(projected.items).toContainEqual(original.items[1]); expect(projected.items).toContainEqual(original.items[2])
    expect(installedSetCount(projected.items, set)).toBe(5)
    expect(implantSetChanges(projected.items, set, true)).toEqual([])
    expect(implantSetChanges(projected.items, set, false).map(c => c.member.slot)).toEqual([2])
    expect(projected.id).toBe(original.id); expect(projected.name).toBe(original.name)
  })
  it('rejects malformed plans, non-set projections and a member already present in a different unrelated slot', () => {
    expect(projectImplantSet({ ...original, items: [...original.items, original.items[0]!] }, set, false)).toBeNull()
    expect(projectImplantSet(original, { ...set, members: set.members.slice(0, 5) }, false)).toBeNull()
    expect(projectImplantSet({ ...original, items: [{ typeId: members[0]!.item.typeId, kind: 'implant', slot: 8 }] }, set, false)).toBeNull()
    expect(projectImplantSet(original, { ...set, key: 'wrong' }, false)).toBeNull()
  })
  it('rejects a recognized subset with an extra unrelated member instead of projecting that slot', async () => {
    const extra = { slot: 8, item: { ...members[0]!.item, typeId: 930008, englishName: 'Fictional unrelated implant' } }
    const extended = { ...set, members: [...set.members, extra] }
    const before = JSON.stringify(original)
    // Catalog recognition may legitimately ignore an unrelated row. A supplied
    // activation/projection set must itself be exactly the six recognized rows.
    expect(recognizeImplantSets(extended.members)).toEqual([set])
    expect(projectImplantSet(original, extended, false)).toBeNull()
    expect(projectImplantSet(original, extended, true)).toBeNull()
    expect(JSON.stringify(original)).toBe(before)
    const catalog = client()
    let lookups = 0
    catalog.type = async () => { lookups++; throw new Error('invalid set must not be queried') }
    catalog.loadout = async () => { lookups++; throw new Error('invalid set must not be queried') }
    expect(await verifyImplantSet(catalog, extended)).toBe(false)
    expect(lookups).toBe(0)
  })
  it('waits for all authoritative pages and all exact metadata before exposing a set', async () => {
    const catalog = client(), requests: number[] = []
    let release!: (page: CatalogResults) => void
    catalog.search = async ({ offset = 0 }) => {
      requests.push(offset)
      if (!offset) return { source: 'engine', total: 6, items: members.slice(0, 3).map(m => m.item), nextOffset: 3 }
      return new Promise(resolve => { release = resolve })
    }
    let published = false
    const pending = read(catalog).then(result => { published = true; return result })
    await Promise.resolve(); await Promise.resolve()
    expect(published).toBe(false); expect(requests).toEqual([0, 3])
    release({ source: 'engine', total: 6, items: members.slice(3).map(m => m.item) })
    expect(await pending).toEqual({ status: 'ready', sets: [set] })
  })
  it('keeps complete empty and incomplete/duplicate-slot families ungrouped', async () => {
    expect(await read(client([]))).toEqual({ status: 'ready', sets: [] })
    expect(await read(client(members.slice(0, 5)))).toEqual({ status: 'ready', sets: [] })
    expect(await read(client(members.map(m => ({ ...m, slot: 1 }))))).toEqual({ status: 'ready', sets: [] })
  })
  it('rejects fixture source, missing completeness and truncated/duplicate/inconsistent paging', async () => {
    const base = { source: 'engine' as const, total: 6, items: members.map(m => m.item) }
    for (const result of [
      { ...base, source: 'display-fixture' as const }, { ...base, total: undefined }, { ...base, total: 7 },
      { ...base, items: [...base.items.slice(0, 5), base.items[0]!] }, { ...base, nextOffset: 6 },
      { ...base, items: [], nextOffset: 3 }, { ...base, total: 2 }, { ...base, unavailable: 'missing' },
    ]) {
      const catalog = client(); catalog.search = async () => result
      expect(await read(catalog)).toEqual({ status: 'unavailable' })
    }
    const fixture = { ...client(), source: 'display-fixture' as const }
    expect(await read(fixture)).toEqual({ status: 'unavailable' })
    const changing = client()
    changing.search = async ({ offset }) => offset ? { ...base, total: 7, items: base.items.slice(3) } : { ...base, items: base.items.slice(0, 3), nextOffset: 3 }
    expect(await read(changing)).toEqual({ status: 'unavailable' })
  })
  it('treats unavailable/rejected/absent metadata as unavailable and boosters as not an implant set', async () => {
    const missing = client(); missing.loadout = undefined
    expect(await read(missing)).toEqual({ status: 'unavailable' })
    const rejected = client(); rejected.loadout = async () => { throw new Error('private diagnostics') }
    expect(await read(rejected)).toEqual({ status: 'unavailable' })
    const unavailable = client(); unavailable.loadout = async () => ({ status: 'unavailable', reason: 'private diagnostics' })
    expect(await read(unavailable)).toEqual({ status: 'unavailable' })
    const booster = client(); booster.loadout = async () => ({ status: 'available', value: { kind: 'booster', slot: 1 } })
    expect(await read(booster)).toEqual({ status: 'ready', sets: [] })
  })
  it('does not publish an aborted complete scan', async () => {
    const abort = new AbortController(), catalog = client(), search = catalog.search
    catalog.search = async request => { const result = await search(request); abort.abort(); return result }
    expect(await readImplantSets(catalog, abort.signal)).toEqual({ status: 'unavailable' })
  })
  it('keeps a verified family when another family lacks metadata', async () => {
    const other = members.map(({ item, slot }) => ({
      item: { ...item, typeId: item.typeId + 100, englishName: item.englishName.replace('P2cSynthetic', 'OtherSynthetic') }, slot,
    }))
    const catalog = client([...members, ...other]), loadout = catalog.loadout!
    catalog.loadout = id => id === other[0]!.item.typeId
      ? Promise.resolve({ status: 'unavailable', reason: 'synthetic missing slot' }) : loadout(id)
    expect(await read(catalog)).toEqual({ status: 'ready', sets: [set] })
  })
  it('rechecks exact current ID/canonical name/kind/slot before activation', async () => {
    expect(await verifyImplantSet(client(), set)).toBe(true)
    const changed = client(); changed.loadout = async () => ({ status: 'available', value: { kind: 'implant', slot: 8 } })
    expect(await verifyImplantSet(changed, set)).toBe(false)
    const renamed = client(), type = renamed.type
    renamed.type = async id => { const result = await type(id); return result.status === 'available' ? { ...result, value: { ...result.value, englishName: 'Changed' } } : result }
    expect(await verifyImplantSet(renamed, set)).toBe(false)
    const rejected = client(); rejected.type = async () => { throw new Error('private') }
    expect(await verifyImplantSet(rejected, set)).toBe(false)
    expect(await verifyImplantSet(client(), { ...set, members: [] })).toBe(false)
  })
})
