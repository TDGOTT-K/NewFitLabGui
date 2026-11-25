import { describe, it } from 'vitest'
import assert from 'node:assert/strict'
import { CHARACTER_DRAFT_KEY, clearCharacterDraft, commitCharacterDraft, connectCharacterDraft, readCharacterDraft, writeCharacterDraft, type CharacterSessionDraft } from './session-draft'
import { CHARACTER_KEY, readCharacters, writeCharacters, type CharacterStorage } from './model'

const library = (): CharacterStorage => ({ folders: [{ id: 'folder', name: 'Synthetic Folder' }], characters: [
  { id: 'alpha', name: 'Synthetic Alpha', folder: 'folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
  { id: 'beta', name: 'Synthetic Beta', folder: '', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
] })
const copy = (): CharacterSessionDraft => ({ version: 1, selectedId: 'alpha', original: null,
  draft: { id: 'new-copy', name: 'Exact {draft} <name>', folder: 'folder', profile: { defaultLevel: 5, levels: { 3300: 0, 3302: 3 } } } })
function memory(raw: string | null = null) {
  const keys: string[] = [], writes: string[] = []
  return { get raw() { return raw }, keys, writes, storage: {
    getItem(key: string) { keys.push(key); return raw },
    setItem(key: string, value: string) { keys.push(key); writes.push(value); raw = value },
  } }
}

describe('strict independent GUI character session draft', () => {
  it('round-trips exact copy identity/name/folder/raw profile and makes independent snapshots', () => {
    const data = library(), before = structuredClone(data), draft = copy(), source = memory()
    assert.deepEqual(writeCharacterDraft(source.storage, data, draft), { ok: true })
    assert.deepEqual(readCharacterDraft(source.storage, data), { status: 'ok', value: draft })
    const loaded = readCharacterDraft(source.storage, data)
    assert.equal(loaded.status, 'ok')
    if (loaded.status !== 'ok') throw new Error('Expected synthetic session draft')
    loaded.value.draft.profile.levels[3300] = 4
    assert.deepEqual(readCharacterDraft(source.storage, data), { status: 'ok', value: draft })
    assert.deepEqual(data, before)
    assert(source.keys.every(key => key === CHARACTER_DRAFT_KEY))
    assert.notEqual(CHARACTER_DRAFT_KEY, CHARACTER_KEY)
  })
  it('restores edits only to their unchanged saved owner, never another selected record', () => {
    const data = library(), original = structuredClone(data.characters[0]!)
    const value: CharacterSessionDraft = { version: 1, selectedId: original.id, original, draft: structuredClone(original) }
    value.draft.profile.levels[3300] = 4
    const source = memory(JSON.stringify(value))
    assert.deepEqual(readCharacterDraft(source.storage, data), { status: 'ok', value })
    const renamed = library(); renamed.characters[0]!.name = 'Changed elsewhere'
    assert.deepEqual(readCharacterDraft(source.storage, renamed), { status: 'stale' })
    const changed = library(); changed.characters[0]!.profile.levels[3300] = 5
    assert.deepEqual(readCharacterDraft(source.storage, changed), { status: 'stale' })
    assert.deepEqual(readCharacterDraft(source.storage, { ...data, characters: data.characters.slice(1) }), { status: 'stale' })
    assert.equal(source.writes.length, 0)
  })
  it('rejects new-ID collisions, dangling destinations and missing selection without changing originals', () => {
    const data = library()
    for (const draft of [
      { ...copy(), draft: { ...copy().draft, id: 'alpha' } },
      { ...copy(), draft: { ...copy().draft, folder: 'missing' } },
      { ...copy(), selectedId: 'missing' },
    ]) {
      const source = memory(JSON.stringify(draft))
      assert.deepEqual(readCharacterDraft(source.storage, data), { status: 'stale' })
      assert.deepEqual(writeCharacterDraft(source.storage, data, draft), { ok: false, reason: 'invalid' })
      assert.equal(source.writes.length, 0)
    }
  })
  it('fails closed on malformed envelopes and never rewrites or retires those bytes', () => {
    const draft = copy()
    const malformed: unknown[] = [{}, [], 0, { ...draft, version: 2 }, { ...draft, extra: true },
      { ...draft, selectedId: '' }, { ...draft, draft: { ...draft.draft, id: 'all5' } },
      { ...draft, draft: { ...draft.draft, name: ' ' } }, { ...draft, draft: { ...draft.draft, name: 'x'.repeat(81) } },
      { ...draft, draft: { ...draft.draft, extra: 'not-owned' } },
      { ...draft, draft: { ...draft.draft, profile: { defaultLevel: 6, levels: {} } } },
      { ...draft, draft: { ...draft.draft, profile: { defaultLevel: 0, levels: { 3300: -1 } } } },
      { ...draft, draft: { ...draft.draft, profile: { defaultLevel: 0, levels: {}, extra: true } } },
      { ...draft, original: library().characters[0] },
    ]
    for (const raw of ['', '{', ...malformed.map(value => JSON.stringify(value))]) {
      const source = memory(raw)
      assert.deepEqual(readCharacterDraft(source.storage, library()), { status: 'corrupt' })
      assert.deepEqual(writeCharacterDraft(source.storage, library(), copy()), { ok: false, reason: 'corrupt' })
      assert.deepEqual(clearCharacterDraft(source.storage), { ok: false, reason: 'corrupt' })
      assert.equal(source.raw, raw)
      assert.equal(source.writes.length, 0)
    }
  })
  it('accepts missing/tombstoned sessions and retires by writing null, never removeItem', () => {
    for (const raw of [null, 'null']) assert.deepEqual(readCharacterDraft(memory(raw).storage, library()), { status: 'empty' })
    const source = memory(JSON.stringify(copy()))
    assert.deepEqual(clearCharacterDraft(source.storage), { ok: true })
    assert.deepEqual(source.writes, ['null'])
    assert.deepEqual(readCharacterDraft(source.storage, library()), { status: 'empty' })
  })
  it('contains lazy-getter/read and quota/write failures without destroying the current session', () => {
    let writes = 0
    const denied = { getItem(): string | null { throw new Error('synthetic denied') }, setItem() { writes++ } }
    assert.deepEqual(readCharacterDraft(denied, library()), { status: 'unavailable' })
    assert.deepEqual(writeCharacterDraft(denied, library(), copy()), { ok: false, reason: 'unavailable' })
    assert.deepEqual(clearCharacterDraft(denied), { ok: false, reason: 'unavailable' })
    assert.equal(writes, 0)
    const raw = JSON.stringify(copy())
    const quota = { getItem: () => raw, setItem() { throw new Error('synthetic quota') } }
    assert.deepEqual(writeCharacterDraft(quota, library(), copy()), { ok: false, reason: 'write-failed' })
    assert.deepEqual(clearCharacterDraft(quota), { ok: false, reason: 'write-failed' })
    assert.deepEqual(readCharacterDraft(quota, library()), { status: 'ok', value: copy() })
  })
  it('rejects sessions whose new/existing identity no longer matches the saved owner', () => {
    const data = library(), draft = copy(), source = memory(JSON.stringify(draft))
    data.characters.push(structuredClone(draft.draft))
    assert.deepEqual(readCharacterDraft(source.storage, data), { status: 'stale' })
    const original = structuredClone(data.characters[0]!)
    const edited: CharacterSessionDraft = { version: 1, selectedId: original.id, original, draft: structuredClone(original) }
    edited.draft.profile.levels[3300] = 4
    data.characters[0] = structuredClone(edited.draft)
    assert.deepEqual(readCharacterDraft(memory(JSON.stringify(edited)).storage, data), { status: 'stale' })
    edited.original = structuredClone(edited.draft)
    const reverted = memory(JSON.stringify(edited))
    assert.deepEqual(connectCharacterDraft(reverted.storage, data).restored, { status: 'empty' })
    assert.deepEqual(reverted.writes, ['null'])
    assert.equal(source.writes.length, 0)
  })
  it('keeps an owned reverted draft active when quarantine of its recovery bytes fails', () => {
    const data = library(), original = structuredClone(data.characters[0]!)
    const value: CharacterSessionDraft = { version: 1, selectedId: original.id, original, draft: structuredClone(original) }
    const source = memory(JSON.stringify(value))
    let deny = true
    const result = connectCharacterDraft({ ...source.storage, setItem(key, raw) {
      if (deny) throw new Error('Synthetic retirement denial')
      source.storage.setItem(key, raw)
    } }, data)
    assert.deepEqual(result.restored, { status: 'ok', value })
    assert.equal(result.retirementFailed, true)
    assert.equal(source.raw, JSON.stringify(value))
    if (!result.owner) throw new Error('Expected the existing owner')
    deny = false
    assert.deepEqual(clearCharacterDraft(result.owner), { ok: true })
    assert.equal(source.raw, 'null')
  })
  it('cannot bypass saved-library corrupt/unavailable guards through a valid session draft', () => {
    const draft = copy(), session = memory(JSON.stringify(draft))
    const corrupt = memory('{saved-library-corrupt')
    assert.deepEqual(readCharacters(corrupt.storage), { status: 'corrupt' })
    assert.deepEqual(writeCharacters(corrupt.storage, library()), { ok: false, reason: 'corrupt' })
    let writes = 0
    const unavailable = { getItem(): string | null { throw new Error('synthetic denied') }, setItem() { writes++ } }
    assert.deepEqual(writeCharacters(unavailable, library()), { ok: false, reason: 'unavailable' })
    assert.equal(writes, 0)
    assert.equal(corrupt.writes.length, 0)
    assert.equal(session.raw, JSON.stringify(draft))
    assert.equal(session.writes.length, 0)
  })
  it('blocks the explicit library commit if session retirement fails, including stale-cache no-op Save', () => {
    const data = library(), original = structuredClone(data.characters[0]!)
    const current: CharacterSessionDraft = { version: 1, selectedId: original.id, original, draft: structuredClone(original) }
    const older = structuredClone(current); older.draft.profile.levels[3300] = 4
    const raw = JSON.stringify(older)
    let commits = 0
    const denied = { getItem: () => raw, setItem() { throw new Error('synthetic quota') } }
    assert.deepEqual(commitCharacterDraft(denied, data, current, () => { commits++; return true }), { status: 'session-failed' })
    assert.equal(commits, 0)
    const source = memory(raw)
    assert.deepEqual(commitCharacterDraft(source.storage, data, current, () => { commits++; return true }), { status: 'saved' })
    assert.equal(commits, 1)
    assert.equal(source.raw, 'null')
    assert.deepEqual(readCharacterDraft(source.storage, data), { status: 'empty' })
  })
  it('restores exact session recovery on failed library commit without mutating saved originals', () => {
    const value = copy(), data = library(), before = structuredClone(data), raw = JSON.stringify(value, null, 2), source = memory(raw)
    assert.deepEqual(commitCharacterDraft(source.storage, data, value, () => false), { status: 'save-failed', recovered: true })
    assert.equal(source.writes.length, 2)
    assert.equal(source.writes[0], 'null')
    assert.equal(source.writes[1], raw)
    assert.deepEqual(readCharacterDraft(source.storage, data), { status: 'ok', value })
    assert.deepEqual(data, before)
  })
  it('refuses to retire or overwrite valid bytes owned by another document operation', () => {
    const data = library(), value = copy(), source = memory(JSON.stringify(value))
    const { owner } = connectCharacterDraft(source.storage, data)
    if (!owner) throw new Error('Expected session owner')
    const replacement = JSON.stringify({ ...value, draft: { ...value.draft, id: 'another-copy' } })
    source.storage.setItem(CHARACTER_DRAFT_KEY, replacement)
    assert.deepEqual(clearCharacterDraft(owner), { ok: false, reason: 'unavailable' })
    assert.deepEqual(writeCharacterDraft(owner, data, value), { ok: false, reason: 'unavailable' })
    assert.equal(source.raw, replacement)
    assert.deepEqual(source.writes, [replacement])
  })
  it('reports failed rollback rather than claiming recovery or Save succeeded', () => {
    const value = copy(), source = memory(JSON.stringify(value))
    let writes = 0
    const quota = { getItem: source.storage.getItem, setItem(key: string, raw: string) {
      if (++writes > 1) throw new Error('synthetic rollback quota')
      source.storage.setItem(key, raw)
    } }
    assert.deepEqual(commitCharacterDraft(quota, library(), value, () => false), { status: 'save-failed', recovered: false })
    assert.equal(source.raw, 'null')
    assert.deepEqual(value, copy())
  })
})
