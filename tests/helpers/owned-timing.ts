import { performance } from 'node:perf_hooks'

let sequence = 0

/** Observational only: a diagnostic sink must not change ownership or errors. */
export function ownedTiming(source: 'launch' | 'capture', context: Record<string, unknown> = {}) {
  const started = performance.now(), cpu = process.cpuUsage()
  const traceId = `${process.pid}:${++sequence}`
  return (stage: string, details: Record<string, unknown> = {}) => {
    try {
      const usage = process.cpuUsage(cpu)
      console.info('[owned-electron timing]', JSON.stringify({ source, traceId, stage,
        at: new Date().toISOString(), elapsedMs: performance.now() - started,
        controllerPid: process.pid, cpuUserMicros: usage.user, cpuSystemMicros: usage.system,
        ...context, ...details }))
    } catch { /* Timing is not an ownership/protocol input or an error replacement. */ }
  }
}
