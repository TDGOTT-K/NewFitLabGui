import fixture from '../../../reference/fixture.json'

/** Display-only GUI scene, deliberately NOT a combat Host payload or legacy API. */
export const sandboxFixture = fixture.sandbox
export type Contact = typeof sandboxFixture.contacts[number]
export type SortKey = 'distance' | 'name' | 'type' | 'speed'

export function overview(contacts: readonly Contact[], team: string | null, sort: SortKey, direction: number) {
  return contacts.filter(contact => team === null || contact.team === team).sort((a, b) => {
    const x = a[sort], y = b[sort]
    // Unknown observations sort last in either direction; never turn null into zero.
    if (x === null) return y === null ? 0 : 1
    if (y === null) return -1
    return direction * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'zh-CN'))
  })
}

export function observationText(value: string | number | null) {
  return value === null ? '—' : String(value)
}
