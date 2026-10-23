import { describe, expect, it } from 'vitest'
import { DisplayCharacterSkillClient, UnavailableCharacterSkillClient, MOCK_SKILLS_NOTICE, SKILLS_UNAVAILABLE } from './adapter'
import { ALL_FIVE, NO_SKILLS } from '../engine/types'
import { languages, type Language } from '../i18n/languages'
import { renderMessage } from '../i18n/keyed/messages'
import canonical from './display-skills.json'
import companion from './skill-names.dev.json'
import { matchesOfficialName, officialName } from '../catalog/localization'

describe('character skill engine boundary', () => {
  it('retains official source names on the exact skill identity', async () => {
    const result = await new DisplayCharacterSkillClient().catalog()
    expect(result.status).toBe('available')
    if (result.status !== 'available') return
    expect(result.value.items.find(item => item.typeId === 2403)).toHaveProperty('names', {
      en: 'Advanced Planetology', zh: '高级行星学', ja: '高度惑星学',
      de: 'Advanced Planetology', ru: 'Спецкурс планетологии', fr: 'Planétologie avancée',
    })
  })
  it('exposes only public identities/navigation, not ranks or requirements', async () => {
    const result = await new DisplayCharacterSkillClient().catalog()
    expect(result.status).toBe('available')
    if (result.status !== 'available') return
    expect(result.value.source).toBe('display-fixture')
    expect(result.value.items).toHaveLength(505)
    for (const item of result.value.items) expect(Object.keys(item).sort()).toEqual(['englishName','group','name','names','typeId'])
    expect(result.value.items.map(({ names: _names, ...item }) => item)).toEqual(canonical)
    for (const item of result.value.items) {
      expect(item.names).toEqual(companion.namesByTypeId[String(item.typeId) as keyof typeof companion.namesByTypeId])
      expect(officialName(item.names, 'zh-CN', item.englishName)).toBe(item.name)
      for (const alias of Object.values(item.names ?? {})) expect(matchesOfficialName(item.names, item.englishName, alias)).toBe(true)
      expect(matchesOfficialName(item.names, item.englishName, officialName(item.names, 'zh-TW')!)).toBe(true)
    }
  })
  it('labels mock level requests and never computes prerequisites or skill points', async () => {
    const client = new DisplayCharacterSkillClient()
    const result = await client.select(ALL_FIVE,3300,0)
    expect(result).toEqual({ status:'available', value: { profile: { defaultLevel:5,levels:{3300:0} }, notice:MOCK_SKILLS_NOTICE } })
    expect(ALL_FIVE.levels).toEqual({})
    expect((await client.points()).status).toBe('unavailable')
    expect((await client.select(NO_SKILLS, -1, 5)).status).toBe('unavailable')
    expect((await client.preset(6)).status).toBe('unavailable')
  })
  it('production never substitutes development skill data', async () => {
    const client = new UnavailableCharacterSkillClient()
    expect((await client.catalog()).status).toBe('unavailable')
    expect((await client.select()).status).toBe('unavailable')
    expect((await client.preset()).status).toBe('unavailable')
    expect((await client.points()).status).toBe('unavailable')
  })
  it('retains whole typed diagnostics and canonical profiles independently of every locale', async () => {
    const client = new DisplayCharacterSkillClient(), production = new UnavailableCharacterSkillClient()
    const profile = { defaultLevel: 5, levels: { 3300: 0 } }, before = structuredClone(profile)
    const result = await client.select(profile, 3300, 3)
    const preset = await client.preset(4), unavailable = await production.catalog()
    expect(unavailable).toEqual({ status: 'unavailable', reason: SKILLS_UNAVAILABLE })
    for (const value of Object.keys(languages) as Language[]) {
      expect(renderMessage(value, MOCK_SKILLS_NOTICE)).toBeTruthy()
      expect(renderMessage(value, SKILLS_UNAVAILABLE)).toBeTruthy()
      expect(profile).toEqual(before)
      expect(result).toEqual({ status: 'available', value: { profile: { defaultLevel: 5, levels: { 3300: 3 } }, notice: MOCK_SKILLS_NOTICE } })
      expect(preset).toEqual({ status: 'available', value: { profile: { defaultLevel: 4, levels: {} }, notice: MOCK_SKILLS_NOTICE } })
    }
  })
})
