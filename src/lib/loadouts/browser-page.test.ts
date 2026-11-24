import { describe, expect, it } from 'vitest'
import type { CatalogClient, CatalogItem, LoadoutSlot } from '../catalog/types'
import { loadBrowserPage } from './browser-page'
import { PlanBrowserNavigation } from './browser.svelte'

// Deliberately synthetic exact-metadata adapters, not Host or OS evidence.
const item = (typeId: number): CatalogItem => ({ typeId, name: 'Booster implant misleading name', englishName: 'Synthetic', groupId: 1, path: ['Category 20'] })
const signal = () => new AbortController().signal
function client(slots: Record<number, LoadoutSlot | null>, source: 'engine' | 'display-fixture' | 'unavailable' = 'engine'): CatalogClient {
  return {
    search: async () => ({ source, items: Object.keys(slots).map(id => item(Number(id))) }),
    loadout: async (id: number) => slots[id] ? { status: 'available', value: slots[id]! } : { status: 'unavailable', reason: 'synthetic' },
    type: async () => ({ status: 'unavailable', reason: 'synthetic' }),
    charges: async () => ({ status: 'unavailable', reason: 'synthetic' }),
    rack: async () => ({ status: 'unavailable', reason: 'synthetic' }),
    requirements: async () => ({ status: 'unavailable', reason: 'synthetic' }),
  }
}
describe('plan browser navigation ownership', () => {
  it('starts at implants/all and keeps queries independent for each kind/slot', () => {
    const nav = new PlanBrowserNavigation()
    expect([nav.kind, nav.slot, nav.view.query]).toEqual(['implant', null, ''])
    nav.view.query = 'all implants'; nav.view.scroll = 37
    nav.select('booster'); nav.view.query = 'all boosters'
    nav.select('implant', 1); nav.view.query = 'one'; nav.view.scroll = 82
    nav.select('implant', 2); nav.view.query = 'two'
    nav.select('implant', 1); expect([nav.view.query, nav.view.scroll]).toEqual(['one', 82])
    nav.select('implant'); expect([nav.view.query, nav.view.scroll]).toEqual(['all implants', 37])
    nav.select('booster', 3); expect(nav.view.query).toBe(''); nav.view.query = 'third'
    nav.select('booster'); expect(nav.view.query).toBe('all boosters')
    nav.select('booster', 3); expect(nav.view.query).toBe('third')
  })
  it('does not share mutable views between owners or allocate drafts/storage', () => {
    const fitting = new PlanBrowserNavigation(), characters = new PlanBrowserNavigation()
    fitting.select('booster', 3); fitting.view.query = 'Fitting'; fitting.view.scroll = 91
    expect([characters.kind, characters.slot, characters.view.query, characters.view.scroll]).toEqual(['implant', null, '', 0])
    characters.select('booster', 3); characters.view.query = 'Characters'
    expect(fitting.view.query).toBe('Fitting')
  })
})
describe('authoritative plan browser admission', () => {
  it('admits exact kind and slot, never names, category membership or page counts', async () => {
    const catalog = client({ 1: { kind: 'implant', slot: 1 }, 2: { kind: 'implant', slot: 2 }, 3: { kind: 'booster', slot: 3 } })
    expect((await loadBrowserPage(catalog, '', { kind: 'implant', slot: null }, signal())).items.map(i => i.typeId)).toEqual([1, 2])
    expect((await loadBrowserPage(catalog, '', { kind: 'implant', slot: 2 }, signal())).items.map(i => i.typeId)).toEqual([2])
    expect((await loadBrowserPage(catalog, '', { kind: 'booster', slot: 3 }, signal())).items.map(i => i.typeId)).toEqual([3])
  })
  it('distinguishes genuine successful empty from unresolved metadata', async () => {
    expect(await loadBrowserPage(client({}), '', { kind: 'implant', slot: null }, signal())).toEqual({ items: [], nextOffset: undefined, metadataUnavailable: false })
    expect(await loadBrowserPage(client({ 1: null }), '', { kind: 'implant', slot: null }, signal())).toEqual({ items: [], nextOffset: undefined, metadataUnavailable: true })
  })
  it('retains verified rows while disclosing unavailable metadata', async () => {
    const result = await loadBrowserPage(client({ 1: null, 2: { kind: 'implant', slot: 2 } }), '', { kind: 'implant', slot: null }, signal())
    expect(result.items.map(i => i.typeId)).toEqual([2]); expect(result.metadataUnavailable).toBe(true)
  })
  it('does not misclassify known opposite kind as unavailable', async () => {
    const result = await loadBrowserPage(client({ 1: { kind: 'booster', slot: 1 } }), '', { kind: 'implant', slot: null }, signal())
    expect(result.items).toEqual([]); expect(result.metadataUnavailable).toBe(false)
  })
  for (const slot of [0, -1, 1.5, 1001, NaN]) it(`rejects invalid declared slot ${slot}`, async () => {
    const result = await loadBrowserPage(client({ 1: { kind: 'implant', slot } }), '', { kind: 'implant', slot: null }, signal())
    expect(result.items).toEqual([]); expect(result.metadataUnavailable).toBe(true)
  })
  it('does not treat the 10/3 presentation selectors as an exhaustive metadata rule', async () => {
    const result = await loadBrowserPage(client({ 1: { kind: 'booster', slot: 4 } }), '', { kind: 'booster', slot: null }, signal())
    expect(result.items.map(i => i.typeId)).toEqual([1])
  })
  for (const source of ['display-fixture', 'unavailable'] as const) it(`rejects ${source} rows before metadata lookup`, async () => {
    let calls = 0
    const catalog = client({ 1: { kind: 'implant', slot: 1 } }, source)
    catalog.loadout = async () => { calls++; throw new Error('must not run') }
    await expect(loadBrowserPage(catalog, '', { kind: 'implant', slot: null }, signal())).rejects.toThrow('unavailable')
    expect(calls).toBe(0)
  })
  it('handles rejected metadata without exposing exception text or losing verified siblings', async () => {
    const catalog = client({ 1: null, 2: { kind: 'implant', slot: 1 } })
    catalog.loadout = async id => { if (id === 1) throw new Error('private provider text'); return { status: 'available', value: { kind: 'implant', slot: 1 } } }
    const result = await loadBrowserPage(catalog, '', { kind: 'implant', slot: null }, signal())
    expect(result.items.map(i => i.typeId)).toEqual([2]); expect(result.metadataUnavailable).toBe(true)
  })
  it('preserves Host continuation offset even when a page has no admitted rows', async () => {
    const catalog = client({})
    let request: unknown
    catalog.search = async query => { request = query; return { items: [item(3)], source: 'engine', total: 800, nextOffset: 500 } }
    catalog.loadout = async () => ({ status: 'available', value: { kind: 'booster', slot: 3 } })
    const abort = signal(), result = await loadBrowserPage(catalog, 'opaque', { kind: 'implant', slot: 1 }, abort, 12)
    expect(result).toEqual({ items: [], nextOffset: 500, metadataUnavailable: false })
    expect(request).toEqual({ query: 'opaque', filter: { path: ['Category 20'] }, offset: 12, signal: abort })
  })
  it('stops queuing metadata lookups after an in-flight lookup is superseded', async () => {
    const abort = new AbortController(), catalog = client({ 1: null, 2: null }); const calls: number[] = []
    catalog.loadout = async id => { calls.push(id); abort.abort(); return { status: 'available', value: { kind: 'implant', slot: 1 } } }
    await expect(loadBrowserPage(catalog, '', { kind: 'implant', slot: null }, abort.signal)).rejects.toThrow()
    expect(calls).toEqual([1])
  })
  it('rejects absent capability and search errors, not successful empty', async () => {
    const catalog = client({}); catalog.loadout = undefined
    await expect(loadBrowserPage(catalog, '', { kind: 'implant', slot: null }, signal())).rejects.toThrow('unavailable')
    const failing = client({}); failing.search = async () => { throw new Error('synthetic rejection') }
    await expect(loadBrowserPage(failing, '', { kind: 'implant', slot: null }, signal())).rejects.toThrow('synthetic rejection')
  })
})
