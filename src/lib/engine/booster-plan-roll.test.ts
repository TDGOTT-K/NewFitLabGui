import { expect, it, vi } from 'vitest'
import capture from '../../../tests/fixtures/booster-plan-roll.json'
import { decodeBoosterRoll, decodeBoosterVerification, type BoosterRolled, type BoosterRollRequest,
  type BoosterVerification } from './booster-plan-roll'
import { HostEngineClient } from './client'
import type { HostBridge } from './host-contract'

// Pinned engine b540f1e, public staged `singleBooster` exchange (seed 42).
const request = capture.request as BoosterRollRequest
const rolled = capture.response as BoosterRolled
const verify = { schemaVersion: request.schemaVersion, receipt: rolled.receipt, currentPlan: rolled.resultPlan }
const verification: BoosterVerification = { schemaVersion: request.schemaVersion, receiptHash: rolled.receipt.receiptHash,
  status: 'verified', reason: null, currentPlanMatch: 'matches', loadedData: request.expectedData }

it('binds a real roll to the exact captured inputs, tuple, data and Host-selected outcomes', async () => {
  await expect(decodeBoosterRoll(rolled, request)).resolves.toEqual(rolled)
  for (const alter of [
    (reply: BoosterRolled) => { reply.resultPlan.items[2]!.enabledSideEffects = [] },
    (reply: BoosterRolled) => { reply.resultPlan.profile.levels[3405] = 0 },
    (reply: BoosterRolled) => { reply.receipt.payload.target!.typeId = 15466 },
    (reply: BoosterRolled) => { reply.receipt.payload.doses[0]!.rolls[2]!.applied = false },
    (reply: BoosterRolled) => { reply.receipt.payload.data.dataBuild-- },
    (reply: BoosterRolled) => { reply.receipt.payload.seed++ },
  ]) {
    const reply = structuredClone(rolled)
    alter(reply)
    await expect(decodeBoosterRoll(reply, request)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
  }
})

it('distinguishes Host replay, historical versus current comparison and stale/invalid status', () => {
  expect(decodeBoosterVerification(verification, verify)).toEqual(verification)
  const historical = { ...verification, currentPlanMatch: 'differs' }
  expect(decodeBoosterVerification(historical, { ...verify, currentPlan: request.plan })).toEqual(historical)
  const absent = { ...verification, currentPlanMatch: 'notProvided' }
  expect(decodeBoosterVerification(absent, { ...verify, currentPlan: null })).toEqual(absent)
  for (const reply of [
    { ...verification, status: 'invalid', reason: 'receiptMismatch', currentPlanMatch: 'notChecked' },
    { ...verification, status: 'stale', reason: 'dataMismatch', currentPlanMatch: 'notChecked',
      loadedData: { ...request.expectedData, dataBuild: request.expectedData.dataBuild + 1 } },
  ]) {
    expect(decodeBoosterVerification(reply, verify)).toEqual(reply)
    expect(() => decodeBoosterVerification({ ...reply, currentPlanMatch: 'matches' }, verify)).toThrow()
  }
  expect(() => decodeBoosterVerification(verification, { ...verify, currentPlan: null })).toThrow()
  expect(() => decodeBoosterVerification({ ...verification, receiptHash: 'a'.repeat(64) }, verify)).toThrow()
})

it('uses live data identity and a Host-generated seed, and fails closed for an absent method', async () => {
  const engineInfo = vi.fn(async () => ({ ok: true, result: { schemaVersion: 'fit-eval-v1', engineVersion: '0.1.0',
    ...request.expectedData, unsupported: [], categories: [] } }))
  const rollBoosters = vi.fn(async () => ({ ok: true, result: rolled }))
  const verifyBoosterReceipt = vi.fn(async () => ({ ok: true, result: verification }))
  const client = new HostEngineClient({ engineInfo, rollBoosters, verifyBoosterReceipt } as unknown as HostBridge)
  const input = structuredClone(request.plan)
  const pending = client.rollBoosters(input, request.target!)
  input.profile.levels[3405] = 0
  await expect(pending).resolves.toEqual(rolled)
  expect(rollBoosters).toHaveBeenCalledWith({ schemaVersion: request.schemaVersion, plan: request.plan,
    expectedData: request.expectedData, target: request.target })
  await expect(client.verifyBoosterReceipt(rolled.receipt, rolled.resultPlan)).resolves.toEqual(verification)
  expect(verifyBoosterReceipt).toHaveBeenCalledWith(verify)
  const legacy = new HostEngineClient({ engineInfo } as unknown as HostBridge)
  await expect(legacy.rollBoosters(input)).rejects.toMatchObject({ code: 'ENGINE_UNAVAILABLE' })
  await expect(legacy.verifyBoosterReceipt(rolled.receipt)).rejects.toMatchObject({ code: 'ENGINE_UNAVAILABLE' })
  expect(engineInfo).toHaveBeenCalledTimes(1)
})
