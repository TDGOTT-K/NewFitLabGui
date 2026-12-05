import { expect, it } from 'vitest'
import capture from '../../../tests/fixtures/booster-plan-roll.json'
import type { BoosterRolled } from '../engine/booster-plan-roll'
import { boosterPlanInput, retainBoosterRoll } from './booster-roll'
import { encodePlanClipboard } from './clipboard'
import { copyPlan } from './copy'
import { LOADOUT_KEY, planVersion, readPlans, validPlan, writePlans, type LoadoutPlan } from './model'
import { PlanSessionCache, planSessionKey } from './session'

const roll = capture.response as BoosterRolled
const source: LoadoutPlan = { id: 'source', name: 'Source draft', pilot: { name: 'Snapshot', profile: capture.request.plan.profile },
  items: structuredClone(roll.receipt.payload.plan.items) }

it('retains a deep snapshot and applies only the Host choices, with no change to the source', () => {
  expect(boosterPlanInput({ ...source, pilot: undefined })).toBeUndefined()
  expect(boosterPlanInput(source)).toEqual(capture.request.plan)
  const next = retainBoosterRoll(source, roll)!
  expect(next).toMatchObject({ id: source.id, name: source.name, pilot: source.pilot,
    items: [source.items[0], { ...source.items[1], enabledSideEffects: [2745] }, source.items[2]], boosterReceipt: roll.receipt })
  expect(source.items[1]!.enabledSideEffects).toEqual([2737])
  const clone = copyPlan(next, [next], ' Copy', 'copy')!
  clone.boosterReceipt!.payload.doses[0]!.rolls[0]!.sample = 0
  clone.pilot!.profile.levels[3405] = 0
  expect(next.boosterReceipt!.payload.doses[0]!.rolls[0]!.sample).not.toBe(0)
  expect(next.pilot?.profile.levels[3405]).toBe(1)
  const historical = { ...next, items: [] }
  delete historical.pilot
  expect(validPlan(historical)).toBe(true)
  expect(encodePlanClipboard(historical)).toBeNull()
})

it('keeps a v1 library readable, records receipt-only edits and rejects malformed saved receipts without writing', () => {
  const old = { version: 1 as const, revision: 4, plans: [source, { id: 'legacy', name: 'Legacy', items: [] }] }
  const data = new Map([[LOADOUT_KEY, JSON.stringify(old)]])
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
  expect(readPlans(storage)).toEqual({ status: 'ok', data: old })
  const updated = { ...source, boosterReceipt: roll.receipt }
  const written = writePlans(storage, old, [updated, old.plans[1]!])
  expect(written.ok).toBe(true)
  if (!written.ok) return
  expect(planVersion(written.data, source.id)).toEqual({ created: 0, changed: 5 })
  expect(readPlans(storage)).toEqual({ status: 'ok', data: written.data })
  const saved = data.get(LOADOUT_KEY)
  const malformed = { ...updated, boosterReceipt: { ...roll.receipt, receiptHash: 'bad' } }
  expect(writePlans(storage, written.data, [malformed])).toEqual({ ok: false, reason: 'invalid' })
  expect(data.get(LOADOUT_KEY)).toBe(saved)
})

it('recovers the exact historical receipt for one owner and retains the other owner bytes', () => {
  const plan = retainBoosterRoll(source, roll)!
  const storage = new Map<string, string>()
  const cache = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, raw: string) => { storage.set(key, raw) },
    removeItem: (key: string) => { storage.delete(key) },
  }
  const characters = new PlanSessionCache(cache, 'characters')
  const fitting = new PlanSessionCache(cache, 'fitting')
  const base = { version: 1 as const, baseline: JSON.stringify(source), baseRevision: 4 }
  expect(characters.write({ ...base, owner: 'characters', plan: { ...source, name: 'Other draft' } })).toBeNull()
  const other = cache.getItem(planSessionKey('characters'))
  const draft = { ...base, owner: 'fitting' as const, plan }
  expect(fitting.write(draft)).toBeNull()
  const reopened = new PlanSessionCache(cache, 'fitting')
  expect(reopened.read()).toEqual({ status: 'ok', data: draft })
  expect(reopened.retire()).toBeNull()
  expect(cache.getItem(planSessionKey('characters'))).toBe(other)
})
