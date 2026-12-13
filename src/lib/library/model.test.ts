import { describe, expect, it } from 'vitest'
import { buildTree, exampleCatalog, exampleFits, filterFits, libraryTree, matchesScope, scopedTags, UNTAGGED, SHIP_ROOT, FACTION_LOGOS } from './model'
import { languages, type Language } from '../i18n/languages'
import { t } from '../i18n/keyed/messages'
import official from '../catalog/official-test-fixture.json'
import type { CatalogItem } from '../catalog/types'

describe('fixed example library', () => {
  const entry = official.items[0]!.type
  const item: CatalogItem = { typeId: entry.typeId, name: entry.name, englishName: entry.name,
    names: entry.names, groupId: entry.groupId, path: ['Category 6', 'Frigate'] }

  it('keeps canonical root, faction identities, keys, ordering and filters independent of presentation', () => {
    expect(SHIP_ROOT).toBe('舰船')
    expect(FACTION_LOGOS).toEqual({ '艾玛': 500003, '加达里': 500001, '盖伦特': 500004, '米玛塔尔': 500002 })
    const before = JSON.stringify({ exampleFits, exampleCatalog, libraryTree, FACTION_LOGOS })
    const fit = exampleFits[0]!, scope = { path: [SHIP_ROOT, '护卫舰'] }, tags = ['参考']
    for (const locale of Object.keys(languages) as Language[]) {
      expect(t(locale, 'library.fitCount', { visible: 1, count: 1 })).toContain('1')
      expect(t(locale, 'library.untagged')).not.toBe(UNTAGGED)
      expect(filterFits(exampleFits, scope, tags, 'Rifter', { 587: item })).toEqual([fit])
      for (const name of Object.values(entry.names)) {
        expect(filterFits(exampleFits, { hullId: 587 }, [], name, { 587: item })).toEqual([fit])
      }
      expect(filterFits(exampleFits, scope, tags, 'Rifter', {})).toEqual([])
      expect(scopedTags(exampleFits, scope)).toEqual(tags)
      expect(libraryTree.children[0]!.key).toBe(JSON.stringify([SHIP_ROOT]))
      expect(JSON.stringify({ exampleFits, exampleCatalog, libraryTree, FACTION_LOGOS })).toBe(before)
      expect(scope).toEqual({ path: ['舰船', '护卫舰'] })
      expect(tags).toEqual(['参考'])
    }
  })

  it('uses only the non-personal reference fitting', () => {
    expect(exampleFits.map(fit => fit.id)).toEqual(['visual-rifter'])
    expect(exampleFits[0]?.notes).toBe('固定视觉样例，不含个人存档')
    expect(exampleCatalog.every(hull => Object.keys(hull).sort().join(',') === 'en,id,name,path')).toBe(true)
  })

  it('groups and sorts the public display-only catalog, with unlisted hulls last', () => {
    expect(libraryTree.children.map(branch => branch.name)).toEqual(['舰船', '未列入市场'])
    expect(libraryTree.children[0]?.children.map(branch => branch.name)).toEqual([
      '采矿驳船', '穿梭机', '护卫舰', '旗舰', '轻型护卫舰', '驱逐舰', '特别版舰船', '巡洋舰',
      '运载舰和工业舰', '战列舰', '战列巡洋舰',
    ])
    expect(buildTree([]).children).toEqual([])
  })

  it('filters by category prefixes and explicit hull identity', () => {
    const fit = exampleFits[0]!
    expect(matchesScope(fit, { path: ['舰船', '护卫舰'] })).toBe(true)
    expect(matchesScope(fit, { path: ['舰船', '巡洋舰'] })).toBe(false)
    expect(matchesScope(fit, { hullId: 587 })).toBe(true)
    expect(matchesScope(fit, { hullId: 999999 })).toBe(false)
  })

  it('searches fitting, localized hull, English hull, tags and notes', () => {
    for (const query of ['参考装配', '裂谷', ' RIFTER ', '参考', '不含个人存档', '']) {
      expect(filterFits(exampleFits, null, [], query)).toEqual(exampleFits)
    }
    expect(filterFits(exampleFits, null, [], 'unmatched')).toEqual([])
    expect(filterFits(exampleFits, { path: ['舰船', '巡洋舰'] }, ['参考'], 'rifter')).toEqual([])
  })

  describe.each([
    { source: 'local', items: undefined, hull: '裂谷级' },
    { source: 'Host', items: { 587: item }, hull: 'Rifter' },
  ])('$source Library search', ({ items, hull }) => {
    it('matches hull ID substrings within the current scope and all selected tags', () => {
      for (const query of [' 587 ', '58', '87']) {
        expect(filterFits(exampleFits, { hullId: 587 }, ['参考'], query, items)).toEqual(exampleFits)
      }
      for (const query of ['588', 'visual-rifter', '护卫舰', '587 参考']) {
        expect(filterFits(exampleFits, null, [], query, items)).toEqual([])
      }
      expect(filterFits(exampleFits, { hullId: 582 }, [], '587', items)).toEqual([])
      expect(filterFits(exampleFits, null, ['参考', 'missing'], '58', items)).toEqual([])
    })

    it('joins only the raw hull name, ordered tags and notes after the fitting name', () => {
      for (const query of ['参考 固定视觉', '装配 ' + hull, hull + ' 参考']) {
        expect(filterFits(exampleFits, null, [], query, items)).toEqual(exampleFits)
      }
      for (const query of ['个人存档 参考', '参考  固定视觉', '裂谷级 Rifter', 'リフター 参考']) {
        expect(filterFits(exampleFits, null, [], query, items)).toEqual([])
      }
      const fit = { ...exampleFits[0]!, name: 'Opaque {name}', tags: ['One', '$&'], notes: 'Two  words' }
      const search = (query: string) => filterFits([fit], null, ['$&', 'One'], query, items)
      expect(search('  {NAME} ' + hull + ' ONE $& two  WORDS  ')).toEqual([fit])
      expect(search('$& One Two')).toEqual([])
      expect(search('$& Two words')).toEqual([])
    })

    it('retains the empty tag slot and searches through the last tag with no notes', () => {
      const untagged = { ...exampleFits[0]!, tags: [], notes: 'Only notes' }
      const noNotes = { ...exampleFits[0]!, tags: ['One', 'Two'], notes: '' }
      expect(filterFits([untagged], null, [UNTAGGED], hull + '  Only', items)).toEqual([untagged])
      expect(filterFits([untagged], null, [], hull + ' Only', items)).toEqual([])
      expect(filterFits([noNotes], null, [], hull + ' One Two', items)).toEqual([noNotes])
    })
  })

  it('does not infer hull identity from an unavailable Host entry, unknown ID or non-ship item', () => {
    const fit = { ...exampleFits[0]!, name: 'Opaque' }
    for (const query of ['587', 'Opaque 裂谷级', 'Rifter', 'undefined']) {
      expect(filterFits([fit], null, [], query, {})).toEqual([])
    }
    expect(filterFits([fit], null, [], '参考 固定视觉', {})).toEqual([fit])
    const unknown = { ...fit, shipId: 999999 }
    expect(filterFits([unknown], null, [], '999999')).toEqual([])
    const other = official.items[1]!.type
    const nonShip = { ...fit, shipId: other.typeId }
    const items = { [other.typeId]: { ...other, englishName: other.name, path: ['Category 7'] } }
    expect(filterFits([nonShip], null, [], String(other.typeId), items)).toEqual([])
    expect(filterFits([nonShip], null, [], 'Opaque ' + other.name, items)).toEqual([])
  })

  it('combines scope, search and all selected tags without changing examples', () => {
    expect(filterFits(exampleFits, { hullId: 587 }, ['参考'], 'rifter')).toEqual(exampleFits)
    expect(filterFits(exampleFits, null, ['参考', 'missing'], '')).toEqual([])
    expect(scopedTags(exampleFits, { hullId: 587 })).toEqual(['参考'])
    expect(scopedTags(exampleFits, { hullId: 999999 })).toEqual([])
    const untagged = { ...exampleFits[0]!, id: 'test-only', tags: [] }
    expect(scopedTags([...exampleFits, untagged], null)).toEqual(['参考', UNTAGGED])
    expect(filterFits([...exampleFits, untagged], null, [UNTAGGED], '')).toEqual([untagged])
    expect(exampleFits[0]?.tags).toEqual(['参考'])
  })
})
