import { describe, expect, it } from 'vitest'
import { decodeCharacterClipboard } from './clipboard'
import { CHARACTER_KEY, copyProfile, readCharacters, writeCharacters, type CharacterStorage } from './model'

const ids = new Set([3300, 3301])
const legacy = (overrides: Record<string, unknown> = {}) => ({
  format: 'fitlab-character', version: 1, name: 'Alpha', skills: [{ skillTypeId: 3300, level: 3 }], ...overrides,
})
const decode = (value: unknown, catalog: ReadonlySet<number> | null = ids) => decodeCharacterClipboard(JSON.stringify(value), catalog)

describe('isolated character clipboard compatibility', () => {
  it('maps old version1 skills exactly, including explicit zero, without calculation', () => {
    expect(decode(legacy({ skills: [{ skillTypeId: 3300, level: 3 }, { skillTypeId: 3301, level: 0 }] }))).toEqual({
      status: 'valid', name: 'Alpha', profile: { defaultLevel: 0, levels: { 3300: 3, 3301: 0 } },
    })
  })
  it('accepts empty, all five levels and the complete 2000-entry boundary without dropping overrides', () => {
    expect(decode(legacy({ skills: [] }))).toEqual({ status: 'valid', name: 'Alpha', profile: { defaultLevel: 0, levels: {} } })
    // Synthetic identity set tests size/translation only, not canonical EVE membership.
    const skills = Array.from({ length: 2000 }, (_, i) => ({ skillTypeId: i + 1, level: i % 6 }))
    const result = decode(legacy({ skills }), new Set(skills.map(s => s.skillTypeId)))
    expect(result).toEqual({ status: 'valid', name: 'Alpha', profile: {
      defaultLevel: 0, levels: Object.fromEntries(skills.map(s => [s.skillTypeId, s.level])),
    } })
  })
  it('retains new-format default levels and explicit zero even without a catalog', () => {
    expect(decode({ format: 'newfitlab-gui-character', version: 1, name: 'Opaque {name} $&',
      profile: { defaultLevel: 5, levels: { 3300: 0 } } }, null)).toEqual({
      status: 'valid', name: 'Opaque {name} $&', profile: { defaultLevel: 5, levels: { 3300: 0 } },
    })
  })
  it('does not admit old identities while the real or display catalog is unavailable', () => {
    expect(decode(legacy(), null)).toEqual({ status: 'catalog-unavailable' })
    expect(decode(legacy(), new Set())).toEqual({ status: 'invalid' })
    expect(decode(legacy(), new Set([3301]))).toEqual({ status: 'invalid' })
    expect(decode(legacy({ skills: [{ skillTypeId: '3300', level: 3 }] }), null)).toEqual({ status: 'invalid' })
  })
  it.each([null, [], {}, '3300', { skillTypeId: '3300', level: 3 }, { skillTypeId: 3300, level: '3' },
    { skillTypeId: -1, level: 3 }, { skillTypeId: 0, level: 3 }, { skillTypeId: 3300.5, level: 3 },
    { skillTypeId: 2147483648, level: 3 }, { skillTypeId: 3300, level: -1 },
    { skillTypeId: 3300, level: 6 }, { skillTypeId: 3300, level: 1.5 },
    { skillTypeId: 99999999, level: 3 }].map(skill => ({ skill })))('rejects malformed, unknown or non-integer old entries: %j', ({ skill }) => {
    expect(decode(legacy({ skills: [skill] }))).toEqual({ status: 'invalid' })
  })
  it.each([null, {}, 'skills', [{ skillTypeId: 3300, level: 3 }, { skillTypeId: 3300, level: 0 }],
    Array.from({ length: 2001 }, () => ({ skillTypeId: 3300, level: 3 }))].map(skills => ({ skills })))('rejects malformed/duplicate/oversized old arrays', ({ skills }) => {
    expect(decode(legacy({ skills }))).toEqual({ status: 'invalid' })
  })
  it.each([null, 0, '', '  ', 'x'.repeat(81)])('rejects invalid names in both supported formats: %j', name => {
    expect(decode(legacy({ name }))).toEqual({ status: 'invalid' })
    expect(decode({ format: 'newfitlab-gui-character', version: 1, name, profile: { defaultLevel: 0, levels: {} } })).toEqual({ status: 'invalid' })
  })
  it.each([null, [], 42, {}, legacy({ format: 'other' }), legacy({ version: 2 }),
    { format: 'newfitlab-gui-character', version: 1, name: 'Alpha', profile: { defaultLevel: 6, levels: {} } },
    { format: 'newfitlab-gui-character', version: 1, name: 'Alpha', profile: { defaultLevel: 0, levels: { 3300: -1 } } },
    { format: 'newfitlab-gui-character', version: 1, name: 'Alpha', profile: { defaultLevel: 0, levels: [] } },
  ].map(value => ({ value })))('rejects malformed envelopes and profiles: %j', ({ value }) => {
    expect(decode(value)).toEqual({ status: 'invalid' })
  })
  it('bounds text before parsing and distinguishes non-JSON clipboard input', () => {
    expect(decodeCharacterClipboard('x'.repeat(256001), ids)).toEqual({ status: 'invalid' })
    expect(decode(legacy({ padding: 'x'.repeat(256000) }))).toEqual({ status: 'invalid' })
    for (const text of ['', '{', 'plain text']) expect(decodeCharacterClipboard(text, ids)).toEqual({ status: 'empty' })
    expect(decode(legacy({ name: 'x'.repeat(80) }))).toMatchObject({ status: 'valid', name: 'x'.repeat(80) })
  })
  it('allowlists independent GUI inputs and never imports old identity, folder or account fields', () => {
    const payload = legacy({ id: 'all5', folder: 'other', source: 'old', eveCharacterId: 42,
      skills: [{ skillTypeId: 3300, level: 3, unused: 'discard' }] })
    const first = decode(payload), second = decode(payload)
    expect(first).toEqual({ status: 'valid', name: 'Alpha', profile: { defaultLevel: 0, levels: { 3300: 3 } } })
    if (first.status !== 'valid' || second.status !== 'valid') throw new Error('Expected isolated valid inputs')
    first.profile.levels[3300] = 4
    expect(second.profile.levels[3300]).toBe(3)
    expect(payload.skills).toEqual([{ skillTypeId: 3300, level: 3, unused: 'discard' }])
  })
  it('explicit persistence clones imported profiles independently from stored characters and fit snapshots', () => {
    const result = decode(legacy())
    if (result.status !== 'valid') throw new Error('Expected valid isolated input')
    const fitSnapshot = copyProfile(result.profile)
    const data: CharacterStorage = { folders: [], characters: [{ id: 'new-id', name: result.name, folder: '', profile: result.profile }] }
    let raw: string | null = null
    const storage = { getItem: (key: string) => { expect(key).toBe(CHARACTER_KEY); return raw },
      setItem: (key: string, value: string) => { expect(key).toBe(CHARACTER_KEY); raw = value } }
    expect(raw).toBeNull() // Decoding alone is not auto-save (issue 219).
    expect(writeCharacters(storage, data)).toEqual({ ok: true })
    const saved = raw
    result.profile.levels[3300] = 4
    expect(readCharacters(storage)).toMatchObject({ status: 'ok', data: { characters: [{ profile: fitSnapshot }] } })
    expect(raw).toBe(saved); expect(fitSnapshot).toEqual({ defaultLevel: 0, levels: { 3300: 3 } })
  })
  it.each(['corrupt', 'unavailable', 'quota'] as const)('leaves imported inputs and original storage intact on %s Save', failure => {
    const result = decode(legacy())
    if (result.status !== 'valid') throw new Error('Expected isolated input')
    const data: CharacterStorage = { folders: [], characters: [{ id: 'fresh', name: result.name, folder: '', profile: result.profile }] }
    const original = failure === 'corrupt' ? '{original corrupt' : JSON.stringify({ folders: [], characters: [] })
    let writes = 0
    const storage = { getItem: () => { if (failure === 'unavailable') throw new Error('synthetic denial'); return original },
      setItem: () => { writes++; throw new Error('synthetic quota') } }
    expect(writeCharacters(storage, data)).toEqual({ ok: false, reason: failure === 'quota' ? 'write-failed' : failure })
    expect(writes).toBe(failure === 'quota' ? 1 : 0)
    expect(data.characters[0]!.profile).toEqual({ defaultLevel: 0, levels: { 3300: 3 } })
  })
})
