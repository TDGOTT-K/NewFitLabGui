import type { EngineClient } from '../engine/client'
import type { FitInput, FitResult } from '../engine/types'
import { hostFailureMessage } from '../engine/host-contract'

export interface InspectorEvaluation {
  status: 'unavailable' | 'received'
  result: FitResult | null
  error?: string
}

/** Never expose private transport details or infer zero values from an absent result.
 * A received result is NOT numeric-state acceptance: that needs the Host contract,
 * a successful fixed fixture, and an operator-reviewed reference in a separate issue.
 */
export async function evaluateInspector(client: EngineClient, input: FitInput): Promise<InspectorEvaluation> {
  try {
    const result = await client.evaluateFit(structuredClone(input))
    const unavailable = result.issues.some(issue => issue.severity === 'error' || issue.code === 'ENGINE_UNAVAILABLE') ||
      (!Object.keys(result.stats).length && !Object.values(result.items).some(item => Object.keys(item).length))
    return { status: unavailable ? 'unavailable' : 'received', result: unavailable ? null : result }
  } catch (cause) {
    const error = hostFailureMessage(cause)
    return { status: 'unavailable', result: null, ...(error ? { error } : {}) }
  }
}
