import type { EngineClient } from '../engine/client'
import { HostClientError } from '../engine/host-contract'
import type { PlanAnalysis, PlanAnalysisRequest } from '../engine/plan-analysis'

export type PlanAnalysisObservation =
  | { phase: 'querying' | 'unavailable' | 'error' }
  | { phase: 'ready'; result: PlanAnalysis }

/** A retired editor stops observing the reply even if the Host is still working. */
export function observePlanAnalysis(
  engine: EngineClient,
  request: PlanAnalysisRequest,
  isCurrent: () => boolean,
  publish: (state: PlanAnalysisObservation) => void,
): () => void {
  const analyze = engine.analyzePlan
  if (!analyze) {
    publish({ phase: 'unavailable' })
    return () => {}
  }
  const captured = structuredClone(request)
  let retired = false
  const current = () => !retired && isCurrent()
  publish({ phase: 'querying' })
  const timer = setTimeout(async () => {
    if (!current()) return
    try {
      const result = await analyze.call(engine, captured)
      if (current()) publish({ phase: 'ready', result })
    } catch (error) {
      if (!current()) return
      const unavailable = error instanceof HostClientError &&
        (error.code === -32601 || error.code === 'ENGINE_UNAVAILABLE')
      publish({ phase: unavailable ? 'unavailable' : 'error' })
    }
  }, 150)
  return () => {
    retired = true
    clearTimeout(timer)
  }
}
