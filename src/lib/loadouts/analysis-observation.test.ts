import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineClient } from '../engine/client'
import { HostClientError } from '../engine/host-contract'
import type { PlanAnalysis, PlanAnalysisRequest } from '../engine/plan-analysis'
import { observePlanAnalysis } from './analysis-observation'

const input = (): PlanAnalysisRequest => ({
  schemaVersion: 'pilot-plan-v1', pilotMode: 'profile',
  profile: { defaultLevel: 1, levels: { 3405: 0 } },
  items: [{ kind: 'implant', slot: 1, typeId: 2082 }],
})
const result = { prerequisiteStatus: 'satisfied' } as PlanAnalysis

function delayedResult() {
  let resolve!: (value: PlanAnalysis) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<PlanAnalysis>((success, failure) => {
    resolve = success
    reject = failure
  })
  return { promise, resolve, reject }
}

function harness(analyzePlan?: EngineClient['analyzePlan']) {
  const engine = { evaluateFit: vi.fn(), analyzePlan }
  const publish = vi.fn()
  return { publish, start: (request = input(), isCurrent = () => true) => observePlanAnalysis(engine, request, isCurrent, publish) }
}

describe('plan analysis observation', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('debounces an exact copy of the final request', async () => {
    const analyze = vi.fn(async () => result)
    const { start, publish } = harness(analyze)
    const stop = start()
    await vi.advanceTimersByTimeAsync(100)
    stop()
    const request = input()
    request.items[0]!.slot = 2
    start(request)
    request.profile.levels[3405] = 5
    await vi.advanceTimersByTimeAsync(149)
    expect(analyze).not.toHaveBeenCalled()
    expect(publish).toHaveBeenLastCalledWith({ phase: 'querying' })
    await vi.advanceTimersByTimeAsync(1)
    expect(analyze).toHaveBeenCalledExactlyOnceWith({ ...input(), items: [{ kind: 'implant', slot: 2, typeId: 2082 }] })
    expect(publish).toHaveBeenLastCalledWith({ phase: 'ready', result })
  })

  it.each(['retired', 'replaced'] as const)('drops both late replies after the observation is %s', async mode => {
    const responses = delayedResult()
    const failures = delayedResult()
    const success = harness(() => responses.promise)
    const failure = harness(() => failures.promise)
    let current = true
    const stopSuccess = success.start(input(), () => current)
    const stopFailure = failure.start(input(), () => current)
    await vi.advanceTimersByTimeAsync(150)
    if (mode === 'retired') { stopSuccess(); stopFailure() }
    else current = false
    responses.resolve(result)
    failures.reject(new Error('late synthetic failure'))
    await vi.advanceTimersByTimeAsync(0)
    expect(success.publish.mock.calls).toEqual([[{ phase: 'querying' }]])
    expect(failure.publish.mock.calls).toEqual([[{ phase: 'querying' }]])
  })

  it('distinguishes missing support from a current failed request', async () => {
    const absent = harness()
    absent.start()
    expect(absent.publish.mock.calls).toEqual([[{ phase: 'unavailable' }]])
    const unsupported = harness(async () => { throw new HostClientError(-32601, 'unknown method') })
    const error = harness(async () => { throw Error('failure') })
    unsupported.start()
    error.start()
    await vi.advanceTimersByTimeAsync(150)
    expect(unsupported.publish).toHaveBeenLastCalledWith({ phase: 'unavailable' })
    expect(error.publish).toHaveBeenLastCalledWith({ phase: 'error' })
  })
})
