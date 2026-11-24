import type { DraftStorage } from '../workbench/drafts'
import { validPlan, validPlanVersion, type LoadoutPlan, type PlanVersion } from './model'

export type PlanOwner = 'fitting' | 'characters'
export const planSessionKey = (owner: PlanOwner) => `newfitlab.gui.plan-session.${owner}.v1`
export interface PlanSessionStorage extends DraftStorage { removeItem(key: string): void }
export interface PlanSession {
  version: 1
  owner: PlanOwner
  plan: LoadoutPlan
  /** Exact saved serialization, not a baseline inferred from today's library. */
  baseline: string
  baseRevision: number
  sourceVersion?: PlanVersion
}
export type SessionProblem = 'corrupt' | 'unavailable' | 'changed' | 'write-failed' | 'invalid'
export type SessionCommitResult<T extends { ok: boolean }> =
  T | (T & { sessionRetirementFailed: true }) | { ok: false; reason: 'session-failed' }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function validSession(v: unknown, owner: PlanOwner): v is PlanSession {
  if (!object(v) || Object.keys(v).some(k => !['version', 'owner', 'plan', 'baseline', 'baseRevision', 'sourceVersion'].includes(k)) ||
    v.version !== 1 || v.owner !== owner || typeof v.baseline !== 'string' ||
    !Number.isSafeInteger(v.baseRevision) || (v.baseRevision as number) < 0 ||
    !object(v.plan) || typeof v.plan.name !== 'string' || v.plan.name.length > 80 ||
    // A temporarily blank name is a valid editor buffer, not a valid saved plan.
    !validPlan({ ...v.plan, name: v.plan.name.trim() ? v.plan.name : 'Draft' })) return false
  if (JSON.stringify(v.plan) === v.baseline) return false
  if (v.baseline === '') return !('sourceVersion' in v)
  try {
    const original: unknown = JSON.parse(v.baseline)
    return validPlan(original) && original.id === v.plan.id &&
      (!('sourceVersion' in v) || validPlanVersion(v.sourceVersion, v.baseRevision as number))
  } catch { return false }
}

/** One document's exact-byte lease on ONE owner key. Never repair unknown bytes. */
export class PlanSessionCache {
  private raw: string | null = null
  private blocked: SessionProblem | null = null
  private storage: PlanSessionStorage
  readonly owner: PlanOwner
  constructor(storage: PlanSessionStorage, owner: PlanOwner) { this.storage = storage; this.owner = owner }
  read(): { status: 'ok'; data: PlanSession } | { status: 'empty' | SessionProblem } {
    try { this.raw = this.storage.getItem(planSessionKey(this.owner)) }
    catch { this.blocked = 'unavailable'; return { status: 'unavailable' } }
    if (this.raw === null) return { status: 'empty' }
    try {
      const value: unknown = JSON.parse(this.raw)
      if (validSession(value, this.owner)) return { status: 'ok', data: structuredClone(value) }
    } catch { /* Original bytes remain at their original key. */ }
    this.blocked = 'corrupt'; return { status: 'corrupt' }
  }
  private available(): SessionProblem | null {
    if (this.blocked) return this.blocked
    try {
      if (this.storage.getItem(planSessionKey(this.owner)) !== this.raw) return this.blocked = 'changed'
    } catch { return this.blocked = 'unavailable' }
    return null
  }
  write(value: PlanSession): SessionProblem | null {
    if (!validSession(value, this.owner)) return 'invalid'
    const problem = this.available()
    if (problem) return problem
    if (this.raw !== null) {
      const previous = JSON.parse(this.raw) as PlanSession
      if (previous.baseline === value.baseline && previous.baseRevision === value.baseRevision &&
        previous.sourceVersion?.created === value.sourceVersion?.created && previous.sourceVersion?.changed === value.sourceVersion?.changed &&
        JSON.stringify(previous.plan) === JSON.stringify(value.plan)) return null
    }
    return this.replace(JSON.stringify(value))
  }
  private replace(next: string | null): SessionProblem | null {
    const problem = this.available()
    if (problem) return problem
    if (next === this.raw) return null
    try {
      if (next === null) this.storage.removeItem(planSessionKey(this.owner))
      else this.storage.setItem(planSessionKey(this.owner), next)
      this.raw = next; return null
    } catch { return 'write-failed' }
  }
  retire(): SessionProblem | null { return this.replace(null) }
  /** Verify this owner's lease, but retain its exact bytes until the library
   * acknowledges the mutation. The stores are not an atomic transaction: a
   * later retirement failure warns about cache cleanup, not a failed Save. */
  commit<T extends { ok: boolean }>(write: () => T): SessionCommitResult<T> {
    if (this.available()) return { ok: false, reason: 'session-failed' }
    const result = write()
    if (!result.ok) return result
    return this.retire() ? { ...result, sessionRetirementFailed: true as const } : result
  }
}
