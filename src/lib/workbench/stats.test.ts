import { describe, expect, it } from 'vitest'
import { stat, resources, defenses, shipStats, maximumSpeedUnit } from './stats'
import type { FitResult } from '../engine/types'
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
    expect(defenses.map(defense => defense.key)).toEqual(['shield', 'armor', 'hull'])
    expect(shipStats).toContainEqual(expect.objectContaining({ key: 'cap.recharge_s', unit: 's' }))
    expect(shipStats).toContainEqual(expect.objectContaining({ key: 'lock.range', unit: 'm' }))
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
