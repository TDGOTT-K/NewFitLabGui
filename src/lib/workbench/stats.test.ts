import { describe, expect, it } from 'vitest'
import { stat, resources, defenses, shipStats, maximumSpeedUnit, resourceUnit, resourceReading } from './stats'
import type { FitResult, FitStatInfo } from '../engine/types'
import type { CatalogItem } from '../catalog/types'
import type { HostNames } from '../catalog/metadata'
import { officialName } from '../catalog/localization'
import { languages, type Language } from '../i18n/languages'
import official from '../catalog/official-test-fixture.json'

const item = official.items[0]!
const hull: CatalogItem = { ...item.type, englishName: item.type.name, path: [],
  attributes: item.attributes as CatalogItem['attributes'], attributeInfo: item.attributeInfo as CatalogItem['attributeInfo'] }
const speed = hull.attributeInfo![37]!, speedNames = speed.unit!.displayName
describe('Host display stats', () => {
  const result: FitResult = { items: {}, issues: [], stats: { 'cpu.used': 0, 'hp.shield': 123, 'cap.stability': 5 }, unsupported: ['cap.stability'] }
  it('preserves real zero and omits missing/unsupported/nonfinite results', () => {
    expect(stat(result, 'cpu.used')).toBe(0)
    expect(stat(result, 'hp.shield')).toBe(123)
    expect(stat(result, 'cpu.total')).toBeUndefined()
    expect(stat(result, 'cap.stability')).toBeUndefined()
    expect(stat({ ...result, stats: { bad: NaN } }, 'bad')).toBeUndefined()
    expect(stat(null, 'cpu.used')).toBeUndefined()
  })
  it('uses the documented derived names and units', () => {
    expect(resources.map(resource => resource.key)).toEqual(['cpu', 'pg', 'calibration'])
    expect(resources.map(resource => resource.unit)).toEqual([undefined, undefined, ''])
    expect(defenses.map(defense => defense.key)).toEqual(['shield', 'armor', 'hull'])
    expect(shipStats).toContainEqual(expect.objectContaining({ key: 'cap.recharge_s', unit: 's' }))
    expect(shipStats).toContainEqual(expect.objectContaining({ key: 'lock.range', unit: undefined }))
  })
  it('uses only the current hull attribute37/maxVelocity/unit11 official names, without mutation', () => {
    const before = JSON.stringify(hull)
    expect(maximumSpeedUnit(hull, 587)).toBe(hull.attributeInfo![37]!.unit!.displayName)
    for (const locale of Object.keys(languages) as Language[]) {
      expect(officialName(maximumSpeedUnit(hull, 587), locale)).toBe(officialName(speedNames, locale))
    }
    expect(JSON.stringify(hull)).toBe(before)
    expect(maximumSpeedUnit(null, 587)).toBeUndefined()
    expect(maximumSpeedUnit(hull, 588)).toBeUndefined()
    expect(maximumSpeedUnit({ ...hull, attributeInfo: undefined }, 587)).toBeUndefined()
    expect(maximumSpeedUnit({ ...hull, attributeInfo: { 38: speed } }, 587)).toBeUndefined()
    for (const invalid of [{ ...speed, name: 'notMaxVelocity' }, { ...speed, unitId: 12 },
      { ...speed, unitId: null, unit: null }, { ...speed, unit: null }]) {
      expect(maximumSpeedUnit({ ...hull, attributeInfo: { 37: invalid } }, 587)).toBeUndefined()
    }
  })
  it('keeps official English fallback, explicit empty unit and absent metadata distinct', () => {
    const names = (displayName: HostNames) =>
      maximumSpeedUnit({ ...hull, attributeInfo: { 37: { ...speed, unit: { displayName } } } }, 587)
    for (const locale of Object.keys(languages) as Language[]) {
      expect(officialName(names({ en: speedNames.en }), locale)).toBe(speedNames.en)
      expect(officialName(names({ en: '' }), locale)).toBe('')
      expect(officialName(names({}), locale)).toBeUndefined()
    }
    expect(officialName(names({ ru: speedNames.ru }), 'de')).toBeUndefined()
  })
  it('never derives or converts the computed value from hull metadata, including zero and unsupported', () => {
    const computed: FitResult = { items: {}, issues: [], stats: { 'speed.max': 512.5 } }
    expect(computed.stats['speed.max']).not.toBe(hull.attributes![37])
    expect(stat(computed, 'speed.max')).toBe(512.5)
    expect(maximumSpeedUnit({ ...hull, attributes: { 37: 999999 } }, 587)).toBe(maximumSpeedUnit(hull, 587))
    expect(stat({ ...computed, stats: { 'speed.max': 0 } }, 'speed.max')).toBe(0)
    expect(stat({ ...computed, stats: {} }, 'speed.max')).toBeUndefined()
    expect(stat({ ...computed, unsupported: ['speed.max'] }, 'speed.max')).toBeUndefined()
    expect(stat({ ...computed, unsupported: ['speed'] }, 'speed.max')).toBeUndefined()
    for (const value of [NaN, Infinity, -Infinity]) expect(stat({ ...computed, stats: { 'speed.max': value } }, 'speed.max')).toBeUndefined()
  })
})

