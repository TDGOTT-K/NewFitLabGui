import { describe, expect, it } from 'vitest'
import { matchesOfficialName, officialName } from './localization'
import { decodeCatalogPage, decodeTypeInfo } from '../engine/host-contract'
import { HostCatalogAdapter } from './host'
import { buildCatalogTree } from './tree'
import { exampleFits, filterFits } from '../library/model'
import type { HostBridge, HostReply } from '../engine/host-contract'

const type = { typeId: 587, name: 'Rifter', groupId: 25, categoryId: 6, published: true,
  names: { en: 'Rifter', zh: '裂谷级', ja: 'リフター', de: 'Rifter', ru: 'Rifter', fr: 'Rifter' },
  groupNames: { en: 'Frigate', zh: '护卫舰' }, categoryNames: { en: 'Ship', zh: '舰船' } }
const attribute = { name: 'internalCpu', displayName: { en: 'CPU', zh: 'CPU' }, unitId: 59,
  unit: { displayName: { en: 'teraflops', zh: '万亿次浮点运算' } } }
const details = { type, groupName: 'Frigate', rack: null, attributes: { 48: 130 }, requiredSkills: [], attributeInfo: { 48: attribute } }
const ok = (result: unknown): HostReply => ({ ok: true, result })
const bridge: HostBridge = {
  engineInfo: async () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'test', dataBuild: 1, dataSourceSha256: 'fixture',
    unsupported: [], categories: [{ categoryId: 6, groups: [{ groupId: 25, name: 'Frigate', published: true }] }] }),
  catalogType: async () => ok(details), searchCatalog: async () => ok({ total: 1, offset: 0, types: [type] }),
  catalogCharges: async () => ok({ total: 1, offset: 0, types: [type] }), evaluateFit: async () => ok({}),
}

