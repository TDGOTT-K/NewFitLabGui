import fixture from './display-skills.json'
import companion from './skill-names.dev.json'
import groupCompanion from './skill-group-names.dev.json'
import type { HostNames } from '../catalog/metadata'
import type { Message } from '../i18n/keyed/messages'
import type { SkillProfile } from '../engine/types'
import { copyProfile } from './model'

export interface SkillEntry { typeId: number; name: string; englishName: string; group: string; names?: HostNames }
export interface SkillCatalog {
  items: SkillEntry[]; source: 'display-fixture' | 'engine'
  /** Presentation only, keyed by unchanged raw buckets; not canonical native identities. */
  groupNames?: Readonly<Record<string, HostNames>>
}
/** GUI-only normalized seam, not shared catalog Availability or a Host DTO. */
export type CharacterAvailability<T> = { status: 'available'; value: T } | { status: 'unavailable'; reason: Message }
export interface ProfileSelection { profile: SkillProfile; notice?: Message }
/** Normalized engine boundary. Catalogs, prerequisite adjustments and SP come from a supplied adapter. */
export interface CharacterSkillClient {
  catalog(): Promise<CharacterAvailability<SkillCatalog>>
  select(profile: SkillProfile, typeId: number, level: number): Promise<CharacterAvailability<ProfileSelection>>
  preset(level: number): Promise<CharacterAvailability<ProfileSelection>>
  points(profile: SkillProfile, typeIds?: number[]): Promise<CharacterAvailability<number>>
}
export const SKILLS_UNAVAILABLE = { key: 'characters.skillsUnavailable', params: {} } satisfies Message
export const MOCK_SKILLS_NOTICE = { key: 'characters.mockNotice', params: {} } satisfies Message
const unavailable = <T>(): CharacterAvailability<T> => ({ status: 'unavailable', reason: SKILLS_UNAVAILABLE })
// Vite eliminates this data edge in production, along with the unused display client.
const displayNames: Readonly<Record<string, HostNames>> = import.meta.env.DEV ? companion.namesByTypeId : {}
const displayGroupNames: Readonly<Record<string, HostNames>> = import.meta.env.DEV ? groupCompanion.namesByBucket : {}
/** Identities/navigation only. No legacy prerequisites, ranks, SP calculations or formulas. */
export class DisplayCharacterSkillClient implements CharacterSkillClient {
  async catalog(): Promise<CharacterAvailability<SkillCatalog>> {
    return { status: 'available', value: {
      items: fixture.map(skill => ({ ...skill, names: displayNames[skill.typeId] })), source: 'display-fixture',
      groupNames: displayGroupNames,
    } }
  }
  async select(profile: SkillProfile, typeId: number, level: number): Promise<CharacterAvailability<ProfileSelection>> {
    if (!fixture.some(s => s.typeId === typeId) || !Number.isInteger(level) || level < 0 || level > 5) return unavailable()
    const next = copyProfile(profile)
    next.levels[typeId] = level
    return { status: 'available', value: { profile: next, notice: MOCK_SKILLS_NOTICE } }
  }
  async preset(level: number): Promise<CharacterAvailability<ProfileSelection>> {
    return Number.isInteger(level) && level >= 0 && level <= 5
      ? { status: 'available', value: { profile: { defaultLevel: level, levels: {} }, notice: MOCK_SKILLS_NOTICE } } : unavailable()
  }
  async points(): Promise<CharacterAvailability<number>> { return unavailable() }
}
export class UnavailableCharacterSkillClient implements CharacterSkillClient {
  async catalog(): Promise<CharacterAvailability<SkillCatalog>> { return unavailable() }
  async select(): Promise<CharacterAvailability<ProfileSelection>> { return unavailable() }
  async preset(): Promise<CharacterAvailability<ProfileSelection>> { return unavailable() }
  async points(): Promise<CharacterAvailability<number>> { return unavailable() }
}
// No Host wire schema is invented. A real CharacterSkillClient can be injected when published.
export const defaultCharacterSkillClient: CharacterSkillClient = import.meta.env.DEV
  ? new DisplayCharacterSkillClient() : new UnavailableCharacterSkillClient()
