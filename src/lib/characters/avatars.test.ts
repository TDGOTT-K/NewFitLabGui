import { describe, it } from 'vitest'
import { strict as assert } from 'node:assert'
import { crc32, deflateSync } from 'node:zlib'
import { AVATAR_KEY, BUILTIN_AVATARS, avatarFor, moveDraftAvatarPreference, readAvatarPreferences, sameAvatarOwner, writeAvatarPreference,
  type AvatarId, type AvatarOwner, type AvatarPreferences } from './avatars'

const saved: AvatarOwner = { kind: 'saved', id: 'fixture-0' }
const draft: AvatarOwner = { kind: 'draft', name: 'Draft Pilot' }
function memory(raw: string | null = null) {
  const reads: string[] = [], writes: [string, string][] = []
  return { reads, writes, get raw() { return raw }, replace(value: string) { raw = value }, storage: {
    getItem(key: string) { reads.push(key); return raw },
    setItem(key: string, value: string) { writes.push([key, value]); raw = value },
  } }
}
function preferences(owner = saved, avatar: AvatarId = 'shield'): AvatarPreferences {
  return { version: 1, entries: [{ owner: { ...owner }, avatar }] }
}

function transparentPng(width = 256, corrupt = false) {
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data])
    const envelope = Buffer.alloc(body.length + 8)
    envelope.writeUInt32BE(data.length)
    body.copy(envelope, 4)
    envelope.writeUInt32BE(crc32(body), envelope.length - 4)
    return envelope
  }
  const header = Buffer.from('00000100000001000806000000', 'hex')
  header.writeUInt32BE(width)
  const pixels = chunk('IDAT', deflateSync(Buffer.alloc(256 * (1 + width * 4))))
  if (corrupt) pixels[10] = pixels[10]! ^ 1
  return 'data:image/png;base64,' + Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), pixels, chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

