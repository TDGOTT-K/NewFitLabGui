import type { LoadoutPlan } from './model'

/** Session-only editors outlive route components. Never auto-save an unsaved plan. */
export class LoadoutDraft {
  plan = $state<LoadoutPlan | null>(null)
  baseline = $state('')
  busy = $state(false)
  get dirty() { return !!this.plan && JSON.stringify(this.plan) !== this.baseline }
}

export const loadoutDrafts = { fitting: new LoadoutDraft(), characters: new LoadoutDraft() }
