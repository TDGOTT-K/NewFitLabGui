import { describe, expect, it, vi } from 'vitest'
import { PreflightTiming } from './preflight-timing'
import type { TimingSample, TimingSource } from './preflight-timing'
import { attachPreflightTiming } from './preflight-test-timing'

function control(name = 'isolated timing control') {
  const sample: TimingSample = { wallMs: 100, userUs: 200, systemUs: 300, loopActiveMs: 40, loopIdleMs: 60 }
  const stop = vi.fn(), write = vi.fn()
  const source: TimingSource = { sample: () => ({ ...sample }), stop, timestamp: () => '2026-10-29T00:00:00.000Z',
    delay: () => ({ samples: 0, minMs: null, maxMs: null, meanMs: null }) }
  const timing = new PreflightTiming(name, write, source)
  return { timing, sample, source, stop, write }
}

describe('bounded preflight observations (no fixtures, process launch or real timeout)', () => {
  it('keeps successful return identity and produces no success telemetry', () => {
    const { timing, sample, stop, write } = control(), result = { untouched: true }
    expect(timing.sync('setup', () => { sample.wallMs += 12; return result })).toBe(result)
    expect(timing.stop().phases[0]).toMatchObject({ name: 'setup', state: 'returned', wallMs: 12 })
    expect(write).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledOnce()
  })

  it('records inclusive nested sealing separately without double-counting a partition', () => {
    const { timing, sample } = control()
    timing.sync('setup', () => {
      sample.wallMs += 7
      timing.sync('seal', () => { sample.wallMs += 3 })
      sample.wallMs += 2
    })
    expect(timing.stop().phases).toEqual([
      expect.objectContaining({ id: 0, parent: null, name: 'setup', offsetMs: 0, wallMs: 12 }),
      expect.objectContaining({ id: 1, parent: 0, name: 'seal', offsetMs: 7, wallMs: 3 }),
    ])
  })

  it('records process CPU and event-loop deltas without classifying their cause', () => {
    const { timing, sample } = control()
    timing.sync('setup', () => {
      sample.wallMs += 10; sample.userUs += 1250; sample.systemUs += 750
      sample.loopActiveMs += 4; sample.loopIdleMs += 6
    })
    expect(timing.stop()).toMatchObject({ wallMs: 10, cpuUserMs: 1.25, cpuSystemMs: 0.75,
      loopActiveMs: 4, loopIdleMs: 6, loopUtilization: 0.4,
      measurementScope: 'Vitest worker process; inclusive nested phases',
      loopDelay: { samples: 0, minMs: null, maxMs: null, meanMs: null } })
  })

  it('preserves a thrown setup error and emits only on explicit failure reporting', () => {
    const { timing, write } = control(), error = new Error('isolated setup error')
    expect(() => timing.sync('setup', () => { throw error })).toThrow(error)
    expect(write).not.toHaveBeenCalled()
    expect(timing.failure().phases[0]?.state).toBe('threw')
    timing.failure()
    expect(write).toHaveBeenCalledOnce()
    expect(write.mock.calls[0]?.[0]).toContain('[preflight timing] ')
    // No thrown object, payload, environment dump or error stack is copied into diagnostics.
    expect(write.mock.calls[0]?.[0]).not.toContain(error.message)
  })

  it('forwards verifier arguments and successful result identity', async () => {
    const { timing, write } = control(), input = { independent: true }, result = { value: 7 }
    const operation = vi.fn(async (path: string, candidate: typeof input) => {
      expect(path).toBe('inert-label'); expect(candidate).toBe(input)
      return result
    })
    expect(await timing.verifier('control', operation)('inert-label', input)).toBe(result)
    expect(operation).toHaveBeenCalledOnce()
    expect(timing.stop().phases[0]).toMatchObject({ name: 'verifier.control', state: 'fulfilled' })
    expect(write).not.toHaveBeenCalled()
  })

  it('preserves the exact verifier rejection without swallowing it', async () => {
    const { timing, write } = control(), error = new Error('isolated rejection')
    await expect(timing.verifier('control', async () => { throw error })()).rejects.toBe(error)
    expect(timing.stop().phases[0]?.state).toBe('rejected')
    expect(write).not.toHaveBeenCalled()
  })

  it('freezes an unfinished verifier and ignores its late completion in every later recorder', async () => {
    const first = control('first'), second = control('second')
    let resolve!: (value: object) => void
    const result = {}, work = first.timing.verifier('pending', () => new Promise<object>(done => { resolve = done }))()
    first.sample.wallMs += 5001
    const snapshot = first.timing.failure()
    expect(snapshot.phases[0]).toMatchObject({ state: 'pending', wallMs: 5001 })
    const original = JSON.stringify(snapshot)
    second.timing.sync('setup', () => { second.sample.wallMs += 4 })
    first.sample.wallMs += 900
    resolve(result)
    expect(await work).toBe(result)
    expect(JSON.stringify(first.timing.stop())).toBe(original)
    expect(second.timing.stop().phases).toHaveLength(1)
    expect(second.write).not.toHaveBeenCalled()
    expect(first.stop).toHaveBeenCalledOnce()
  })

  it('bounds phase count, labels and total output even when many phases are attempted', () => {
    const { timing, write } = control('t'.repeat(10000))
    for (let i = 0; i < 200; i++) timing.sync('p'.repeat(10000), () => i)
    const report = timing.failure()
    expect(report.test).toHaveLength(240)
    expect(report.phases).toHaveLength(24)
    expect(report.phases.every(phase => phase.name.length === 80)).toBe(true)
    expect(report.droppedPhases).toBe(176)
    expect(write.mock.calls[0]?.[0].length).toBeLessThan(12000)
  })

  it('disables sampling at the real successful Vitest finish hook, without output', context => {
    const { timing, stop, write } = control()
    context.onTestFinished(() => {
      expect(stop).toHaveBeenCalledOnce()
      expect(write).not.toHaveBeenCalled()
    })
    expect(attachPreflightTiming(context, timing)).toBe(timing)
    timing.sync('setup', () => 1)
  })

  it('captures abort and failure lifecycle with isolated hook controls, not an actual timeout', async () => {
    const { timing, sample, stop, write } = control()
    const controller = new AbortController(), finished: (() => void)[] = [], failed: (() => void)[] = []
    attachPreflightTiming({ task: { name: 'isolated hook control' }, signal: controller.signal,
      onTestFinished: callback => { finished.push(callback) }, onTestFailed: callback => { failed.push(callback) } }, timing)
    let resolve!: () => void
    const work = timing.verifier('pending', () => new Promise<void>(done => { resolve = done }))()
    sample.wallMs += 5001
    controller.abort(new Error('isolated abort, not a real Vitest timeout'))
    expect(stop).toHaveBeenCalledOnce()
    expect(write).not.toHaveBeenCalled()
    finished.forEach(callback => callback())
    failed.forEach(callback => callback())
    expect(write).toHaveBeenCalledOnce()
    expect(timing.stop().phases[0]?.state).toBe('pending')
    resolve(); await work
    expect(timing.stop().phases[0]?.state).toBe('pending')
    expect(stop).toHaveBeenCalledOnce()
  })
})