describe('official additive Host localization', () => {
  it('selects six official languages for seven UI locales, with English-only fallback', () => {
    expect(officialName(type.names, 'zh-CN')).toBe('裂谷级')
    expect(officialName(type.names, 'zh-TW')).toBe('裂谷級')
    expect(officialName(type.names, 'ja')).toBe('リフター')
    for (const locale of ['en', 'de', 'ru', 'fr'] as const) expect(officialName(type.names, locale)).toBe('Rifter')
    expect(officialName({ en: 'English', zh: '中文' }, 'ja')).toBe('English')
    expect(officialName({ zh: '中文' }, 'fr')).toBeUndefined()
    expect(officialName({}, 'zh-TW')).toBeUndefined()
    expect(officialName({ en: 'dimensionless', zh: '' }, 'zh-CN')).toBe('')
    expect(officialName({}, 'ru', type.name)).toBe('Rifter')
  })
  it('matches every raw alias and the displayed official Traditional Chinese name with unchanged prefix semantics', () => {
    const before = JSON.stringify(type)
    for (const alias of [type.name, ...Object.values(type.names)]) {
      expect(matchesOfficialName(type.names, type.name, alias.toUpperCase(), true)).toBe(true)
    }
    const displayed = officialName(type.names, 'zh-TW')!
    expect(displayed).not.toBe(type.names.zh)
    expect(matchesOfficialName(type.names, type.name, displayed)).toBe(true)
    expect(matchesOfficialName(type.names, type.name, displayed.slice(0, 2), true)).toBe(true)
    expect(matchesOfficialName(type.names, type.name, displayed.slice(1))).toBe(true)
    expect(matchesOfficialName(type.names, type.name, displayed.slice(1), true)).toBe(false)
    expect(matchesOfficialName(type.names, type.name, 'リフ', true)).toBe(true)
    expect(matchesOfficialName(type.names, type.name, '谷')).toBe(true)
    expect(matchesOfficialName(type.names, type.name, '谷', true)).toBe(false)
    expect(JSON.stringify(type)).toBe(before)
  })
  it('derives an alias only from present official zh, never English, another locale or a missing-map fallback', () => {
    const english = 'English 级', converted = 'English 級'
    for (const names of [undefined, {}, { en: english }, { ja: english }, { zh: '', en: english }]) {
      expect(matchesOfficialName(names, english, english)).toBe(true)
      expect(matchesOfficialName(names, english, converted)).toBe(false)
      expect(matchesOfficialName(names, english, '裂谷級')).toBe(false)
      expect(matchesOfficialName(names, english, '')).toBe(true)
    }
    expect(matchesOfficialName({ zh: type.names.zh }, type.name, officialName(type.names, 'zh-TW')!, true)).toBe(true)
  })
  it('finds the displayed official zh-TW name at both local consumer seams without changing identities or opaque text', async () => {
    // Synthetic filtering seam only: this bridge does not assert ship/ammo compatibility.
    const before = JSON.stringify({ type, details, exampleFits })
    const client = new HostCatalogAdapter(bridge)
    const displayed = officialName(type.names, 'zh-TW')!
    const result = await client.search({ query: displayed, filter: { moduleTypeId: 2889 } })
    expect(result.items).toMatchObject([{ typeId: 587, englishName: type.name, names: type.names,
      path: ['Category 6', 'Frigate'], pathNames: [type.categoryNames, type.groupNames] }])
    const fit = { ...exampleFits[0]!, name: 'opaque 级', notes: 'opaque 级', tags: ['opaque 级'] }
    expect(filterFits([fit], null, [], displayed, { 587: result.items[0]! })).toEqual([fit])
    expect(filterFits([fit], null, [], 'opaque 級', { 587: result.items[0]! })).toEqual([])
    expect(fit).toMatchObject({ name: 'opaque 级', notes: 'opaque 级', tags: ['opaque 级'] })
    expect(JSON.stringify({ type, details, exampleFits })).toBe(before)
  })
  it('keeps local charge filtering page-bounded with raw offsets, no query fanout and in-flight cancellation', async () => {
    const calls: unknown[] = []
    const controller = new AbortController()
    const client = new HostCatalogAdapter({ ...bridge,
      searchCatalog: async () => { throw new Error('Local charge filtering must not search the remote catalog') },
      catalogCharges: async request => {
        calls.push(request)
        if (request.offset === 2) controller.abort()
        return ok({ total: 3, offset: request.offset, types: [type] })
      },
    })
    const displayed = officialName(type.names, 'zh-TW')!
    expect(await client.search({ query: displayed, mode: 'prefix', filter: { moduleTypeId: 2889 } }))
      .toMatchObject({ items: [{ typeId: 587 }], nextOffset: 1 })
    const empty = await client.search({ query: 'missing', offset: 1, filter: { moduleTypeId: 2889 } })
    expect(empty).toEqual({ items: [], source: 'engine', nextOffset: 2 })
    await expect(client.search({ query: displayed, offset: 2, filter: { moduleTypeId: 2889 }, signal: controller.signal }))
      .rejects.toThrow(/abort/i)
    await expect(client.search({ query: displayed, filter: { moduleTypeId: 2889 }, signal: controller.signal }))
      .rejects.toThrow(/abort/i)
    expect(calls).toEqual([0, 1, 2].map(offset => ({ moduleTypeId: 2889, offset, limit: 500 })))
  })
  it('finds the displayed English fallback in local charge and library filters when the map lacks en', async () => {
    const partial = { ...type, names: { zh: '裂谷级' } }
    expect(officialName(partial.names, 'en', partial.name)).toBe('Rifter')
    expect(matchesOfficialName(partial.names, partial.name, 'RIF', true)).toBe(true)
    expect(matchesOfficialName(partial.names, partial.name, 'ift')).toBe(true)
    expect(matchesOfficialName(partial.names, partial.name, 'ift', true)).toBe(false)
    const client = new HostCatalogAdapter({ ...bridge,
      catalogCharges: async () => ok({ total: 1, offset: 0, types: [partial] }),
      catalogType: async () => ok({ ...details, type: partial }),
    })
    expect((await client.search({ query: 'Rifter', filter: { moduleTypeId: 2889 } })).items.map(item => item.typeId)).toEqual([587])
    const item = await client.type(587)
    expect(item.status).toBe('available')
    if (item.status !== 'available') throw new Error('Expected public identity')
    const fit = { ...exampleFits[0]!, name: 'opaque', notes: 'opaque', tags: [] }
    expect(filterFits([fit], null, [], 'Rifter', { 587: item.value })).toEqual([fit])
  })
  it('retains raw metadata and canonical paths while tree labels keep independent official maps', async () => {
    const client = new HostCatalogAdapter(bridge)
    const page = await client.search({ query: 'リフ' })
    expect(page.items[0]).toMatchObject({ names: type.names, path: ['Category 6', 'Frigate'],
      pathNames: [type.categoryNames, type.groupNames] })
    const tree = buildCatalogTree(page.items)
    expect(tree.children[0]?.names).toEqual(type.categoryNames)
    expect(tree.children[0]?.children[0]?.names).toEqual(type.groupNames)
    expect(await client.type(587)).toMatchObject({ status: 'available', value: { attributes: { 48: 130 }, attributeInfo: { 48: attribute } } })
    expect((await client.search({ query: '谷', filter: { moduleTypeId: 2889 } })).items.map(item => item.typeId)).toEqual([587])
  })
  it.each([null, { en: 7 }, { 'zh-TW': 'synthetic' }, { xx: 'unknown language' }])('rejects malformed official maps: %j', names => {
    expect(() => decodeCatalogPage({ total: 1, offset: 0, types: [{ ...type, names }] })).toThrow(/invalid fit-eval-v1/)
  })
  it('rejects a partial additive summary or invalid attribute/unit metadata', () => {
    const partial = { ...type } as Partial<typeof type>
    delete partial.groupNames
    expect(() => decodeCatalogPage({ total: 1, offset: 0, types: [partial] })).toThrow()
    for (const entry of [{ ...attribute, unitId: -1 }, { ...attribute, unit: null },
      { ...attribute, displayName: { en: 7 } }, { ...attribute, unit: { displayName: { zh: false } } }]) {
      expect(() => decodeTypeInfo({ ...details, attributeInfo: { 48: entry } })).toThrow()
    }
    expect(() => decodeTypeInfo({ ...details, attributeInfo: { 999: attribute } })).toThrow()
  })
})
