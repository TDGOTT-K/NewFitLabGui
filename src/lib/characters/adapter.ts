import fixture from './display-skills.json'
import type { Availability } from '../catalog/types'
import type { SkillProfile } from '../engine/types'
import { copyProfile } from './model'

export interface SkillEntry { typeId: number; name: string; englishName: string; group: string }
export interface SkillCatalog { items: SkillEntry[]; source: 'display-fixture' | 'engine' }
export interface ProfileSelection { profile: SkillProfile; notice?: string }
/** Normalized engine boundary. Catalogs, prerequisite adjustments and SP come from a supplied adapter. */
export interface CharacterSkillClient {
  catalog(): Promise<Availability<SkillCatalog>>
  select(profile: SkillProfile, typeId: number, level: number): Promise<Availability<ProfileSelection>>
  preset(level: number): Promise<Availability<ProfileSelection>>
  points(profile: SkillProfile, typeIds?: number[]): Promise<Availability<number>>
}
export const SKILLS_UNAVAILABLE = '尚未接入 NewFitlab 技能目录与前置需求服务'
export const MOCK_SKILLS_NOTICE = '开发演示目录：技能等级仅为 GUI 选择；前置需求和技能点尚不可用'
const unavailable = <T>(): Availability<T> => ({ status: 'unavailable', reason: SKILLS_UNAVAILABLE })
/** Identities/navigation only. No legacy prerequisites, ranks, SP calculations or formulas. */
export class DisplayCharacterSkillClient implements CharacterSkillClient {
  async catalog(): Promise<Availability<SkillCatalog>> { return { status: 'available', value: { items: fixture, source: 'display-fixture' } } }
  async select(profile: SkillProfile, typeId: number, level: number): Promise<Availability<ProfileSelection>> {
    if (!fixture.some(s => s.typeId === typeId) || !Number.isInteger(level) || level < 0 || level > 5) return unavailable()
    const next = copyProfile(profile)
    next.levels[typeId] = level
    return { status: 'available', value: { profile: next, notice: MOCK_SKILLS_NOTICE } }
  }
  async preset(level: number): Promise<Availability<ProfileSelection>> {
    return Number.isInteger(level) && level >= 0 && level <= 5
      ? { status: 'available', value: { profile: { defaultLevel: level, levels: {} }, notice: MOCK_SKILLS_NOTICE } } : unavailable()
  }
  async points(): Promise<Availability<number>> { return unavailable() }
}
export class UnavailableCharacterSkillClient implements CharacterSkillClient {
  async catalog(): Promise<Availability<SkillCatalog>> { return unavailable() }
  async select(): Promise<Availability<ProfileSelection>> { return unavailable() }
  async preset(): Promise<Availability<ProfileSelection>> { return unavailable() }
  async points(): Promise<Availability<number>> { return unavailable() }
}
// No Host wire schema is invented. A real CharacterSkillClient can be injected when published.
export const defaultCharacterSkillClient: CharacterSkillClient = import.meta.env.DEV
  ? new DisplayCharacterSkillClient() : new UnavailableCharacterSkillClient()
