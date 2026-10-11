import { describe, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import { observationText, overview, sandboxFixture } from './model'

describe('paused GUI fixture', () => {
  it('uses only fixed reference fitting identities, with unavailable measurements', () => {
    expect(sandboxFixture.mode).toBe('fixture')
    for (const contact of sandboxFixture.contacts) {
      expect(fixture.fits.some(fit => fit.id === contact.fitId)).toBe(true)
      for (const key of ['distance', 'speed', 'shield', 'armor', 'hull', 'capacitor'] as const) expect(contact[key]).toBeNull()
    }
    expect(observationText(null)).toBe('—')
    expect(observationText(0)).toBe('0')
  })
  it('filters and sorts copies without changing the scene', () => {
    const before = JSON.stringify(sandboxFixture)
    expect(overview(sandboxFixture.contacts, 'red', 'distance', 1).map(c => c.team)).toEqual(['red'])
    expect(overview(sandboxFixture.contacts, null, 'name', -1)).toEqual([...overview(sandboxFixture.contacts, null, 'name', 1)].reverse())
    expect(overview(sandboxFixture.contacts, null, 'speed', -1)).toHaveLength(2)
    expect(JSON.stringify(sandboxFixture)).toBe(before)
  })
  it('contains no executable old contract, combat events or recorded decisions', () => {
    expect(sandboxFixture.script).not.toMatch(/nengine-script|function tick|intents/)
    expect(sandboxFixture.events).toHaveLength(1)
  })
})
