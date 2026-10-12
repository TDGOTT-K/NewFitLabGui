import type { Message } from '../i18n/keyed/messages'

// Presentation identities only. Never translate arbitrary fixture strings or mutate
// the canonical scene. Unknown identities retain their opaque source value.
export const teamLabels: Record<string, Message> = {
  blue: { key: 'sandbox.blue', params: {} } satisfies Message,
  red: { key: 'sandbox.red', params: {} } satisfies Message,
}
export function editorTeamLabel(id: string): Message | undefined {
  if (id === 'blue') return { key: 'sandbox.blueEditor', params: { id } } satisfies Message
  if (id === 'red') return { key: 'sandbox.redEditor', params: { id } } satisfies Message
}
export const rackLabels: Record<string, Message> = {
  high: { key: 'sandbox.high', params: {} } satisfies Message,
  mid: { key: 'sandbox.mid', params: {} } satisfies Message,
  low: { key: 'sandbox.low', params: {} } satisfies Message,
}
export function slotLabel(id: string, index: number): Message | undefined {
  if (id === 'high') return { key: 'sandbox.highSlot', params: { index } } satisfies Message
  if (id === 'mid') return { key: 'sandbox.midSlot', params: { index } } satisfies Message
  if (id === 'low') return { key: 'sandbox.lowSlot', params: { index } } satisfies Message
}
export const sceneCopy: Record<string, { provenance: Message; events: Record<string, Message> }> = {
  'visual-rifter': {
    provenance: { key: 'sandbox.provenance', params: {} } satisfies Message,
    // This fixed scene has exactly one presentation event, identified by its
    // time and index. It is not an engine event and the source text is untouched.
    events: { '00:12.0/0': { key: 'sandbox.pausedEvent', params: {} } satisfies Message },
  },
}
// Public symbol, source filename/language and key chord are opaque technical data.
export const editorIdentity = { emblem: 'F /', language: 'JS', file: 'strategy.js', shortcut: 'Ctrl ↵', speed: '1×', unavailableSpeed: '— m/s' } as const
