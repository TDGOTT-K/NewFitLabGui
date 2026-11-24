import { planVersion, readPlans, validPlan, validPlanPilot, withPlanPilot, writePlans,
  type LoadoutPlan, type PlanPilotSnapshot, type PlanVersion } from './model'
import type { DraftStorage } from '../workbench/drafts'
import { PlanSessionCache, type PlanOwner, type PlanSessionStorage, type PlanSession, type SessionCommitResult } from './session'
import type { Message } from '../i18n/keyed/messages'
import { sameDraftValue } from '../workbench/draft-values'

/** Session-only editors outlive route components. Never auto-save an unsaved plan. */
export class LoadoutDraft {
  plan = $state<LoadoutPlan | null>(null)
  baseline = $state('')
  baseRevision = $state<number | null>(null)
  sourceVersion = $state<PlanVersion>()
  busy = $state(false)
  sessionReady = $state(false)
  sessionNotice = $state<Message | null>(null)
  private cache: PlanSessionCache | null = null
  private owner: PlanOwner = 'fitting'
  private recoveryUnavailable = false
  private quitSnapshot = $state<string | null>(null)
  get dirty() { return !!this.plan && JSON.stringify(this.plan) !== this.baseline }
  get blocksUnload() { return this.busy || (this.dirty && this.quitSnapshot !== JSON.stringify(this.plan)) }
  approveQuit() {
    if (this.busy) return false
    this.quitSnapshot = JSON.stringify(this.plan)
    return true
  }
  revokeQuitApproval() { this.quitSnapshot = null }
  connectSession(owner: PlanOwner, session: PlanSessionStorage, library: DraftStorage) {
    if (this.sessionReady) return
    this.owner = owner
    const cache = new PlanSessionCache(session, owner)
    const restored = cache.read()
    if ((restored.status === 'ok' && readPlans(library).status !== 'ok') ||
      (restored.status !== 'ok' && restored.status !== 'empty')) {
      // Leave unreadable or unverified recovery bytes alone. A live draft can
      // still use the regular saved library and its independent guards.
      this.recoveryUnavailable = true
      this.sessionFailure()
    } else {
      this.cache = cache
      if (restored.status === 'ok' && !this.plan) {
        this.plan = restored.data.plan; this.baseline = restored.data.baseline; this.baseRevision = restored.data.baseRevision
        this.sourceVersion = restored.data.sourceVersion
        this.sessionNotice = { key: 'loadouts.sessionRestored', params: {} } satisfies Message
      }
    }
    this.sessionReady = true
  }
  private sessionFailure() { this.sessionNotice = { key: 'loadouts.sessionFailed', params: {} } satisfies Message }
  sessionSnapshot(): PlanSession | null {
    return this.dirty && this.plan && this.baseRevision !== null ? {
      version: 1, owner: this.owner, plan: $state.snapshot(this.plan), baseline: this.baseline, baseRevision: this.baseRevision,
      ...(this.baseline && this.sourceVersion ? { sourceVersion: $state.snapshot(this.sourceVersion) } : {}),
    } : null
  }
  cacheSession(value = this.sessionSnapshot()) {
    if (!this.cache || (!value && this.dirty)) return false
    const problem = value ? this.cache.write(value) : this.cache.retire()
    if (problem) this.sessionFailure()
    else if (!value || this.sessionNotice?.key === 'loadouts.sessionFailed') this.sessionNotice = null
    return !problem
  }
  retireSession() {
    if (this.recoveryUnavailable) return true
    if (this.cache?.retire()) { this.sessionFailure(); return false }
    this.sessionNotice = null
    return true
  }
  commitSession<T extends { ok: boolean }>(write: () => T): SessionCommitResult<T> {
    const result = this.cache ? this.cache.commit(write) : write()
    if (!result.ok && 'reason' in result && result.reason === 'session-failed') this.sessionFailure()
    if (result.ok && 'sessionRetirementFailed' in result && result.sessionRetirementFailed) this.sessionFailure()
    return result
  }
  setPilot(owner: LoadoutPlan, pilot: PlanPilotSnapshot): boolean {
    if (this.busy || this.plan !== owner || !validPlan(this.plan) || !validPlanPilot(pilot)) return false
    if (sameDraftValue(this.plan.pilot, pilot)) return true
    this.plan = withPlanPilot($state.snapshot(this.plan), pilot)
    this.revokeQuitApproval()
    return true
  }
  /** Explicit native-close Save, including editors whose route has unmounted. */
  save(storage: DraftStorage): SessionCommitResult<ReturnType<typeof writePlans>> {
    if (this.busy || !validPlan(this.plan)) return { ok: false, reason: 'invalid' }
    const latest = readPlans(storage)
    if (latest.status !== 'ok') return { ok: false, reason: latest.status }
    if (this.baseRevision !== null && latest.data.revision !== this.baseRevision) return { ok: false, reason: 'conflict' }
    const original = latest.data.plans.find(saved => saved.id === this.plan!.id)
    if (this.baseline ? !original || JSON.stringify(original) !== this.baseline : !!original) return { ok: false, reason: 'conflict' }
    if (this.sourceVersion && !sameDraftValue(planVersion(latest.data, this.plan.id), this.sourceVersion)) {
      return { ok: false, reason: 'conflict' }
    }
    const plan = structuredClone($state.snapshot(this.plan)); plan.name = plan.name.trim()
    const plans = latest.data.plans.some(saved => saved.id === plan.id)
      ? latest.data.plans.map(saved => saved.id === plan.id ? plan : saved) : [...latest.data.plans, plan]
    const result = this.commitSession(() => writePlans(storage, { ...latest.data, revision: this.baseRevision ?? latest.data.revision }, plans))
    if (result.ok) {
      this.plan = plan; this.baseline = JSON.stringify(plan); this.baseRevision = result.data.revision
      this.sourceVersion = planVersion(result.data, plan.id)
      this.revokeQuitApproval()
      if (!this.recoveryUnavailable && !('sessionRetirementFailed' in result && result.sessionRetirementFailed)) this.sessionNotice = null
    }
    return result
  }
}

export const loadoutDrafts = { fitting: new LoadoutDraft(), characters: new LoadoutDraft() }
