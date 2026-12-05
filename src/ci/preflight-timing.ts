import { monitorEventLoopDelay, performance } from 'node:perf_hooks'

export type TimingSample = {
  wallMs: number; userUs: number; systemUs: number; loopActiveMs: number; loopIdleMs: number
}
export type TimingSource = {
  sample(): TimingSample
  delay(): { samples: number; minMs: number | null; maxMs: number | null; meanMs: number | null }
  stop(): void
  timestamp(): string
}
type Phase = {
  name: string; parent: number | null; start: TimingSample; end?: TimingSample
  state: 'pending' | 'returned' | 'threw' | 'fulfilled' | 'rejected'
}
const phaseLimit = 24
const operationLimit = 16
type Operation = { count: number; threw: number; totalMs: number; maxMs: number }
const rounded = (value: number) => Math.round(value * 1000) / 1000

function realTimingSource(): TimingSource {
  const delay = monitorEventLoopDelay({ resolution: 20 })
  delay.enable()
  return {
    sample() {
      const cpu = process.cpuUsage(), loop = performance.eventLoopUtilization()
      return { wallMs: performance.now(), userUs: cpu.user, systemUs: cpu.system,
        loopActiveMs: loop.active, loopIdleMs: loop.idle }
    },
    delay() {
      const samples = delay.count
      return { samples, minMs: samples ? rounded(delay.min / 1e6) : null,
        maxMs: samples ? rounded(delay.max / 1e6) : null, meanMs: samples ? rounded(delay.mean / 1e6) : null }
    },
    stop: () => { delay.disable() },
    timestamp: () => new Date().toISOString(),
  }
}

function elapsed(start: TimingSample, end: TimingSample) {
  const active = end.loopActiveMs - start.loopActiveMs, idle = end.loopIdleMs - start.loopIdleMs
  return { wallMs: rounded(end.wallMs - start.wallMs), cpuUserMs: rounded((end.userUs - start.userUs) / 1000),
    cpuSystemMs: rounded((end.systemUs - start.systemUs) / 1000), loopActiveMs: rounded(active),
    loopIdleMs: rounded(idle), loopUtilization: active + idle > 0 ? rounded(active / (active + idle)) : null }
}

// Test-only observations, not a timeout budget or a resource-cause classifier.
// CPU/ELU cover the whole Vitest worker process. Nested phases are inclusive;
// gaps include assertions and fixture mutations. A histogram with no samples is
// unavailable, not evidence of zero delay. No timer, wait, retry, I/O or teardown
// is added to the measured operation; only the Node histogram's 20ms sampler runs.
export class PreflightTiming {
  private readonly source: TimingSource
  private readonly start: TimingSample
  private readonly startedAt: string
  private readonly phases: Phase[] = []
  private readonly active: number[] = []
  private readonly operations = new Map<string, Operation>()
  private droppedOperations = 0
  private dropped = 0
  private report: ReturnType<PreflightTiming['capture']> | undefined
  private emitted = false

  constructor(private readonly test: string, private readonly write = (line: string) => console.error(line),
    source?: TimingSource) {
    this.source = source ?? realTimingSource()
    this.start = this.source.sample()
    this.startedAt = this.source.timestamp()
  }

  private begin(name: string) {
    if (this.report) return undefined
    if (this.phases.length === phaseLimit) { this.dropped++; return undefined }
    const index = this.phases.length
    this.phases.push({ name: name.slice(0, 80), parent: this.active.at(-1) ?? null,
      start: this.source.sample(), state: 'pending' })
    this.active.push(index)
    return index
  }

  private end(index: number | undefined, state: Phase['state']) {
    if (index === undefined || this.report) return
    const phase = this.phases[index]!
    phase.end = this.source.sample(); phase.state = state
    this.active.splice(this.active.lastIndexOf(index), 1)
  }

  sync<T>(name: string, operation: () => T): T {
    const index = this.begin(name)
    try {
      const result = operation()
      this.end(index, 'returned')
      return result
    } catch (error) {
      this.end(index, 'threw')
      throw error
    }
  }

  // Aggregate synchronous calls instead of storing one phase per file. Callers
  // use fixed operation labels, never paths/payloads; no success output or I/O.
  // Nested totals are inclusive, not a non-overlapping setup-time partition.
  operation<T>(name: string, operation: () => T): T {
    if (this.report) return operation()
    const label = name.slice(0, 80)
    let entry = this.operations.get(label)
    if (!entry) {
      if (this.operations.size === operationLimit) { this.droppedOperations++; return operation() }
      entry = { count: 0, threw: 0, totalMs: 0, maxMs: 0 }
      this.operations.set(label, entry)
    }
    const start = this.source.sample().wallMs
    let threw = true
    try {
      const result = operation()
      threw = false
      return result
    } finally {
      if (!this.report) {
        const duration = this.source.sample().wallMs - start
        entry.count++; entry.threw += Number(threw)
        entry.totalMs += duration; entry.maxMs = Math.max(entry.maxMs, duration)
      }
    }
  }

  verifier<Args extends unknown[], Result>(name: string, operation: (...args: Args) => Promise<Result>) {
    return async (...args: Args): Promise<Result> => {
      const index = this.begin('verifier.' + name)
      try {
        const result = await operation(...args)
        this.end(index, 'fulfilled')
        return result
      } catch (error) {
        this.end(index, 'rejected')
        throw error
      }
    }
  }

  private capture() {
    const end = this.source.sample()
    return { version: 1, test: this.test.slice(0, 240), startedAt: this.startedAt,
      capturedAt: this.source.timestamp(), measurementScope: 'Vitest worker process; inclusive nested phases',
      ...elapsed(this.start, end), loopDelay: this.source.delay(), droppedPhases: this.dropped,
      operationScope: 'Synchronous calls; inclusive totals, not a setup-time partition',
      droppedOperations: this.droppedOperations,
      operations: [...this.operations].map(([name, entry]) => ({ name, count: entry.count, threw: entry.threw,
        totalMs: rounded(entry.totalMs), maxMs: rounded(entry.maxMs) })),
      phases: this.phases.map((phase, id) => ({ id, name: phase.name, parent: phase.parent, state: phase.state,
        offsetMs: rounded(phase.start.wallMs - this.start.wallMs), ...elapsed(phase.start, phase.end ?? end) })) }
  }

  // Freeze before late timed-out promises settle, and disable the sampler even
  // on success. Reporting never waits for unfinished verifier work or writes files.
  stop() {
    if (!this.report) { this.report = this.capture(); this.source.stop() }
    return this.report
  }

  failure() {
    const report = this.stop()
    if (!this.emitted) { this.emitted = true; this.write('[preflight timing] ' + JSON.stringify(report)) }
    return report
  }
}
