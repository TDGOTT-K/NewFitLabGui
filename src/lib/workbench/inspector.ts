import fixture from '../../../reference/fixture.json'
import type { EngineClient } from '../engine/client'
import type { FitInput, FitResult } from '../engine/types'

/** Only the fixed empty fitting is supported here, not legacy save conversion. */
export function inspectorFixtureInput(): FitInput {
  const fit = fixture.fits[0]!
  if (fit.slots.length || fit.drones.length || fit.skills.length) {
    throw new Error('The inspector fixture requires an explicit engine input mapping')
  }
  return { hullTypeId: fit.shipId, modules: [], drones: [], implants: [], boosters: [],
    skills: { levels: {}, defaultLevel: 0 } }
}

export interface InspectorEvaluation {
  status: 'unavailable' | 'received'
  result: FitResult | null
}

/** Never expose transport errors or infer zero values from an absent result.
 * A received result is NOT numeric-state acceptance: that needs the Host contract,
 * a successful fixed fixture, and an operator-reviewed reference in a separate issue.
 */
export async function evaluateInspector(client: EngineClient, input: FitInput): Promise<InspectorEvaluation> {
  try {
    const result = await client.evaluateFit(structuredClone(input))
    const unavailable = result.issues.some(issue => issue.severity === 'error' || issue.code === 'ENGINE_UNAVAILABLE') ||
      (!Object.keys(result.stats).length && !Object.values(result.items).some(item => Object.keys(item).length))
    return { status: unavailable ? 'unavailable' : 'received', result: unavailable ? null : result }
  } catch {
    return { status: 'unavailable', result: null }
  }
}