describe('synthetic resource presentation (no fitting verdict)', () => {
  const label = (names: HostNames | undefined) => officialName(names, 'en')
  const cpu: FitStatInfo = { scale: 'tf', unitId: 106, unit: { displayName: { en: 'output' } },
    provenance: { traits: [], sourceAttributes: [] } }
  const pair: FitResult = { items: {}, issues: [], stats: { 'cpu.used': 12, 'cpu.total': 10 } }
  it('compares output quantities, not translated labels or a hull base value', () => {
    const read = (total: FitStatInfo) => resourceReading({ ...pair,
      statInfo: { 'cpu.used': cpu, 'cpu.total': total } }, 'cpu', label, 'hull')
    expect(read(cpu)).toMatchObject({ unit: 'output', state: 'over' })
    for (const mismatch of [{ ...cpu, scale: 'MW' as const }, { ...cpu, unitId: 107 }]) {
      expect(read(mismatch)).toMatchObject({ used: 12, total: 10, unit: undefined, state: 'unknown' })
    }
    expect(resourceReading(pair, 'cpu', label)).toMatchObject({ used: 12, total: 10, state: 'unknown' })
    expect(resourceReading(pair, 'cpu', label, '')).toMatchObject({ unit: '', state: 'over' })
    expect(resourceReading({ ...pair, statInfo: { 'cpu.used': cpu } }, 'cpu', label).state).toBe('unknown')
  })
  it('keeps each supported amount even when no comparison is possible', () => {
    const read = (used: number, total: number, unsupported: string[] = []) =>
      resourceReading({ ...pair, stats: { 'pg.used': used, 'pg.total': total }, unsupported }, 'pg', label, 'MW')
    expect(read(0, 1)).toMatchObject({ state: 'below', used: 0 })
    expect(read(1, 1).state).toBe('full')
    expect(read(1.001, 1).state).toBe('over')
    for (const total of [0, -1]) expect(read(1, total)).toMatchObject({ state: 'unknown', used: 1, total })
    expect(read(0, Infinity)).toMatchObject({ state: 'unknown', used: 0, total: undefined })
    expect(read(NaN, 1)).toMatchObject({ state: 'unknown', used: undefined, total: 1 })
    expect(read(1, 1, ['pg.used'])).toMatchObject({ state: 'unknown', used: undefined, total: 1 })
    expect(read(1, 1, ['pg'])).toMatchObject({ state: 'unknown', used: undefined, total: undefined })
  })
})

describe.each([['cpu', 48, 'cpuOutput', 106], ['pg', 11, 'powerOutput', 107]] as const)('%s resource unit', (key, id, name, unitId) => {
  const attribute = hull.attributeInfo![id]!, unitNames = attribute.unit!.displayName
  it('uses only the current hull attribute identity and official unit, without mutation', () => {
    const before = JSON.stringify(hull)
    expect(resourceUnit(hull, 587, key)).toBe(unitNames)
    for (const locale of Object.keys(languages) as Language[]) {
      expect(officialName(resourceUnit(hull, 587, key), locale)).toBe(officialName(unitNames, locale))
    }
    expect(JSON.stringify(hull)).toBe(before)
    for (const invalid of [null, undefined, { ...hull, typeId: 588 }, { ...hull, attributeInfo: undefined },
      { ...hull, attributeInfo: {} }, { ...hull, attributeInfo: { [id + 1]: attribute } }]) {
      expect(resourceUnit(invalid, 587, key)).toBeUndefined()
    }
    for (const invalid of [{ ...attribute, name: 'not' + name }, { ...attribute, unitId: unitId + 1 },
      { ...attribute, unitId: null, unit: null }, { ...attribute, unit: null }]) {
      expect(resourceUnit({ ...hull, attributeInfo: { [id]: invalid } }, 587, key)).toBeUndefined()
    }
  })
  it('keeps official fallback, explicit empty labels and unavailable metadata distinct', () => {
    const names = (displayName: HostNames) => resourceUnit({ ...hull,
      attributeInfo: { [id]: { ...attribute, unit: { displayName } } } }, 587, key)
    for (const locale of Object.keys(languages) as Language[]) {
      expect(officialName(names({ en: unitNames.en }), locale)).toBe(unitNames.en)
      expect(officialName(names({ en: '' }), locale)).toBe('')
      expect(officialName(names({}), locale)).toBeUndefined()
    }
    expect(officialName(names({ ja: unitNames.ja }), 'ru')).toBeUndefined()
  })
  it.each(['used', 'total'])('preserves computed %s values, real zero and unavailable boundaries', part => {
    const statKey = key + '.' + part
    const computed: FitResult = { items: {}, issues: [], stats: { [statKey]: 12.5 } }
    expect(stat(computed, statKey)).toBe(12.5)
    expect(resourceUnit({ ...hull, attributes: { [id]: 999999 } }, 587, key)).toBe(unitNames)
    expect(stat(computed, statKey)).toBe(12.5)
    expect(stat({ ...computed, stats: { [statKey]: 0 } }, statKey)).toBe(0)
    expect(stat({ ...computed, stats: {} }, statKey)).toBeUndefined()
    for (const unsupported of [[key], [statKey]]) {
      expect(stat({ ...computed, unsupported }, statKey)).toBeUndefined()
    }
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(stat({ ...computed, stats: { [statKey]: value } }, statKey)).toBeUndefined()
    }
  })
})
