import { describe, expect, it } from 'vitest'
import { commitCharacterPaste, prepareCharacterPaste } from './paste-save'
import { CHARACTER_KEY, COPY_SUFFIX, readCharacters, type CharacterStorage } from './model'

const fixture = (): CharacterStorage => ({ folders: [{ id: 'folder', name: 'Fixture Folder', open: false }], characters: [
  { id: 'alpha', name: 'Alpha', folder: 'folder', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
] })
function memory(initial: string | null) {
  let raw = initial, writes = 0
  return { get raw() { return raw }, get writes() { return writes }, replace: (value: string | null) => { raw = value }, storage: {
    getItem: (key: string) => { expect(key).toBe(CHARACTER_KEY); return raw },
    setItem: (key: string, value: string) => { expect(key).toBe(CHARACTER_KEY); writes++; raw = value },
  } }
}
const input = () => ({ name: 'Alpha', profile: { defaultLevel: 5, levels: { 3300: 0 } } })
function prepare(source: ReturnType<typeof memory>, data = fixture(), id = 'copy') {
  const result = prepareCharacterPaste(source.storage, data, input(), id)
  if (!result.ok) throw new Error(result.reason)
  return result.candidate
}

describe('acknowledged GUI character Paste persistence (no physical fixtures)', () => {
  it('prepares without writing, then acknowledges one saved independent root copy with every override intact', () => {
    const data = fixture(), before = structuredClone(data), source = memory(JSON.stringify(data)), payload = input()
    const result = prepareCharacterPaste(source.storage, data, payload, 'copy')
    if (!result.ok) throw new Error(result.reason)
    expect(source.writes).toBe(0); expect(data).toEqual(before)
    payload.profile.levels[3300] = 4
    expect(result.candidate.character).toEqual({ id: 'copy', name: 'Alpha' + COPY_SUFFIX, folder: '', profile: { defaultLevel: 5, levels: { 3300: 0 } } })
    expect(commitCharacterPaste(source.storage, result.candidate)).toEqual({ ok: true })
    expect(source.writes).toBe(1)
    expect(readCharacters(source.storage)).toEqual({ status: 'ok', data: result.candidate.data })
    expect(data).toEqual(before); expect(result.candidate.data.characters[0]).not.toBe(data.characters[0])
    expect(result.candidate.character.profile).not.toBe(data.characters[0]!.profile)
  })
  it('does not report success before the actual local setItem returns or when it throws', () => {
    const source = memory(JSON.stringify(fixture())), candidate = prepare(source)
    let acknowledged = false, returned = false
    const result = commitCharacterPaste({ ...source.storage, setItem: (key, value) => {
      expect(returned).toBe(false); expect(source.writes).toBe(0)
      source.storage.setItem(key, value); acknowledged = true
    } }, candidate)
    returned = true
    expect(acknowledged).toBe(true); expect(result).toEqual({ ok: true })
    const failure = memory(JSON.stringify(fixture())), failed = prepare(failure)
    expect(commitCharacterPaste({ ...failure.storage, setItem: () => { throw new Error('isolated quota') } }, failed)).toEqual({ ok: false, reason: 'write-failed' })
    expect(failure.writes).toBe(0); expect(failure.raw).toBe(failed.original)
  })
  it('allocates unique bounded old-style copy names for repeated committed input, without modifying Copy semantics', () => {
    const source = memory(JSON.stringify(fixture()))
    const first = prepare(source)
    expect(commitCharacterPaste(source.storage, first)).toEqual({ ok: true })
    const second = prepare(source, first.data, 'second')
    expect(second.character.name).toBe('Alpha' + COPY_SUFFIX + ' 2')
    expect(commitCharacterPaste(source.storage, second)).toEqual({ ok: true })
    expect(second.data.characters.slice(0, 2)).toEqual(first.data.characters)
    const long = prepareCharacterPaste(source.storage, second.data, { ...input(), name: 'x'.repeat(80) }, 'long')
    if (!long.ok) throw new Error(long.reason)
    expect(long.candidate.character.name).toHaveLength(80)
    expect(long.candidate.character.name).toBe('x'.repeat(80 - COPY_SUFFIX.length) + COPY_SUFFIX)
  })
  it('reveals only the captured folder in the same acknowledged write and allocates names across destinations', () => {
    const data = fixture()
    data.folders.push({ id: 'other', name: 'Other Folder', open: false })
    const source = memory(JSON.stringify(data))
    const first = prepareCharacterPaste(source.storage, data, input(), 'first', 'folder')
    if (!first.ok) throw new Error(first.reason)
    expect(first.candidate.character.folder).toBe('folder')
    expect(commitCharacterPaste({ ...source.storage, setItem: () => { throw new Error('isolated quota') } }, first.candidate))
      .toEqual({ ok: false, reason: 'write-failed' })
    expect(source.raw).toBe(first.candidate.original)
    expect(data.folders.map(folder => folder.open)).toEqual([false, false])
    expect(commitCharacterPaste(source.storage, first.candidate)).toEqual({ ok: true })
    expect(readCharacters(source.storage)).toEqual({ status: 'ok', data: first.candidate.data })
    expect(first.candidate.data.folders.map(folder => folder.open)).toEqual([true, false])
    const next = prepare(source, first.candidate.data, 'second')
    expect(next.character).toMatchObject({ name: 'Alpha' + COPY_SUFFIX + ' 2', folder: '' })
    expect(prepareCharacterPaste(source.storage, first.candidate.data, input(), 'missing', 'retired'))
      .toEqual({ ok: false, reason: 'changed' })
    expect(source.writes).toBe(1)
  })
  it('preserves original byte formatting and normalizes only a detached successful candidate', () => {
    const data = fixture(), source = memory(JSON.stringify(data, null, 2)), candidate = prepare(source)
    expect(candidate.original).toBe(source.raw); expect(source.writes).toBe(0)
    expect(commitCharacterPaste(source.storage, candidate)).toEqual({ ok: true })
    expect(candidate.data.folders).toEqual(data.folders)
  })
  it.each(['{corrupt', '', null, JSON.stringify(fixture(), null, 2)])('refuses changed original bytes between consent and acknowledgement: %j', replacement => {
    const source = memory(JSON.stringify(fixture())), candidate = prepare(source)
    source.replace(replacement)
    expect(commitCharacterPaste(source.storage, candidate)).toEqual({ ok: false, reason: replacement === '{corrupt' || replacement === '' ? 'corrupt' : 'changed' })
    expect(source.raw).toBe(replacement); expect(source.writes).toBe(0)
  })
  it.each(['corrupt', 'unavailable', 'changed'] as const)('rejects %s storage before preparing or discarding any draft', failure => {
    const source = memory(failure === 'corrupt' ? '{original corrupt' : JSON.stringify(fixture()))
    const data = fixture(); if (failure === 'changed') data.characters[0]!.name = 'Stale roster'
    const storage = failure === 'unavailable' ? { ...source.storage, getItem: () => { throw new Error('isolated denial') } } : source.storage
    expect(prepareCharacterPaste(storage, data, input(), 'copy')).toEqual({ ok: false, reason: failure })
    expect(source.writes).toBe(0)
  })
  it('preserves existing fitting snapshots and source records across later edits to either pasted or original input', () => {
    const data = fixture(), snapshot = structuredClone(data.characters[0]!.profile), source = memory(JSON.stringify(data)), candidate = prepare(source, data)
    expect(commitCharacterPaste(source.storage, candidate)).toEqual({ ok: true })
    const acknowledged = source.raw
    candidate.character.profile.levels[3300] = 4; data.characters[0]!.profile.levels[3300] = 3
    expect(snapshot).toEqual({ defaultLevel: 5, levels: { 3300: 0 } }); expect(source.raw).toBe(acknowledged)
  })
  it('supports a truly empty library while preserving model limits and fresh identity validation', () => {
    const source = memory(null), data = { folders: [], characters: [] }, candidate = prepare(source, data)
    expect(commitCharacterPaste(source.storage, candidate)).toEqual({ ok: true })
    const collision = prepare(source, candidate.data, 'copy')
    expect(commitCharacterPaste(source.storage, collision)).toEqual({ ok: false, reason: 'invalid' })
    expect(source.writes).toBe(1)
  })
})
