import { describe, expect, it } from 'vitest'
import { exampleFits } from '../library/model'
import { DRAFT_KEY, metadata, readDraft, writeDraft, type DraftStorage } from './drafts'

const fixture = exampleFits[0]!
function memory(value: string | null = null): DraftStorage & { value: string | null; keys: string[] } {
  return { value, keys: [], getItem(key) { this.keys.push(key); return this.value },
    setItem(key, saved) { this.keys.push(key); this.value = saved } }
}

describe('independent GUI fixture drafts', () => {
  it('round trips only metadata under a new GUI key, leaving the fixture unchanged', () => {
    const storage = memory()
    const fit = { ...fixture, name: 'GUI draft', notes: 'Local notes', tags: ['GUI'] }
    expect(writeDraft(storage, fit)).toBe(true)
    expect(readDraft(storage, fixture)).toEqual(metadata(fit))
    expect(storage.keys).toEqual([DRAFT_KEY, DRAFT_KEY])
    expect(Object.keys(JSON.parse(storage.value!)).sort()).toEqual(['fitId', 'name', 'notes', 'tags'])
    expect(fixture.name).toBe('裂谷级 · 参考装配')
    expect(fixture.tags).toEqual(['参考'])
  })

  it('rejects malformed, mismatched and out-of-bounds drafts', () => {
    for (const value of ['{broken', 'null', '[]', JSON.stringify({ ...metadata(fixture), fitId: 'other' }),
      ...[{ name: '' }, { name: 'a'.repeat(121) }, { notes: 4 }, { notes: 'a'.repeat(4001) },
        { tags: [null] }, { tags: [''] }, { tags: ['a'.repeat(41)] }, { tags: ['参考', '参考'] },
        { tags: Array.from({ length: 31 }, (_, i) => String(i)) }].map(change => JSON.stringify({
          fitId: fixture.id, ...metadata(fixture), ...change,
        }))]) {
      expect(readDraft(memory(value), fixture)).toEqual(metadata(fixture))
    }
  })

  it('handles blocked reads/writes without claiming that a draft was saved', () => {
    const storage: DraftStorage = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('quota') } }
    expect(readDraft(storage, fixture)).toEqual(metadata(fixture))
    expect(writeDraft(storage, fixture)).toBe(false)
    expect(writeDraft(memory(), { ...fixture, name: '' })).toBe(false)
  })

  it('ignores stored engine/identity fields and returns independent tag arrays', () => {
    const storage = memory(JSON.stringify({ ...fixture, shipId: 999, stats: { dps: 999 } }))
    // Persisted envelopes require a matching explicit fixture identity.
    expect(readDraft(storage, fixture)).toEqual(metadata(fixture))
    storage.value = JSON.stringify({ ...fixture, fitId: fixture.id, shipId: 999, stats: { dps: 999 } })
    const draft = readDraft(storage, fixture)
    draft.tags.push('local')
    expect(Object.keys(draft).sort()).toEqual(['name', 'notes', 'tags'])
    expect(fixture.tags).toEqual(['参考'])
  })
})
