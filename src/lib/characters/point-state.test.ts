import { describe, expect, it } from 'vitest'
import { pendingSkillPoints, skillPointNotice, startSkillPointRequest, type SkillPointState } from './point-state'
import type { CharacterAvailability, CharacterSkillClient } from './adapter'
import type { SkillProfile } from '../engine/types'
import { languages, type Language } from '../i18n/languages'
import { renderMessage, t } from '../i18n/keyed/messages'

// Isolated negative presentation controls only; no successful Host SP payloads.
function deferred() {
  let resolve!: (value: CharacterAvailability<number>) => void, reject!: (reason: unknown) => void
  const promise = new Promise<CharacterAvailability<number>>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const unavailable: CharacterAvailability<number> = { status: 'unavailable',
  reason: { key: 'characters.skillsUnavailable', params: {} } }
const profile = (): SkillProfile => ({ defaultLevel: 5, levels: { 3300: 0, 3302: 3 } })
const settle = async () => { await Promise.resolve(); await Promise.resolve() }

describe('character SP explanation request ownership', () => {
  it('publishes pending immediately, then a localized unavailable descriptor without inventing a value', async () => {
    const request = deferred(), states: SkillPointState[] = []
    startSkillPointRequest({ points: () => request.promise }, profile(), state => states.push(state))
    expect(states).toEqual([pendingSkillPoints()])
    request.resolve(unavailable); await settle()
    expect(states).toEqual([pendingSkillPoints(), { status: 'unavailable', value: null }])
    expect(skillPointNotice(states[1]!)).toEqual({ key: 'characters.pointsUnavailable', params: {} })
  })

  it('sanitizes rejected request details instead of exposing transport text or a guessed runtime cause', async () => {
    const request = deferred(), states: SkillPointState[] = []
    startSkillPointRequest({ points: () => request.promise }, profile(), state => states.push(state))
    request.reject(new Error('opaque private transport diagnostic')); await settle()
    expect(states).toEqual([pendingSkillPoints(), { status: 'error', value: null }])
    expect(skillPointNotice(states[1]!)).toEqual({ key: 'characters.pointsFailed', params: {} })
    expect(JSON.stringify(states)).not.toContain('opaque private')
  })

  it('handles a synchronously throwing client with the same sanitized error state', async () => {
    const states: SkillPointState[] = []
    startSkillPointRequest({ points: () => { throw new Error('untrusted diagnostic') } }, profile(), state => states.push(state))
    await settle()
    expect(states).toEqual([pendingSkillPoints(), { status: 'error', value: null }])
  })

  it('does not forward unavailable reason parameters as SP diagnostics', async () => {
    const states: SkillPointState[] = []
    startSkillPointRequest({ points: async () => ({ status: 'unavailable',
      reason: { key: 'characters.moveFolder', params: { name: 'opaque transport detail' } } }) }, profile(), state => states.push(state))
    await settle()
    expect(states.at(-1)).toEqual({ status: 'unavailable', value: null })
    expect(skillPointNotice(states.at(-1)!)).toEqual({ key: 'characters.pointsUnavailable', params: {} })
  })

  for (const value of [NaN, Infinity, -1]) {
    it(`keeps invalid supplied number ${String(value)} unavailable without substituting zero`, async () => {
      const states: SkillPointState[] = []
      startSkillPointRequest({ points: async () => ({ status: 'available', value }) }, profile(), state => states.push(state))
      await settle()
      expect(states.at(-1)).toEqual({ status: 'unavailable', value: null })
    })
  }

  it('uses independent exact snapshots for the total and each group, including explicit zero under default V', async () => {
    const original = profile(), before = structuredClone(original), ids = [3302, 3300]
    const calls: { profile: SkillProfile; ids?: number[] }[] = []
    const client: Pick<CharacterSkillClient, 'points'> = { points: async (profile, ids) => {
      calls.push({ profile, ids }); return unavailable
    } }
    startSkillPointRequest(client, original, () => {})
    startSkillPointRequest(client, original, () => {}, ids)
    expect(calls.map(call => call.profile)).toEqual([before, before])
    expect(calls.map(call => call.ids)).toEqual([undefined, [3302, 3300]])
    expect(calls[0]!.profile).not.toBe(original)
    expect(calls[1]!.profile.levels).not.toBe(calls[0]!.profile.levels)
    expect(calls[1]!.ids).not.toBe(ids)
    calls[0]!.profile.levels[3300] = 4
    calls[1]!.ids!.reverse()
    expect(original).toEqual(before)
    expect(calls[1]!.profile).toEqual(before)
    expect(ids).toEqual([3302, 3300])
    await settle()
  })

  it('does not let group settlement replace a pending total or a neighboring group', async () => {
    const total = deferred(), first = deferred(), second = deferred()
    const states: Record<string, SkillPointState> = {}
    startSkillPointRequest({ points: () => total.promise }, profile(), state => { states.total = state })
    startSkillPointRequest({ points: () => first.promise }, profile(), state => { states.first = state }, [3300])
    startSkillPointRequest({ points: () => second.promise }, profile(), state => { states.second = state }, [3302])
    first.resolve(unavailable); await settle()
    expect(states).toEqual({ total: pendingSkillPoints(), first: { status: 'unavailable', value: null }, second: pendingSkillPoints() })
    total.reject(new Error('private')); await settle()
    expect(states.total).toEqual({ status: 'error', value: null })
    expect(states.second).toEqual(pendingSkillPoints())
    second.resolve(unavailable); await settle()
    expect(states.first).toEqual(states.second)
  })

  for (const late of ['unavailable', 'rejected'] as const) {
    it(`ignores a canceled late ${late} response after profile replacement`, async () => {
      const old = deferred(), replacement = deferred()
      let state = pendingSkillPoints()
      const stop = startSkillPointRequest({ points: () => old.promise }, profile(), next => { state = next })
      stop(); stop() // Cleanup is idempotent; no abort capability is invented.
      startSkillPointRequest({ points: () => replacement.promise }, { defaultLevel: 0, levels: { 3300: 3 } }, next => { state = next })
      if (late === 'unavailable') old.resolve(unavailable)
      else old.reject(new Error('old private failure'))
      await settle()
      expect(state).toEqual(pendingSkillPoints())
      replacement.reject(new Error('current private failure')); await settle()
      expect(state).toEqual({ status: 'error', value: null })
    })
  }

  it('clears previous unavailable/error explanations immediately when a replacement request begins', async () => {
    for (const prior of ['unavailable', 'error'] as const) {
      let state: SkillPointState = { status: prior, value: null }
      const request = deferred()
      const cancel = startSkillPointRequest({ points: () => request.promise }, profile(), next => { state = next })
      expect(state).toEqual(pendingSkillPoints())
      cancel(); request.resolve(unavailable); await settle()
      expect(state).toEqual(pendingSkillPoints())
    }
  })

  it('retains localized descriptors and minimum-vs-account semantics without replaying requests', async () => {
    let calls = 0, state = pendingSkillPoints()
    startSkillPointRequest({ points: async () => { calls++; return unavailable } }, profile(), next => { state = next })
    await settle()
    for (const locale of Object.keys(languages) as Language[]) {
      const semantics = t(locale, 'catalog.minimumPointsNote')
      for (const status of ['pending', 'unavailable', 'error'] as const) {
        const notice = skillPointNotice({ status, value: null })!
        const text = renderMessage(locale, notice)
        const hint = t(locale, 'characters.pointsStateHint', { semantics, state: text })
        expect(text.length).toBeGreaterThan(0)
        expect(hint).toContain(semantics)
        expect(hint).toContain(text)
        expect(hint).not.toContain('private')
      }
    }
    expect(state).toEqual({ status: 'unavailable', value: null })
    expect(calls).toBe(1)
  })
})
