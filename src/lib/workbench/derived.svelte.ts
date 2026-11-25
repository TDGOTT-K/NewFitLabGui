import { untrack } from 'svelte'
import type { EngineClient } from '../engine/client'
import type { FitInput } from '../engine/types'
import type { CapacitorUsage, CapacitorAverage, CapacitorDiscrete, TurretApplication, MissileApplication, TurretTarget, MissileTarget } from '../engine/derived-contract'
import type { Message } from '../i18n/keyed/messages'
import { inspectorFailure } from './inspector'

export type DerivedReading<T> = { status: 'pending' | 'unavailable'; value: null; error?: Message } | { status: 'received'; value: T }
const missing = <T>(): DerivedReading<T> => ({ status: 'unavailable', value: null })
const waiting = <T>(): DerivedReading<T> => ({ status: 'pending', value: null })
export interface TargetProfile extends TurretTarget, MissileTarget {}
interface CapacitorReadings { usage: DerivedReading<CapacitorUsage>; average: DerivedReading<CapacitorAverage>; discrete: DerivedReading<CapacitorDiscrete> }
interface ApplicationReadings { turret: DerivedReading<TurretApplication>; missile: DerivedReading<MissileApplication> }
const emptyCapacitor = (): CapacitorReadings => ({ usage: missing(), average: missing(), discrete: missing() })
const emptyApplication = (): ApplicationReadings => ({ turret: missing(), missile: missing() })
interface CapacitorInput { input: FitInput; client: EngineClient; blocked?: boolean }
interface ApplicationInput extends CapacitorInput { modulePath: string | null; target: TargetProfile | null }
async function read<T>(operation: () => Promise<T>): Promise<DerivedReading<T>> {
  try { return { status: 'received', value: await operation() } }
  catch (cause) { return { status: 'unavailable', value: null, error: inspectorFailure(cause) } }
}

/** Opt-in derived outputs never overwrite fit.evaluate stats/unsupported flags.
 * Each endpoint publishes independently; a failure cannot erase another's partial result.
 * Fit/client and target/selection lifetimes have separate invalidation generations. */
export class DerivedComputation {
  private capGeneration = 0
  private applicationGeneration = 0
  capacitor = $state.raw<CapacitorReadings>(emptyCapacitor())
  application = $state.raw<ApplicationReadings>(emptyApplication())
  async updateCapacitor({ input, client, blocked }: CapacitorInput) {
    const generation = ++this.capGeneration
    this.capacitor = emptyCapacitor()
    if (blocked) return
    const run = async <K extends keyof CapacitorReadings>(key: K, operation: (() => Promise<CapacitorReadings[K]['value']>) | undefined) => {
      if (!operation) return
      this.capacitor = { ...this.capacitor, [key]: waiting() }
      const result = await read(operation)
      if (generation === this.capGeneration) this.capacitor = { ...this.capacitor, [key]: result }
    }
    await Promise.all([
      run('usage', client.capacitorUsage ? () => client.capacitorUsage!(structuredClone(input)) : undefined),
      run('average', client.capacitorAverage ? () => client.capacitorAverage!(structuredClone(input)) : undefined),
      run('discrete', client.capacitorDiscrete ? () => client.capacitorDiscrete!(structuredClone(input)) : undefined),
    ])
  }
  async updateApplication({ input, client, blocked, modulePath, target }: ApplicationInput) {
    const generation = ++this.applicationGeneration
    this.application = emptyApplication()
    if (blocked || !modulePath || !target || !input.modules.some(module => `${module.rack}:${module.index}` === modulePath)) return
    // Do not convert absolute speed to angular speed or infer target conditions.
    const turret: TurretTarget = { signatureRadiusMeters: target.signatureRadiusMeters,
      rangeMeters: target.rangeMeters, angularSpeedRadPerSecond: target.angularSpeedRadPerSecond }
    const missile: MissileTarget = { signatureRadiusMeters: target.signatureRadiusMeters, speedMetersPerSecond: target.speedMetersPerSecond }
    const run = async <K extends keyof ApplicationReadings>(key: K, operation: (() => Promise<ApplicationReadings[K]['value']>) | undefined) => {
      if (!operation) return
      this.application = { ...this.application, [key]: waiting() }
      const result = await read(operation)
      if (generation === this.applicationGeneration) this.application = { ...this.application, [key]: result }
    }
    await Promise.all([
      run('turret', client.turretApplication ? () => client.turretApplication!(structuredClone(input), modulePath, turret) : undefined),
      run('missile', client.missileApplication ? () => client.missileApplication!(structuredClone(input), modulePath, missile) : undefined),
    ])
  }
  invalidateCapacitor() { this.capGeneration++; this.capacitor = emptyCapacitor() }
  invalidateApplication() { this.applicationGeneration++; this.application = emptyApplication() }
  start(readCapacitor: () => CapacitorInput, readApplication: () => ApplicationInput): () => void {
    return $effect.root(() => {
      $effect(() => {
        const request = readCapacitor()
        untrack(() => { void this.updateCapacitor(request) })
        return () => this.invalidateCapacitor()
      })
      $effect(() => {
        const request = readApplication()
        untrack(() => { void this.updateApplication(request) })
        return () => this.invalidateApplication()
      })
    })
  }
}
