import type { EngineClient } from '../engine/client'
import type { FitInput, FitResult } from '../engine/types'
import { hostFailureMessage } from '../engine/host-contract'

export interface InspectorEvaluation {
  status: 'unavailable' | 'received'
  result: FitResult | null
  error?: string
}

/** Physical fitting errors are normal Host results: keep both partial stats and issues. */
export async function evaluateInspector(client: EngineClient, input: FitInput): Promise<InspectorEvaluation> {
  try {
    const result = await client.evaluateFit(structuredClone(input))
    const disconnected = result.issues.some(issue => issue.code === 'ENGINE_UNAVAILABLE')
    const unavailable = disconnected ||
      (!Object.keys(result.stats).length && !Object.values(result.items).some(item => Object.keys(item).length))
    return { status: unavailable ? 'unavailable' : 'received', result: disconnected || unavailable && !result.issues.length ? null : result }
  } catch (cause) {
    const error = hostFailureMessage(cause)
    return { status: 'unavailable', result: null, ...(error ? { error } : {}) }
  }
}
