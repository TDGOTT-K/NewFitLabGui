import { makePlanAnalysisRequest } from '../engine/plan-analysis'
import type { BoosterPlan, BoosterRolled } from '../engine/booster-plan-roll'
import { validPlan, type LoadoutPlan } from './model'

export function boosterPlanInput(plan: LoadoutPlan): BoosterPlan | undefined {
  if (!plan.pilot) return undefined
  const input = makePlanAnalysisRequest(plan.items, plan.pilot.untrained ? 'untrained' : 'profile', plan.pilot.profile, 'pilot-plan-v2')
  if (input?.schemaVersion === 'pilot-plan-v2') return { ...input, schemaVersion: input.schemaVersion }
}

/** The Host client already bound the result to the captured item and pilot inputs. */
export function retainBoosterRoll(plan: LoadoutPlan, roll: BoosterRolled): LoadoutPlan | null {
  const next = structuredClone(plan)
  for (const item of next.items) {
    if (item.kind !== 'booster') continue
    const result = roll.resultPlan.items.find(row => row.kind === item.kind && row.slot === item.slot && row.typeId === item.typeId)
    if (!result) return null
    if (result.enabledSideEffects?.length) item.enabledSideEffects = [...result.enabledSideEffects].sort((a, b) => a - b)
    else delete item.enabledSideEffects
  }
  next.boosterReceipt = structuredClone(roll.receipt)
  return validPlan(next) ? next : null
}
