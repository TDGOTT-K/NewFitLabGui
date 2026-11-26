import fixture from './display-skills.json'
import companion from './skill-names.dev.json'
import groupCompanion from './skill-group-names.dev.json'
import type { HostNames } from '../catalog/metadata'
import type { Message } from '../i18n/keyed/messages'
import type { SkillProfile } from '../engine/types'
import { copyProfile, validProfile } from './model'
import { decodeCatalogPage, decodeEngineInfo, desktopHost, unwrapHost, type HostBridge, type HostEngineInfo } from '../engine/host-contract'
import { decodeSkillPoints } from '../engine/catalog-decode'
import { assertContract } from '../engine/schema'
import { decodeSkillAdjustment, type SkillAdjustment, type SkillAdjustmentRequest } from '../engine/skill-adjustment'
import { HostCatalogAdapter } from '../catalog/host'
import type { TypeDescription } from '../engine/catalog-contract'

export interface SkillEntry { typeId: number; name: string; englishName: string; group: string; names?: HostNames }
export interface SkillCatalog {
  items: SkillEntry[]; source: 'display-fixture' | 'engine'
  /** Presentation only, keyed by unchanged raw buckets; not canonical native identities. */
  groupNames?: Readonly<Record<string, HostNames>>
}
/** GUI-only normalized seam, not shared catalog Availability or a Host DTO. */
export type CharacterAvailability<T> = { status: 'available'; value: T } | { status: 'unavailable'; reason: Message }
export interface ProfileSelection { profile: SkillProfile; notice?: Message; adjustment?: SkillAdjustment }
/** Local comparison inputs; catalogs, prerequisite adjustments and SP are separate capabilities. */
export interface CharacterSkillClient {
  readonly pointSemantics?: 'minimumAtRequestedLevels'
  catalog(): Promise<CharacterAvailability<SkillCatalog>>
  select(profile: SkillProfile, typeId: number, level: number): Promise<CharacterAvailability<ProfileSelection>>
  preset(level: number): Promise<CharacterAvailability<ProfileSelection>>
  adjustSelection?(profile: SkillProfile, typeId: number, level: number): Promise<CharacterAvailability<ProfileSelection>>
  adjustPreset?(level: number): Promise<CharacterAvailability<ProfileSelection>>
  points(profile: SkillProfile, typeIds?: number[]): Promise<CharacterAvailability<number>>
  /** Official source text only; neither level modifiers nor fitted/account totals. */
  description?(typeId: number): Promise<CharacterAvailability<TypeDescription>>
}
export const SKILLS_UNAVAILABLE = { key: 'characters.skillsUnavailable', params: {} } satisfies Message
export const MOCK_SKILLS_NOTICE = { key: 'characters.mockNotice', params: {} } satisfies Message
export const LOCAL_SKILLS_NOTICE = { key: 'characters.manualNotice', params: {} } satisfies Message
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
/** Existing fit-eval-v1 raw comparison input, not prerequisite adjustment or account training. */
export class HostCharacterSkillClient implements CharacterSkillClient {
  get pointSemantics() { return this.bridge.projectSkillPoints ? 'minimumAtRequestedLevels' as const : undefined }
  get adjustSelection() { return this.bridge.adjustSkillPrerequisites ? this.selectWithPrerequisites : undefined }
  get adjustPreset() { return this.bridge.adjustSkillPrerequisites ? this.presetWithPrerequisites : undefined }
  private pending?: Promise<CharacterAvailability<SkillCatalog>>
  private identities = new Set<number>()
  private engineIdentity?: Pick<HostEngineInfo, 'engineVersion' | 'dataBuild' | 'dataSourceSha256'>
  private declarations: HostCatalogAdapter
  constructor(private bridge: HostBridge) { this.declarations = new HostCatalogAdapter(bridge) }
  async description(typeId: number): Promise<CharacterAvailability<TypeDescription>> {
    if (!Number.isSafeInteger(typeId) || typeId <= 0 || typeId > 2147483647 || !this.bridge.catalogDescription ||
      (await this.catalog()).status !== 'available' || !this.identities.has(typeId)) return unavailable()
    // Reuse the reviewed schema decoder and exact type-identity check. No DEV fallback.
    const result = await this.declarations.description(typeId)
    return result.status === 'available' ? result : unavailable()
  }
  catalog(): Promise<CharacterAvailability<SkillCatalog>> {
    if (!this.pending) {
      const pending = this.load().catch((): CharacterAvailability<SkillCatalog> => {
        this.identities.clear()
        if (this.pending === pending) this.pending = undefined
        return { status: 'unavailable', reason: { key: 'characters.catalogFailed', params: {} } }
      })
      this.pending = pending
    }
    return this.pending
  }
  private async load(): Promise<CharacterAvailability<SkillCatalog>> {
    // Actual pinned catalog.type responses identify category16 as Skill. Never infer from names/DEV buckets.
    const categoryId = 16
    const info = decodeEngineInfo(unwrapHost(await this.bridge.engineInfo()))
    const category = info.categories.find(value => value.categoryId === categoryId)
    if (!category) throw new Error('Skill category unavailable')
    const groups = new Map(category.groups.map(group => [group.groupId, group]))
    const identities = new Set<number>(), items: SkillEntry[] = [], groupNames: Record<string, HostNames> = {}
    let total: number | undefined
    while (total === undefined || items.length < total) {
      const offset = items.length
      const page = decodeCatalogPage(unwrapHost(await this.bridge.searchCatalog({
        query: '', categoryId, publishedOnly: true, offset, limit: 500,
      })))
      if (page.offset !== offset || page.types.length > 500 || total !== undefined && page.total !== total ||
        !page.types.length && offset < page.total) throw new Error('Invalid skill paging')
      total = page.total
      for (const type of page.types) {
        const group = groups.get(type.groupId)
        if (type.categoryId !== categoryId || !type.published || !group || type.typeId <= 0 ||
          type.typeId > 2147483647 || identities.has(type.typeId)) throw new Error('Invalid skill identity')
        identities.add(type.typeId)
        // Group ID is identity; whole official group names are presentation only.
        const bucket = String(type.groupId)
        groupNames[bucket] = { en: group.name, ...type.groupNames }
        items.push({ typeId: type.typeId, name: type.name, englishName: type.name, group: bucket,
          ...(type.names ? { names: type.names } : {}) })
      }
    }
    this.identities = identities
    this.engineIdentity = info
    return { status: 'available', value: { source: 'engine', items, groupNames } }
  }
  async select(profile: SkillProfile, typeId: number, level: number): Promise<CharacterAvailability<ProfileSelection>> {
    if (!validProfile(profile) || !this.level(level) || !Number.isSafeInteger(typeId) ||
      Object.keys(profile.levels).some(id => Number(id) > 2147483647)) return unavailable()
    if ((await this.catalog()).status !== 'available' || !this.identities.has(typeId)) return unavailable()
    const next = copyProfile(profile)
    // An explicit zero must override defaultLevel; never complete prerequisites or derive SP here.
    next.levels[typeId] = level
    return validProfile(next) ? { status: 'available', value: { profile: next, notice: LOCAL_SKILLS_NOTICE } } : unavailable()
  }
  async preset(level: number): Promise<CharacterAvailability<ProfileSelection>> {
    if (!this.level(level) || (await this.catalog()).status !== 'available') return unavailable()
    return { status: 'available', value: { profile: { defaultLevel: level, levels: {} }, notice: LOCAL_SKILLS_NOTICE } }
  }
  private async selectWithPrerequisites(profile: SkillProfile, typeId: number, level: number): Promise<CharacterAvailability<ProfileSelection>> {
    const selected = await this.select(profile, typeId, level)
    if (selected.status !== 'available' || level === 0) return selected
    return this.adjust(selected.value.profile, [typeId])
  }
  private async presetWithPrerequisites(level: number): Promise<CharacterAvailability<ProfileSelection>> {
    const selected = await this.preset(level)
    if (selected.status !== 'available' || level === 0) return selected
    return this.adjust(selected.value.profile, [...this.identities])
  }
  private async adjust(profile: SkillProfile, typeIds: number[]): Promise<CharacterAvailability<ProfileSelection>> {
    const info = this.engineIdentity
    if (!info || !this.bridge.adjustSkillPrerequisites || !typeIds.length || typeIds.length > 2000) return unavailable()
    const request: SkillAdjustmentRequest = {
      schemaVersion: 'skill-prerequisites-v1', dataBuild: info.dataBuild,
      dataSourceSha256: info.dataSourceSha256, profile, typeIds,
    }
    assertContract(request.schemaVersion, 'request', request)
    const adjustment = decodeSkillAdjustment(unwrapHost(await this.bridge.adjustSkillPrerequisites(request)), request, info.engineVersion)
    return validProfile(adjustment.profile)
      ? { status: 'available', value: { profile: adjustment.profile, adjustment } } : unavailable()
  }
  async points(profile?: SkillProfile, typeIds?: number[]): Promise<CharacterAvailability<number>> {
    if (!profile || !validProfile(profile) || !this.bridge.projectSkillPoints) return unavailable()
    if ((await this.catalog()).status !== 'available') return unavailable()
    // Expand only the authoritative current skill catalog, never prerequisites or unknown IDs.
    const ids = typeIds ? [...typeIds] : [...this.identities]
    if (ids.length > 2000 || new Set(ids).size !== ids.length || ids.some(id => !this.identities.has(id))) return unavailable()
    const params = { schemaVersion: 'skill-points-v1' as const, skills: ids.map(typeId => ({ typeId,
      level: profile.levels[typeId] ?? profile.defaultLevel })) }
    assertContract(params.schemaVersion, 'request', params)
    const result = decodeSkillPoints(unwrapHost(await this.bridge.projectSkillPoints(params)))
    if (result.skills.length !== params.skills.length || result.skills.some((row, index) =>
      row.typeId !== params.skills[index]!.typeId || row.level !== params.skills[index]!.level)) return unavailable()
    // Never substitute knownMinimumSubtotal for an unavailable complete total.
    return result.complete && result.minimumTotal !== null ? { status: 'available', value: result.minimumTotal } : unavailable()
  }
  private level(level: number) { return Number.isInteger(level) && level >= 0 && level <= 5 }
}
const host = desktopHost()
export const defaultCharacterSkillClient: CharacterSkillClient = host ? new HostCharacterSkillClient(host) : import.meta.env.DEV
  ? new DisplayCharacterSkillClient() : new UnavailableCharacterSkillClient()
