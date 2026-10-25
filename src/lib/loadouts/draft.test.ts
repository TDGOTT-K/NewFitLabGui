import { describe, expect, it } from 'vitest'
import { LoadoutDraft } from './draft.svelte'

describe('session-only loadout editor drafts', () => {
  it('retains unsaved edits, baseline and pending state independently of a route or another editor', () => {
    const fitting = new LoadoutDraft(), characters = new LoadoutDraft()
    fitting.plan = { id: 'synthetic', name: 'Unsaved plan', items: [] }
    fitting.busy = true
    fitting.baseRevision = 1
    const remounted = fitting
    expect(remounted.dirty).toBe(true); expect(remounted.busy).toBe(true)
    expect(remounted.baseRevision).toBe(1); expect(characters.baseRevision).toBeNull()
    expect(characters.plan).toBeNull(); expect(characters.dirty).toBe(false)
    remounted.baseline = JSON.stringify(remounted.plan)
    expect(remounted.dirty).toBe(false)
    remounted.plan!.name = 'Another unsaved edit'
    expect(fitting.dirty).toBe(true)
    remounted.plan = null; remounted.baseline = ''; remounted.busy = false
    expect(fitting.dirty).toBe(false); expect(fitting.busy).toBe(false)
  })
})
