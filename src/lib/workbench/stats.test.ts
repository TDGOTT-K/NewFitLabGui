import { describe, expect, it } from 'vitest'
import { stat, resources, defenses, shipStats } from './stats'
import type { FitResult } from '../engine/types'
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
})