describe('independent GUI-only built-in avatar preferences', () => {
  it('has exactly six level glyphs and ten public role glyphs, not images', () => {
    assert.deepEqual(BUILTIN_AVATARS.map(a => a.id), ['level-0', 'level-1', 'level-2', 'level-3', 'level-4', 'level-5',
      'combat', 'shield', 'repair', 'explore', 'mining', 'industry', 'trade', 'haul', 'command', 'science'])
    assert.equal(new Set(BUILTIN_AVATARS.map(a => a.id)).size, 16)
    assert.equal(BUILTIN_AVATARS.filter(a => a.path).length, 10)
  })
  it('reads only the new GUI key; missing is empty, but reading makes no writes', () => {
    const source = memory()
    assert.deepEqual(readAvatarPreferences(source.storage), { status: 'empty', data: { version: 1, entries: [] } })
    assert.deepEqual(source.reads, [AVATAR_KEY]); assert.deepEqual(source.writes, [])
  })
  it('round-trips every built-in choice with one acknowledged owner-only write', () => {
    for (const avatar of BUILTIN_AVATARS) {
      const source = memory()
      assert.deepEqual(writeAvatarPreference(source.storage, saved, avatar.id), { ok: true, data: preferences(saved, avatar.id) })
      assert.deepEqual(readAvatarPreferences(source.storage), { status: 'ok', data: preferences(saved, avatar.id) })
      assert.deepEqual(source.writes, [[AVATAR_KEY, JSON.stringify(preferences(saved, avatar.id))]])
      assert(source.reads.every(key => key === AVATAR_KEY))
    }
  })
  it('keeps saved IDs, identically named drafts and delimiter-like identities independent', () => {
    const source = memory()
    const owners: AvatarOwner[] = [saved, draft, { kind: 'saved', id: 'draft:Draft Pilot' },
      { kind: 'draft', name: 'fixture-0' }, { kind: 'saved', id: '__proto__' }]
    const choices = ['shield', 'explore', 'combat', 'science', 'level-3'] as const
    owners.forEach((owner, index) => assert.equal(writeAvatarPreference(source.storage, owner, choices[index]!).ok, true))
    const loaded = readAvatarPreferences(source.storage)
    assert('data' in loaded)
    owners.forEach((owner, index) => assert.equal(avatarFor(loaded.data, owner), choices[index]))
    assert.equal(sameAvatarOwner(saved, draft), false)
    assert.equal(avatarFor(loaded.data, { kind: 'saved', id: 'newly-saved-draft-id' }), undefined)
    assert.deepEqual(saved, { kind: 'saved', id: 'fixture-0' })
    assert.deepEqual(draft, { kind: 'draft', name: 'Draft Pilot' })
  })
  it('re-reads and merges the current preferences rather than overwriting a different owner', () => {
    const source = memory(JSON.stringify(preferences()))
    const old = readAvatarPreferences(source.storage)
    source.replace(JSON.stringify(preferences(draft, 'explore')))
    const result = writeAvatarPreference(source.storage, saved, 'combat')
    assert.deepEqual(result, { ok: true, data: { version: 1, entries: [
      { owner: draft, avatar: 'explore' }, { owner: saved, avatar: 'combat' },
    ] } })
    assert.deepEqual(old, { status: 'ok', data: preferences() })
    if (result.ok) result.data.entries[0]!.avatar = 'trade'
    const reread = readAvatarPreferences(source.storage)
    assert('data' in reread); assert.equal(avatarFor(reread.data, draft), 'explore')
  })
  it('never consults or mutates character profiles or fitting snapshots', () => {
    const characterBytes = JSON.stringify({ synthetic: true, profile: { defaultLevel: 0, levels: { 3300: 3 } } })
    const fitBytes = JSON.stringify({ synthetic: true, skillSnapshot: { defaultLevel: 5, levels: { 3300: 0 } } })
    const values = new Map([['synthetic-character-control', characterBytes], ['synthetic-fit-control', fitBytes]])
    const reads: string[] = [], writes: string[] = []
    const storage = { getItem(key: string) { reads.push(key); return values.get(key) ?? null },
      setItem(key: string, value: string) { writes.push(key); values.set(key, value) } }
    assert.equal(writeAvatarPreference(storage, saved, 'shield').ok, true)
    assert.equal(writeAvatarPreference(storage, draft, 'explore').ok, true)
    assert.deepEqual(reads, [AVATAR_KEY, AVATAR_KEY]); assert.deepEqual(writes, [AVATAR_KEY, AVATAR_KEY])
    assert.equal(values.get('synthetic-character-control'), characterBytes)
    assert.equal(values.get('synthetic-fit-control'), fitBytes)
  })
  for (const raw of ['', '{', 'null', '[]', '{}', '0', ' '.repeat(256_001),
    JSON.stringify({ version: 2, entries: [] }), JSON.stringify({ version: 1, entries: [], extra: 'unexpected' }),
    JSON.stringify({ version: 1, entries: [{ owner: saved, avatar: 'unknown' }] }),
    JSON.stringify({ version: 1, entries: [{ owner: saved, avatar: 'data:image/png;base64,synthetic' }] }),
    JSON.stringify({ version: 1, entries: [{ owner: saved, avatar: { kind: 'custom', png: 'data:image/png;base64,AAAA' } }] }),
    JSON.stringify({ version: 1, entries: [{ owner: saved, avatar: { kind: 'custom', png: 'https://example.invalid/picture.png' } }] }),
    JSON.stringify({ version: 1, entries: [{ owner: { kind: 'saved', id: '' }, avatar: 'shield' }] }),
    JSON.stringify({ version: 1, entries: [{ owner: { kind: 'draft', name: 'x'.repeat(81) }, avatar: 'shield' }] }),
    JSON.stringify({ version: 1, entries: [{ owner: { ...draft, id: 'unexpected' }, avatar: 'shield' }] }),
    JSON.stringify({ version: 1, entries: [{ owner: saved, avatar: 'shield', extra: 'unexpected' }] }),
    JSON.stringify({ version: 1, entries: [{ owner: saved, avatar: 'shield' }, { owner: saved, avatar: 'trade' }] }),
    JSON.stringify({ version: 1, entries: Array.from({ length: 1001 }, (_, i) => ({ owner: { kind: 'saved', id: String(i) }, avatar: 'shield' })) }),
  ]) {
    it(`preserves malformed bytes and refuses replacement (${raw.length} bytes: ${raw.slice(0, 35)})`, () => {
      const source = memory(raw)
      assert.deepEqual(readAvatarPreferences(source.storage), { status: 'corrupt' })
      assert.deepEqual(writeAvatarPreference(source.storage, saved, 'shield'), { ok: false, reason: 'corrupt' })
      assert.equal(source.raw, raw); assert.deepEqual(source.writes, [])
    })
  }
  it('fails closed for a denied read, including a newly denied read after loading', () => {
    let deny = false, writes = 0
    const storage = { getItem() { if (deny) throw new Error('Synthetic read denial'); return JSON.stringify(preferences()) },
      setItem() { writes++ } }
    assert.deepEqual(readAvatarPreferences(storage), { status: 'ok', data: preferences() })
    deny = true
    assert.deepEqual(readAvatarPreferences(storage), { status: 'unavailable' })
    assert.deepEqual(writeAvatarPreference(storage, saved, 'trade'), { ok: false, reason: 'unavailable' })
    assert.equal(writes, 0)
  })
  it('retains prior bytes and does not acknowledge quota-denied writes', () => {
    const raw = JSON.stringify(preferences()), attempted: string[] = []
    const storage = { getItem: () => raw, setItem(_key: string, value: string) { attempted.push(value); throw new Error('Synthetic quota denial') } }
    assert.deepEqual(writeAvatarPreference(storage, saved, 'explore'), { ok: false, reason: 'write-failed' })
    assert.equal(attempted.length, 1)
    assert.deepEqual(readAvatarPreferences(storage), { status: 'ok', data: preferences() })
  })
  it('round-trips a generated 256px custom PNG without replacing an unrelated built-in choice', () => {
    const source = memory(JSON.stringify(preferences()))
    const avatar = { kind: 'custom', png: transparentPng() } as const
    assert.equal(writeAvatarPreference(source.storage, draft, avatar).ok, true)
    const loaded = readAvatarPreferences(source.storage)
    assert('data' in loaded)
    assert.deepEqual(avatarFor(loaded.data, draft), avatar)
    assert.equal(avatarFor(loaded.data, saved), 'shield')
  })
  it('refuses to replace existing bytes that contain a noncanonical or corrupted custom PNG', () => {
    for (const png of [transparentPng(512), transparentPng(256, true)]) {
      const raw: string = JSON.stringify({ version: 1, entries: [{ owner: saved, avatar: { kind: 'custom', png } }] })
      const source = memory(raw)
      assert.deepEqual(readAvatarPreferences(source.storage), { status: 'corrupt' })
      assert.deepEqual(writeAvatarPreference(source.storage, saved, 'shield'), { ok: false, reason: 'corrupt' })
      assert.equal(source.raw, raw); assert.deepEqual(source.writes, [])
    }
  })
  it('clears only the chosen owner after rereading, for both custom and built-in overrides', () => {
    const source = memory(JSON.stringify(preferences()))
    const avatar = { kind: 'custom', png: transparentPng() } as const
    assert.equal(writeAvatarPreference(source.storage, draft, avatar).ok, true)
    const before = source.raw
    assert.deepEqual(writeAvatarPreference(source.storage, draft, null), { ok: true, data: preferences() })
    assert.equal(source.raw, JSON.stringify(preferences()))
    source.replace(before!)
    assert.deepEqual(writeAvatarPreference(source.storage, saved, null),
      { ok: true, data: { version: 1, entries: [{ owner: draft, avatar }] } })
    assert(source.writes.every(([key]) => key === AVATAR_KEY))
  })
  it('makes an absent override a no-op on both missing and populated storage', () => {
    for (const raw of [null, JSON.stringify(preferences())]) {
      const source = memory(raw)
      const expected = raw === null ? { version: 1, entries: [] } : preferences()
      assert.deepEqual(writeAvatarPreference(source.storage, draft, null), { ok: true, data: expected })
      assert.equal(source.raw, raw)
      assert.deepEqual(source.reads, [AVATAR_KEY])
      assert.deepEqual(source.writes, [])
    }
  })
  it('fails closed if the reset cannot read or write preferences', () => {
    const raw = JSON.stringify(preferences())
    let writes = 0
    const storage = { getItem: () => raw, setItem() { writes++; throw new Error('Synthetic quota denial') } }
    assert.deepEqual(writeAvatarPreference(storage, saved, null), { ok: false, reason: 'write-failed' })
    assert.equal(writes, 1)
    assert.deepEqual(readAvatarPreferences(storage), { status: 'ok', data: preferences() })
    assert.deepEqual(writeAvatarPreference({ ...storage, getItem() { throw new Error('Synthetic read denial') } }, saved, null),
      { ok: false, reason: 'unavailable' })
    const corrupt = memory('{')
    assert.deepEqual(writeAvatarPreference(corrupt.storage, saved, null), { ok: false, reason: 'corrupt' })
    assert.deepEqual(corrupt.writes, [])
    assert.equal(writes, 1)
  })
  it('does not overwrite corruption introduced after an initially successful read', () => {
    const source = memory(JSON.stringify(preferences()))
    readAvatarPreferences(source.storage); source.replace('{')
    assert.deepEqual(writeAvatarPreference(source.storage, saved, 'trade'), { ok: false, reason: 'corrupt' })
    assert.equal(source.raw, '{'); assert.deepEqual(source.writes, [])
  })
  it('rejects invalid input before any storage access and bounds new owners without deleting old ones', () => {
    const source = memory()
    assert.deepEqual(writeAvatarPreference(source.storage, { kind: 'saved', id: '' }, 'shield'), { ok: false, reason: 'invalid' })
    assert.deepEqual(writeAvatarPreference(source.storage, saved, 'unknown' as AvatarId), { ok: false, reason: 'invalid' })
    assert.deepEqual(source.reads, []); assert.deepEqual(source.writes, [])
    const full = { version: 1, entries: Array.from({ length: 1000 }, (_, i) => ({ owner: { kind: 'saved', id: String(i) }, avatar: 'shield' })) }
    const raw = JSON.stringify(full), bounded = memory(raw)
    assert.deepEqual(writeAvatarPreference(bounded.storage, saved, 'explore'), { ok: false, reason: 'invalid' })
    assert.equal(bounded.raw, raw); assert.deepEqual(bounded.writes, [])
    assert.equal(writeAvatarPreference(bounded.storage, { kind: 'saved', id: '0' }, 'explore').ok, true)
  })
})

