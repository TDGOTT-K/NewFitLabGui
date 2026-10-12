import { expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import { editorTeamLabel, rackLabels, sceneCopy, slotLabel, teamLabels } from './presentation'
import { catalogs, renderMessage, type Message } from '../i18n/keyed/messages'
import type { Language } from '../i18n/languages'

it('maps stable presentation identities without translating or modifying canonical fixture values', () => {
  const before = JSON.stringify(fixture)
  const messages: Message[] = []
  for (const team of fixture.sandbox.teams) messages.push(teamLabels[team.id]!, editorTeamLabel(team.id)!)
  for (const rack of fixture.sandbox.racks) messages.push(rackLabels[rack.id]!, slotLabel(rack.id, 1)!)
  const scene = sceneCopy[fixture.sandbox.sceneId]!
  expect(renderMessage('zh-CN', scene.provenance)).toBe(fixture.sandbox.provenance)
  for (const [index, event] of fixture.sandbox.events.entries()) expect(renderMessage('zh-CN', scene.events[`${event.time}/${index}`]!)).toBe(event.text)
  for (const locale of Object.keys(catalogs) as Language[]) for (const message of messages) expect(renderMessage(locale, message)).not.toBe('')
  expect(teamLabels['unknown']).toBeUndefined()
  expect(editorTeamLabel('unknown')).toBeUndefined()
  expect(rackLabels['unknown']).toBeUndefined()
  expect(slotLabel('unknown', 1)).toBeUndefined()
  expect(sceneCopy['unknown']).toBeUndefined()
  expect(JSON.stringify(fixture)).toBe(before)
})
