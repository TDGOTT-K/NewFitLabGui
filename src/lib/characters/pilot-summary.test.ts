import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { pilotSkillSummary } from './pilot-summary'
import { copyProfile, readCharacters, type GuiCharacter } from './model'
import { ALL_FIVE, NO_SKILLS, type SkillProfile } from '../engine/types'
import { sameDraftValue } from '../workbench/draft-values'
import { languages, type Language } from '../i18n/languages'
import { renderMessage } from '../i18n/keyed/messages'

const person = (profile: SkillProfile, id = 'synthetic-local'): GuiCharacter => ({ id, profile, name: 'Local <b>{name} $&</b>', folder: '' })

describe('truthful local pilot skill summaries', () => {
  it('counts only explicit positive entries under default zero, including a known empty profile', () => {
    const cases: Array<[SkillProfile['levels'], number]> = [[{}, 0], [{ 3300: 0 }, 0], [{ 3300: 3, 3311: 0 }, 1], [{ 3300: 3, 3311: 4, 3320: 0 }, 2]]
    for (const [levels, count] of cases) {
      assert.deepEqual(pilotSkillSummary(person({ defaultLevel: 0, levels })), { key: 'characters.customSummary', params: { count } })
    }
  })
  it('keeps every unenumerated nonzero default unknown regardless of explicit overrides', () => {
    const overrides: SkillProfile['levels'][] = [{}, { 3300: 0 }, { 3300: 0, 3311: 5 }]
    for (const defaultLevel of [1, 2, 3, 4, 5]) for (const levels of overrides) {
      assert.deepEqual(pilotSkillSummary(person({ defaultLevel, levels })), { key: 'characters.customUnknown', params: {} })
    }
    assert.deepEqual(pilotSkillSummary(person(ALL_FIVE, 'all5')), { key: 'characters.builtinUnknown', params: {} })
    assert.deepEqual(pilotSkillSummary(person(NO_SKILLS, 'none')), { key: 'characters.builtinSummary', params: { count: 0 } })
  })
  it('does not mutate or couple independent raw profiles, explicit zero, names or identities', () => {
    const first = person({ defaultLevel: 0, levels: { 3300: 3, 3311: 0 } })
    const second = { ...person(copyProfile(first.profile), 'synthetic-other'), name: first.name }
    const original = structuredClone(first)
    Object.freeze(first.profile.levels); Object.freeze(first.profile); Object.freeze(first)
    assert.deepEqual(pilotSkillSummary(first), { key: 'characters.customSummary', params: { count: 1 } })
    second.profile.levels[3311] = 4
    assert.deepEqual(pilotSkillSummary(second), { key: 'characters.customSummary', params: { count: 2 } })
    assert.deepEqual(first, original)
    assert.deepEqual(pilotSkillSummary(first), { key: 'characters.customSummary', params: { count: 1 } })
  })
  it('does not substitute count equality for exact snapshot or GUI identity equality', () => {
    const saved = person({ defaultLevel: 0, levels: { 3300: 3, 3311: 0 } })
    const fitProfile = copyProfile(saved.profile)
    const sameCountEdit = { ...saved, profile: { defaultLevel: 0, levels: { 3300: 4, 3311: 0 } } }
    assert.deepEqual(pilotSkillSummary(saved), pilotSkillSummary(sameCountEdit))
    assert.equal(sameDraftValue(fitProfile, sameCountEdit.profile), false)
    const other = { ...saved, id: 'synthetic-other' }
    assert.equal(sameDraftValue(fitProfile, other.profile), true)
    assert.notEqual(saved.id, other.id)
    assert.deepEqual(fitProfile, { defaultLevel: 0, levels: { 3300: 3, 3311: 0 } })
  })
  it('uses the existing localized summary/plural and number formatting in all seven locales', () => {
    assert.equal(renderMessage('en', pilotSkillSummary(person({ defaultLevel: 0, levels: { 3300: 3 } }))), 'Custom character · 1 skill')
    assert.equal(renderMessage('en', pilotSkillSummary(person({ defaultLevel: 0, levels: { 3300: 3, 3311: 4 } }))), 'Custom character · 2 skills')
    // Inert local entry IDs, NOT an official catalog or a claim about the skill universe.
    const profile = { defaultLevel: 0, levels: Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [i + 1, 1])) }
    for (const locale of Object.keys(languages) as Language[]) {
      const text = renderMessage(locale, pilotSkillSummary(person(profile)))
      assert.ok(text.includes(new Intl.NumberFormat(locale).format(1200)), locale)
      assert.ok(!text.includes('—'), locale)
    }
  })
  it('summarizes only successfully read saved profiles without writes or changing failed-library guards', () => {
    const saved = person({ defaultLevel: 0, levels: { 3300: 3, 3311: 0 } })
    const raw = JSON.stringify({ characters: [saved], folders: [] })
    let writes = 0
    const storage = { getItem: () => raw, setItem: () => { writes++ } }
    const loaded = readCharacters(storage)
    assert.equal(loaded.status, 'ok')
    if (!('data' in loaded)) throw new Error('Expected isolated local profile')
    assert.deepEqual(pilotSkillSummary(loaded.data.characters[0]!), { key: 'characters.customSummary', params: { count: 1 } })
    loaded.data.characters[0]!.profile.levels[3300] = 5
    assert.equal(storage.getItem(), raw); assert.equal(writes, 0)
    assert.deepEqual(readCharacters({ getItem: () => '{broken', setItem: storage.setItem }), { status: 'corrupt' })
    assert.deepEqual(readCharacters({ getItem: () => { throw new Error('Synthetic denied read') }, setItem: storage.setItem }), { status: 'unavailable' })
    assert.equal(writes, 0)
  })
})
