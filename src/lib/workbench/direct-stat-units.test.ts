import { describe, expect, it } from 'vitest'
import { directStatAttributes, directStatUnit, stat } from './stats'
import samples from './direct-stat-units.fixture.json'
import type { CatalogItem } from '../catalog/types'
import type { HostAttributeInfo, HostNames } from '../catalog/metadata'
import { officialName } from '../catalog/localization'
import { languages, type Language } from '../i18n/languages'

const locales = Object.keys(languages) as Language[]
const hull: CatalogItem = { typeId: 587, name: 'Synthetic Rifter', englishName: 'Synthetic Rifter', groupId: 25, path: [],
  attributeInfo: Object.fromEntries(samples.samples.map(sample => [sample.id,
    { name: sample.name, displayName: {}, unitId: sample.unitId, unit: { displayName: sample.unitNames } }])) }

it('limits the direct final-attribute mapping to the nine independently evidenced quantities', () => {
  expect(directStatAttributes).toEqual(Object.fromEntries(samples.samples.map(({ key, id, name, unitId }) => [key, { id, name, unitId }])))
  for (const key of ['resist.shield.em', 'cap.recharge_s', 'speed.max', 'shield.recharge_peak_hp_s', 'cap.recharge_peak_gj_s', 'dps.total', '__proto__']) {
    expect(directStatUnit(hull, 587, key)).toBeUndefined()
  }
})
describe.each(samples.samples)('$key direct official unit', sample => {
  const attribute = hull.attributeInfo![sample.id]!
  const withAttribute = (value: HostAttributeInfo): CatalogItem => ({ ...hull, attributeInfo: { [sample.id]: value } })
  it('uses the complete official label in seven locales, with no metadata mutation or numeric dependency', () => {
    const before = JSON.stringify(hull)
    expect(directStatUnit(hull, 587, sample.key)).toBe(attribute.unit!.displayName)
    for (const locale of locales) expect(officialName(directStatUnit(hull, 587, sample.key), locale)).toBe(officialName(sample.unitNames, locale))
    expect(directStatUnit({ ...hull, attributes: { [sample.id]: 999999 } }, 587, sample.key)).toBe(attribute.unit!.displayName)
    expect(JSON.stringify(hull)).toBe(before)
  })
  it('rejects stale hull/client payloads, absent metadata and incorrect attribute/name/unit identity', () => {
    for (const invalid of [null, undefined, { ...hull, typeId: 588 }, { ...hull, attributeInfo: undefined },
      { ...hull, attributeInfo: {} }, { ...hull, attributeInfo: { [sample.id + 1]: attribute } },
      ...[{ ...attribute, name: 'not' + sample.name }, { ...attribute, unitId: sample.unitId + 1 },
        { ...attribute, unitId: null, unit: null }, { ...attribute, unit: null }].map(withAttribute)]) {
      expect(directStatUnit(invalid, 587, sample.key)).toBeUndefined()
    }
  })
  it('preserves English fallback/OpenCC, meaningful empty and absent labels as distinct metadata', () => {
    const names = (displayName: HostNames) => directStatUnit(withAttribute({ ...attribute, unit: { displayName } }), 587, sample.key)
    for (const locale of locales) {
      expect(officialName(names({ en: sample.unitNames.en }), locale)).toBe(sample.unitNames.en)
      expect(officialName(names({ en: '' }), locale)).toBe('')
      expect(officialName(names({}), locale)).toBeUndefined()
    }
    expect(officialName(names({ ja: sample.unitNames.ja }), 'ru')).toBeUndefined()
    expect(officialName(names({ zh: '体积单位', en: 'English' }), 'zh-TW')).toBe('體積單位')
  })
  it('preserves final numeric values, real zero, missing, unsupported and nonfinite boundaries independently of units', () => {
    const result = { items: {}, issues: [], stats: { [sample.key]: 123.5 } }
    expect(stat(result, sample.key)).toBe(123.5)
    expect(stat({ ...result, stats: { [sample.key]: 0 } }, sample.key)).toBe(0)
    expect(stat({ ...result, stats: {} }, sample.key)).toBeUndefined()
    for (const value of [NaN, Infinity, -Infinity]) expect(stat({ ...result, stats: { [sample.key]: value } }, sample.key)).toBeUndefined()
    for (const key of [sample.key, sample.key.split('.')[0]!]) expect(stat({ ...result, unsupported: [key] }, sample.key)).toBeUndefined()
  })
})
