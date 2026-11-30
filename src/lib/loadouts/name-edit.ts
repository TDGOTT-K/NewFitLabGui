import type { LoadoutPlan } from './model'

/** An inline buffer belongs to this exact draft, not just a reusable saved ID. */
export interface PlanNameEdit { readonly plan: LoadoutPlan; readonly original: string }
export const beginPlanName = (plan: LoadoutPlan): PlanNameEdit => ({ plan, original: plan.name })

/** Commit only a valid, still-owned name. No persistence, cloning or fit edits. */
export function finishPlanName(edit: PlanNameEdit, current: LoadoutPlan | null, value: string, commit: boolean): boolean {
  if (!commit || current !== edit.plan || current.name !== edit.original || value.length > 80) return false
  const name = value.trim()
  if (!name || name === current.name) return false
  current.name = name
  return true
}