describe('moving a draft avatar after Save', () => {
  const destination = { kind: 'saved', id: 'fixture-created' } as const
  const otherDraft = { owner: { kind: 'draft', name: 'Other Pilot' }, avatar: 'mining' } as const
  for (const avatar of ['explore', { kind: 'custom', png: transparentPng() }] as const) {
    it(`moves a ${typeof avatar === 'string' ? 'built-in' : 'custom'} choice without touching other owners`, () => {
      const original = preferences().entries[0]!
      const source = memory(JSON.stringify({ version: 1, entries: [original, { owner: draft, avatar }, otherDraft] }))
      const data = { version: 1, entries: [original, { owner: destination, avatar }, otherDraft] }
      assert.deepEqual(moveDraftAvatarPreference(source.storage, draft.name, destination.id), { ok: true, data })
      assert.deepEqual(source.reads, [AVATAR_KEY])
      assert.deepEqual(source.writes, [[AVATAR_KEY, JSON.stringify(data)]])
      assert.deepEqual(readAvatarPreferences(source.storage), { status: 'ok', data })
    })
  }
  it('does not write for a missing draft or overwrite an existing destination owner', () => {
    const source = memory(JSON.stringify(preferences()))
    assert.deepEqual(moveDraftAvatarPreference(source.storage, draft.name, destination.id), { ok: true, data: preferences() })
    const raw = JSON.stringify({ version: 1, entries: [...preferences().entries, { owner: draft, avatar: 'trade' }] })
    source.replace(raw)
    assert.deepEqual(moveDraftAvatarPreference(source.storage, draft.name, saved.id), { ok: false, reason: 'invalid' })
    assert.equal(source.raw, raw)
    assert.deepEqual(source.writes, [])
  })
  it('never changes the draft or another owner on denial or malformed bytes', () => {
    const raw = JSON.stringify({ version: 1, entries: [...preferences().entries, { owner: draft, avatar: 'trade' }] })
    const source = memory(raw)
    const deny = () => { throw new Error('Synthetic storage denial') }
    for (const [storage, reason] of [
      [{ ...source.storage, getItem: deny }, 'unavailable'],
      [{ ...source.storage, setItem: deny }, 'write-failed'],
    ] as const) {
      assert.deepEqual(moveDraftAvatarPreference(storage, draft.name, destination.id), { ok: false, reason })
      assert.equal(source.raw, raw)
    }
    source.replace('{')
    assert.deepEqual(moveDraftAvatarPreference(source.storage, draft.name, destination.id), { ok: false, reason: 'corrupt' })
    assert.equal(source.raw, '{')
    assert.deepEqual(source.writes, [])
  })
})
