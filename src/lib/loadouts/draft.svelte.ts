import { planVersion, readPlans, validPlan, validPlanPilot, withPlanPilot, writePlans,
  type LoadoutPlan, type PlanPilotSnapshot, type PlanVersion } from './model'
import type { DraftStorage } from '../workbench/drafts'
import { sameDraftValue } from '../workbench/draft-values'

/** Session-only editors outlive route components. Never auto-save an unsaved plan. */
export class LoadoutDraft {
  plan = $state<LoadoutPlan | null>(null)
  baseline = $state('')
  baseRevision = $state<number | null>(null)
  sourceVersion = $state<PlanVersion>()
  busy = $state(false)
  private quitSnapshot = $state<string | null>(null)
  get dirty() { return !!this.plan && JSON.stringify(this.plan) !== this.baseline }
  get blocksUnload() { return this.busy || (this.dirty && this.quitSnapshot !== JSON.stringify(this.plan)) }
  approveQuit() {
    if (this.busy) return false
    this.quitSnapshot = JSON.stringify(this.plan)
    return true
  }
  revokeQuitApproval() { this.quitSnapshot = null }
  setPilot(owner: LoadoutPlan, pilot: PlanPilotSnapshot): boolean {
    if (this.busy || this.plan !== owner || !validPlan(this.plan) || !validPlanPilot(pilot)) return false
    if (sameDraftValue(this.plan.pilot, pilot)) return true
    this.plan = withPlanPilot($state.snapshot(this.plan), pilot)
    this.revokeQuitApproval()
    return true
  }
  /** Explicit native-close Save, including editors whose route has unmounted. */
  save(storage: DraftStorage): ReturnType<typeof writePlans> {
    if (this.busy || !validPlan(this.plan)) return { ok: false, reason: 'invalid' }
    const latest = readPlans(storage)
    if (latest.status !== 'ok') return { ok: false, reason: latest.status }
    const plan = structuredClone($state.snapshot(this.plan)); plan.name = plan.name.trim()
    const plans = latest.data.plans.some(saved => saved.id === plan.id)
      ? latest.data.plans.map(saved => saved.id === plan.id ? plan : saved) : [...latest.data.plans, plan]
    const result = writePlans(storage, { ...latest.data, revision: this.baseRevision ?? latest.data.revision }, plans)
    if (result.ok) {
      this.plan = plan
      this.baseline = JSON.stringify(plan)
      this.baseRevision = result.data.revision
      this.sourceVersion = planVersion(result.data, plan.id)
    }
    return result
  }
}

export const loadoutDrafts = { fitting: new LoadoutDraft(), characters: new LoadoutDraft() }
