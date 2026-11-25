import { beforeEach } from 'vitest'
import { PreflightTiming } from './preflight-timing'

type TimingContext = {
  task: { name: string }
  signal: AbortSignal
  onTestFinished(callback: () => void): void
  onTestFailed(callback: () => void): void
}

export function attachPreflightTiming(context: TimingContext, timing = new PreflightTiming(context.task.name)) {
  const stop = () => { timing.stop() }
  context.signal.addEventListener('abort', stop, { once: true })
  context.onTestFinished(() => {
    stop()
    context.signal.removeEventListener('abort', stop)
  })
  context.onTestFailed(() => { timing.failure() })
  return timing
}

// Used only by the two sequential preflight test files. Fixtures capture their
// own recorder and verifier wrappers: late work cannot attach to the next test.
export function usePreflightTiming() {
  let current: PreflightTiming
  beforeEach(context => { current = attachPreflightTiming(context) })
  return { current: () => current }
}
