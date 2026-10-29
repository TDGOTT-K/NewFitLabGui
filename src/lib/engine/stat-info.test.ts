import { describe, expect, it } from 'vitest'
import { decodeFitResult } from './host-contract'
import type { FitResult, FitStatInfo } from './types'
import { outputStatUnit, stat } from '../workbench/stats'
import { officialName } from '../catalog/localization'
import { languages, type Language } from '../i18n/languages'

// Isolated metadata controls: these numbers are NOT gameplay/calculation reference evidence.
const metadata: FitStatInfo = { scale: 's', unitId: 123, unit: { displayName: { en: 'Output seconds', zh: '输出秒' } },
  provenance: { traits: ['scaled'], sourceAttributes: [{ attributeId: 55, name: 'rechargeRate', unitId: 101 }] } }
const result = { schemaVersion: 'fit-eval-v1' as const, engineVersion: 'synthetic-metadata', dataBuild: 3503375,
  items: {}, stats: { 'cap.recharge_s': 123, 'cap.recharge_peak_gj_s': 0, 'resist.shield.em': 0.5, 'speed.max': 42 },
  issues: [], unsupported: ['cap.stability', 'damage.applied', 'fighters'], statInfo: { 'cap.recharge_s': metadata } }

describe('whole-output stat metadata', () => {
  it('preserves exact values/metadata and never converts from raw dependency units', () => {
    expect(decodeFitResult(result)).toBe(result)
    const before = structuredClone(result)
    for (const locale of Object.keys(languages) as Language[]) {
      expect(outputStatUnit(result, 'cap.recharge_s', names => officialName(names, locale), 'raw-milliseconds'))
        .toBe(officialName(metadata.unit!.displayName, locale))
      expect(stat(result, 'cap.recharge_s')).toBe(123)
    }
    expect(result).toEqual(before)
  })
  it('uses engine whole-output scale when no whole official unit exists, preserving empty and absent labels', () => {
    const source: FitResult = { ...result, statInfo: {
      'cap.recharge_peak_gj_s': { ...metadata, scale: 'GJ/s', unitId: null, unit: null },
      'speed.max': { ...metadata, scale: 'm/s', unit: { displayName: { en: '' } } },
      'resist.shield.em': { ...metadata, scale: 'fraction', unit: null },
    } }
    const official = (names: Parameters<typeof officialName>[0]) => officialName(names, 'en')
    expect(outputStatUnit(source, 'cap.recharge_peak_gj_s', official, 'wrong raw label')).toBe('GJ/s')
    expect(stat(source, 'cap.recharge_peak_gj_s')).toBe(0)
    expect(outputStatUnit(source, 'speed.max', official)).toBe('')
    expect(outputStatUnit(source, 'resist.shield.em', official)).toBe('')
    expect(outputStatUnit(source, 'cap.recharge_s', official)).toBeUndefined()
    expect(stat(source, 'cap.recharge_s')).toBe(123)
    expect(outputStatUnit({ ...source, unsupported: ['speed.max'] }, 'speed.max', official)).toBeUndefined()
  })
  it('rejects malformed metadata and metadata for absent numeric stats, without fabricating capability', () => {
    for (const statInfo of [null, { missing: metadata }, { 'cap.recharge_s': { ...metadata, scale: 'ms' } },
      { 'cap.recharge_s': { ...metadata, provenance: null } }, { 'cap.recharge_s': { ...metadata, extra: 1 } }]) {
      expect(() => decodeFitResult({ ...result, statInfo })).toThrow()
    }
    expect(decodeFitResult({ ...result, statInfo: {} }).stats).toBe(result.stats)
    const { statInfo: _metadata, ...without } = result
    expect(decodeFitResult(without).stats).toBe(result.stats)
    expect(decodeFitResult(result).unsupported).toEqual(['cap.stability', 'damage.applied', 'fighters'])
  })
})
