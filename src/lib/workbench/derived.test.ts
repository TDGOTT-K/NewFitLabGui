import { describe, expect, it, vi } from 'vitest'
import type { EngineClient } from '../engine/client'
import { HostClientError } from '../engine/host-contract'
import { decodeCapacitorUsage, decodeCapacitorAverage, decodeCapacitorDiscrete, decodeTurretApplication, decodeMissileApplication } from '../engine/derived-contract'
import { syntheticUsage, syntheticAverage, syntheticDiscrete, syntheticTurret, syntheticMissile } from '../engine/derived.synthetic'
import { DerivedComputation, type TargetProfile } from './derived.svelte'
import { emptyFitting, engineInput } from './fitting'

const input = () => ({ ...engineInput(emptyFitting(587)), modules: [{ rack: 'high' as const, index: 0, typeId: 1, state: 'active' as const }] })
const target: TargetProfile = { signatureRadiusMeters: 10, rangeMeters: 0, angularSpeedRadPerSecond: 0, speedMetersPerSecond: 0 }
const client = (): EngineClient => ({ evaluateFit: vi.fn(),
  capacitorUsage: vi.fn(async () => decodeCapacitorUsage(structuredClone(syntheticUsage))),
  capacitorAverage: vi.fn(async () => decodeCapacitorAverage(structuredClone(syntheticAverage))),
  capacitorDiscrete: vi.fn(async () => decodeCapacitorDiscrete(structuredClone(syntheticDiscrete))),
  turretApplication: vi.fn(async () => decodeTurretApplication(structuredClone(syntheticTurret))),
  missileApplication: vi.fn(async () => decodeMissileApplication(structuredClone(syntheticMissile))),
})
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (value: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
describe('independent derived publications (synthetic protocol fixtures only)', () => {
  it('retains independent successful/partial output when another endpoint fails safely', async () => {
    const state = new DerivedComputation(), engine = client(), fit = input(), before = structuredClone(fit)
    engine.capacitorAverage = async () => { throw new HostClientError('ENGINE_TIMEOUT', 'private diagnostics') }
    engine.capacitorUsage = async supplied => {
      supplied.skills.defaultLevel = 5
      return decodeCapacitorUsage({ ...syntheticUsage, complete: false, totalOwnUsageGjPerSecond: null,
        unavailableReasons: ['synthetic missing row'], issues: [{ severity: 'error', path: 'high:0', code: 'SYNTHETIC', message: 'fixture' }] })
    }
    await state.updateCapacitor({ input: fit, client: engine })
    expect(fit).toEqual(before)
    expect(state.capacitor.usage).toMatchObject({ status: 'received', value: { complete: false, totalOwnUsageGjPerSecond: null } })
    expect(state.capacitor.average).toEqual({ status: 'unavailable', value: null,
      error: { key: 'inspector.engineTimeout', params: { code: 'ENGINE_TIMEOUT' } } })
    expect(state.capacitor.discrete.value).toEqual(syntheticDiscrete)
    expect(engine.evaluateFit).not.toHaveBeenCalled()
  })
  it.each(['success', 'failure'] as const)('rejects old fit/client %s after a newer result and clears immediately', async outcome => {
    const state = new DerivedComputation(), engine = client(), old = deferred<ReturnType<typeof decodeCapacitorUsage>>()
    engine.capacitorUsage = () => old.promise
    const first = state.updateCapacitor({ input: input(), client: engine })
    expect(state.capacitor.usage.status).toBe('pending')
    await state.updateCapacitor({ input: input(), client: client() })
    if (outcome === 'success') old.resolve(decodeCapacitorUsage({ ...syntheticUsage, totalOwnUsageGjPerSecond: 9 }))
    else old.reject(new HostClientError('ENGINE_EXIT', 'private path'))
    await first
    expect(state.capacitor.usage.value?.totalOwnUsageGjPerSecond).toBe(0)
  })
  it('does not call absent/disconnected clients or evaluate unsupported imports', async () => {
    const state = new DerivedComputation(), engine = client()
    await state.updateCapacitor({ input: input(), client: engine, blocked: true })
    await state.updateApplication({ input: input(), client: engine, modulePath: 'high:0', target, blocked: true })
    expect(engine.capacitorUsage).not.toHaveBeenCalled(); expect(engine.turretApplication).not.toHaveBeenCalled()
    await state.updateCapacitor({ input: input(), client: { evaluateFit: vi.fn() } })
    expect(state.capacitor.usage).toEqual({ status: 'unavailable', value: null })
  })
  it('clears application for no target, no fitted selection, and explicit invalidation without changing cap results', async () => {
    const state = new DerivedComputation(), engine = client()
    await state.updateCapacitor({ input: input(), client: engine })
    await state.updateApplication({ input: input(), client: engine, modulePath: 'high:0', target })
    expect(state.application.missile.value?.status).toBe('unsupported')
    expect(engine.turretApplication).toHaveBeenCalledWith(input(), 'high:0', { signatureRadiusMeters: 10, rangeMeters: 0, angularSpeedRadPerSecond: 0 })
    expect(engine.missileApplication).toHaveBeenCalledWith(input(), 'high:0', { signatureRadiusMeters: 10, speedMetersPerSecond: 0 })
    for (const params of [{ modulePath: null, target }, { modulePath: 'high:1', target }, { modulePath: 'high:0', target: null }]) {
      await state.updateApplication({ input: input(), client: engine, ...params })
      expect(state.application.turret).toEqual({ status: 'unavailable', value: null })
    }
    expect(engine.turretApplication).toHaveBeenCalledTimes(1)
    expect(state.capacitor.discrete.value).toEqual(syntheticDiscrete)
    state.invalidateApplication(); state.invalidateCapacitor()
    expect(state.capacitor.discrete.value).toBeNull()
  })
  it('rejects late target/selection results and never sums or substitutes selected sources for whole-fit DPS', async () => {
    const state = new DerivedComputation(), engine = client(), old = deferred<ReturnType<typeof decodeTurretApplication>>()
    engine.turretApplication = () => old.promise
    const first = state.updateApplication({ input: input(), client: engine, modulePath: 'high:0', target })
    const next = state.updateApplication({ input: input(), client: client(), modulePath: 'high:0', target: { ...target, rangeMeters: 1 } })
    await next
    old.resolve(decodeTurretApplication({ ...syntheticTurret, unavailableReason: 'stale control' })); await first
    expect(state.application.turret.value?.unavailableReason).toBe('notAdmitted')
    expect(state.application.missile.value?.values).toBeNull()
  })
  it('publishes received and failed endpoints independently while another request is still pending', async () => {
    const state = new DerivedComputation(), engine = client()
    const usage = deferred<ReturnType<typeof decodeCapacitorUsage>>(), average = deferred<ReturnType<typeof decodeCapacitorAverage>>()
    engine.capacitorUsage = () => usage.promise
    engine.capacitorAverage = () => average.promise
    const pending = state.updateCapacitor({ input: input(), client: engine })
    usage.resolve(decodeCapacitorUsage(syntheticUsage))
    await usage.promise; await Promise.resolve()
    expect(state.capacitor.usage.status).toBe('received')
    expect(state.capacitor.average.status).toBe('pending')
    expect(state.capacitor.discrete.value).toEqual(syntheticDiscrete)
    average.reject(new HostClientError('ENGINE_EXIT', 'private diagnostics'))
    await pending
    expect(state.capacitor.usage.value).toEqual(syntheticUsage)
    expect(state.capacitor.average).toEqual({ status: 'unavailable', value: null,
      error: { key: 'inspector.engineDisconnected', params: { code: 'ENGINE_EXIT' } } })
  })
  it.each(['success', 'failure'] as const)('prevents all pending derived %s publications after explicit disposal', async outcome => {
    const state = new DerivedComputation(), engine = client()
    const average = deferred<ReturnType<typeof decodeCapacitorAverage>>(), discrete = deferred<ReturnType<typeof decodeCapacitorDiscrete>>()
    engine.capacitorAverage = () => average.promise; engine.capacitorDiscrete = () => discrete.promise
    const pending = state.updateCapacitor({ input: input(), client: engine })
    state.invalidateCapacitor()
    if (outcome === 'success') { average.resolve(decodeCapacitorAverage(syntheticAverage)); discrete.resolve(decodeCapacitorDiscrete(syntheticDiscrete)) }
    else { average.reject(new Error('late private average')); discrete.reject(new Error('late private discrete')) }
    await pending
    expect(state.capacitor).toEqual({ usage: { status: 'unavailable', value: null },
      average: { status: 'unavailable', value: null }, discrete: { status: 'unavailable', value: null } })
  })
  it.each(['success', 'failure'] as const)('does not revive target/selection output from late %s after clear, deselection, removal, block or disposal', async outcome => {
    for (const reason of ['clear', 'deselect', 'removed', 'block', 'dispose']) {
      const state = new DerivedComputation(), engine = client(), fit = input(), before = structuredClone(fit)
      const turret = deferred<ReturnType<typeof decodeTurretApplication>>(), missile = deferred<ReturnType<typeof decodeMissileApplication>>()
      engine.turretApplication = () => turret.promise; engine.missileApplication = () => missile.promise
      await state.updateCapacitor({ input: fit, client: engine })
      const pending = state.updateApplication({ input: fit, client: engine, modulePath: 'high:0', target })
      expect(state.application.turret.status).toBe('pending')
      if (reason === 'dispose') state.invalidateApplication()
      else await state.updateApplication({ input: reason === 'removed' ? { ...fit, modules: [] } : fit, client: engine,
        modulePath: reason === 'deselect' ? null : 'high:0', target: reason === 'clear' ? null : target, blocked: reason === 'block' })
      if (outcome === 'success') { turret.resolve(decodeTurretApplication(syntheticTurret)); missile.resolve(decodeMissileApplication(syntheticMissile)) }
      else { turret.reject(new HostClientError('ENGINE_EXIT', 'late private turret')); missile.reject(new HostClientError('ENGINE_TIMEOUT', 'late private missile')) }
      await pending
      expect(state.application, reason).toEqual({ turret: { status: 'unavailable', value: null }, missile: { status: 'unavailable', value: null } })
      expect(state.capacitor.usage.value).toEqual(syntheticUsage)
      expect(fit).toEqual(before)
      expect(engine.evaluateFit).not.toHaveBeenCalled()
    }
  })
  it('isolates selected source, fit and explicit target snapshots for the two application clients', async () => {
    const state = new DerivedComputation(), engine = client(), fit = input(), conditions = { ...target }, before = structuredClone(fit)
    engine.turretApplication = async (supplied, path, suppliedTarget) => {
      expect(path).toBe('high:0')
      supplied.modules[0]!.typeId = 999
      suppliedTarget.signatureRadiusMeters = 999
      return decodeTurretApplication(syntheticTurret)
    }
    await state.updateApplication({ input: fit, client: engine, modulePath: 'high:0', target: conditions })
    expect(engine.missileApplication).toHaveBeenCalledWith(before, 'high:0', { signatureRadiusMeters: 10, speedMetersPerSecond: 0 })
    expect(fit).toEqual(before); expect(conditions).toEqual(target)
  })
})
