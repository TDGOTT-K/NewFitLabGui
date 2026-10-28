import { describe, expect, it, vi } from 'vitest'
import { HostEngineClient } from './client'
import { decodeCapacitorUsage, decodeCapacitorAverage, decodeCapacitorDiscrete,
  decodeTurretApplication, decodeMissileApplication } from './derived-contract'
import type { HostBridge } from './host-contract'
import { ALL_FIVE } from './types'

import { syntheticUsage, syntheticAverage, syntheticDiscrete, syntheticTurret, syntheticMissile, syntheticMissileNotAdmitted, turretTarget, missileTarget } from './derived.synthetic'
const controls = [
  [decodeCapacitorUsage, syntheticUsage], [decodeCapacitorAverage, syntheticAverage],
  [decodeCapacitorDiscrete, syntheticDiscrete], [decodeTurretApplication, syntheticTurret],
  [decodeMissileApplication, syntheticMissile],
] as const

describe('derived v1 source-bound contracts', () => {
  it.each(controls)('preserves source payload identity, nulls and exact units', (decode, value) => {
    expect(decode(value)).toBe(value)
    expect(() => decode({ ...value, schemaVersion: 'unaccepted-v2' })).toThrow()
    expect(() => decode({ ...value, extra: 0 })).toThrow()
    for (const key of Object.keys(value)) {
      const missing = { ...value } as Record<string, unknown>
      delete missing[key]
      expect(() => decode(missing), key).toThrow()
    }
  })
  it('distinguishes unknown total from an actual zero known subtotal and retains admission issues', () => {
    const partial = { ...syntheticUsage, complete: false, totalOwnUsageGjPerSecond: null,
      unavailableReasons: ['high:0: missingFinalActivationAttribute'],
      issues: [{ severity: 'error', path: 'high:0', code: 'SYNTHETIC_ADMISSION_CONTROL', message: 'Synthetic fixture only.' }] }
    expect(decodeCapacitorUsage(partial)).toBe(partial)
    expect(() => decodeCapacitorUsage({ ...partial, totalOwnUsageGjPerSecond: 0 })).toThrow()
    expect(() => decodeCapacitorUsage({ ...syntheticUsage, totalOwnUsageGjPerSecond: null })).toThrow()
  })
  it('never mistakes fractions for percentages or admits made-up curves', () => {
    expect(() => decodeCapacitorAverage({ ...syntheticAverage, stableFraction: 50 })).toThrow()
    expect(decodeCapacitorDiscrete(syntheticDiscrete).outcome.modelStablePercent).toBe(100)
    expect(() => decodeCapacitorDiscrete({ ...syntheticDiscrete, samples: [] })).toThrow()
    expect(() => decodeCapacitorDiscrete({ ...syntheticDiscrete, outcome: { ...syntheticDiscrete.outcome, modelStablePercent: 101 } })).toThrow()
  })
  it.each([NaN, Infinity, -Infinity, '0'])('rejects non-finite/string results: %s', value => {
    expect(() => decodeCapacitorUsage({ ...syntheticUsage, knownOwnUsageSubtotalGjPerSecond: value })).toThrow()
    expect(() => decodeCapacitorAverage({ ...syntheticAverage, peakSurplusGjPerSecond: value })).toThrow()
  })
  it('never labels unavailable application as zero or available', () => {
    expect(decodeMissileApplication(syntheticMissile).values).toBeNull()
    expect(() => decodeMissileApplication({ ...syntheticMissile, status: 'available' })).toThrow()
    expect(() => decodeTurretApplication({ ...syntheticTurret, expectedHpPerSecond: { total: 0 } })).toThrow()
  })
  it('accepts only the post941 unavailable/notAdmitted null-source shape and retains its issues', () => {
    expect(decodeMissileApplication(syntheticMissileNotAdmitted)).toBe(syntheticMissileNotAdmitted)
    expect(decodeMissileApplication(syntheticMissileNotAdmitted).source).toBeNull()
    expect(decodeMissileApplication(syntheticMissileNotAdmitted).values).toBeNull()
    for (const change of [{ status: 'available' }, { status: 'unsupported' }, { reason: 'inactiveSource' },
      { reason: null }, { source: syntheticMissile.source }, { values: { appliedDamagePerSecond: 0 } }]) {
      expect(() => decodeMissileApplication({ ...syntheticMissileNotAdmitted, ...change })).toThrow()
    }
    expect(() => decodeMissileApplication({ ...syntheticMissile, source: null })).toThrow()
  })
  it('retains physically admitted capacitor results with errors, including nested average usage issues', () => {
    const issues = syntheticMissileNotAdmitted.issues
    const usage = { ...syntheticUsage, issues }
    const average = { ...syntheticAverage, usage }
    const discrete = { ...syntheticDiscrete, issues }
    expect(decodeCapacitorUsage(usage)).toBe(usage)
    expect(decodeCapacitorAverage(average).usage.issues).toBe(issues)
    expect(decodeCapacitorDiscrete(discrete)).toBe(discrete)
    expect(usage.complete).toBe(true)
    expect(average.complete).toBe(true)
    expect(discrete.complete).toBe(true)
  })
  it('binds a nullable missile response to an existing input selection and exact target without inventing a source', async () => {
    const missileApplication = vi.fn(async () => ({ ok: true, result: structuredClone(syntheticMissileNotAdmitted) }))
    const client = new HostEngineClient({ missileApplication } as unknown as HostBridge)
    const fit = { hullTypeId: 587, modules: [{ rack: 'high' as const, index: 0, typeId: 1, state: 'active' as const }],
      drones: [], implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } }
    const before = structuredClone(fit)
    const result = await client.missileApplication(fit, 'high:0', missileTarget)
    expect(result).toEqual(syntheticMissileNotAdmitted)
    expect(result.source).toBeNull(); expect(result.values).toBeNull()
    expect(fit).toEqual(before)
    await expect(client.missileApplication(fit, 'high:1', missileTarget)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    expect(missileApplication).toHaveBeenCalledTimes(1)
    missileApplication.mockResolvedValueOnce({ ok: true, result: { ...syntheticMissileNotAdmitted,
      target: { ...missileTarget, speedMetersPerSecond: 1 } } })
    await expect(client.missileApplication(fit, 'high:0', missileTarget)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    const presentSource = vi.fn(async () => ({ ok: true, result: { ...syntheticMissile,
      source: { ...syntheticMissile.source, modulePath: 'high:1' } } }))
    await expect(new HostEngineClient({ missileApplication: presentSource } as unknown as HostBridge)
      .missileApplication(fit, 'high:0', missileTarget)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
  })
  it('clones the full fit, sends only accepted explicit versions and independent target units', async () => {
    const entries = [
      ['capacitorUsage', syntheticUsage], ['capacitorAverage', syntheticAverage], ['capacitorDiscrete', syntheticDiscrete],
      ['turretApplication', syntheticTurret], ['missileApplication', syntheticMissile],
    ] as const
    const bridge = Object.fromEntries(entries.map(([key, result]) => [key, vi.fn(async () => ({ ok: true, result }))])) as unknown as HostBridge
    const client = new HostEngineClient(bridge)
    const fit = { hullTypeId: 587, modules: [{ rack: 'high' as const, index: 0, typeId: 1, state: 'active' as const }],
      drones: [], implants: [], boosters: [], skills: ALL_FIVE, cargo: [{ typeId: 178, quantity: 2 }, { typeId: 178, quantity: 1 }] }
    await client.capacitorUsage(fit); await client.capacitorAverage(fit); await client.capacitorDiscrete(fit)
    await client.turretApplication(fit, 'high:0', turretTarget)
    await client.missileApplication(fit, 'high:0', missileTarget)
    for (const [key, value] of entries) {
      const request = vi.mocked(bridge[key]!).mock.calls[0]![0]
      expect(request).toMatchObject({ schemaVersion: value.schemaVersion, fit: { ...fit, schemaVersion: 'fit-eval-v1' } })
      expect(request.fit).not.toBe(fit)
      expect(request.fit.cargo).not.toBe(fit.cargo)
    }
    expect(bridge.turretApplication).toHaveBeenCalledWith(expect.objectContaining({ target: turretTarget }))
    expect(bridge.missileApplication).toHaveBeenCalledWith(expect.objectContaining({ target: missileTarget }))
    await expect(client.missileApplication(fit, 'high:0', { ...missileTarget, speedMetersPerSecond: -1 })).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    expect(bridge.missileApplication).toHaveBeenCalledTimes(1)
    await expect(new HostEngineClient({} as HostBridge).capacitorUsage(fit)).rejects.toMatchObject({ code: 'ENGINE_UNAVAILABLE' })
  })
})
