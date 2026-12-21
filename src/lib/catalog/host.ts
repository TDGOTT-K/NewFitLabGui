import { decodeCatalogPage, decodeEngineInfo, decodeTypeInfo, HostClientError, unwrapHost,
  type CatalogSearchRequest, type HostBridge, type HostCatalogPage, type HostEngineInfo, type HostTypeSummary } from '../engine/host-contract'
import type { ModuleState, Rack } from '../engine/types'
import type { Availability, CatalogClient, CatalogItem, CatalogQuery, CatalogResults, FittingLayout, LoadoutSlot } from './types'
import { matchesOfficialName } from './localization'
import { decodeTypeDescription, decodeTypeTraits, decodeTypeEffects } from '../engine/catalog-decode'
import { assertContract } from '../engine/schema'

const missing = <T>(reason: string): Availability<T> => ({ status: 'unavailable', reason })
const available = <T>(value: T): Availability<T> => ({ status: 'available', value })
const undeclared = 'fit-eval-v1 目录未声明此编辑能力，当前数据不可用'

/** Published Host catalog: preserve canonical path keys, retain official maps as display data. */
export class HostCatalogAdapter implements CatalogClient {
  readonly source = 'engine' as const
  private metadata?: Promise<HostEngineInfo>
  private types = new Map<number, Promise<ReturnType<typeof decodeTypeInfo>>>()
  constructor(private bridge: HostBridge) {}
  info() {
    if (!this.metadata) {
      this.metadata = this.bridge.engineInfo().then(unwrapHost).then(decodeEngineInfo)
      this.metadata.catch(() => { this.metadata = undefined })
    }
    return this.metadata
  }
  private item(type: HostTypeSummary, info: HostEngineInfo, groupName?: string): CatalogItem {
    const category = info.categories.find(category => category.categoryId === type.categoryId)
    const group = groupName ?? category?.groups.find(group => group.groupId === type.groupId)?.name
    if (group === undefined) throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab catalog group is missing from engine.info.')
    return { typeId: type.typeId, name: type.name, englishName: type.name, groupId: type.groupId,
      path: [`Category ${type.categoryId}`, group],
      ...(type.names ? { names: type.names, pathNames: [type.categoryNames!, type.groupNames!] } : {}) }
  }
  private async page(query: (offset: number) => Promise<unknown>, offset: number, signal?: AbortSignal): Promise<HostCatalogPage> {
    signal?.throwIfAborted()
    // stdio cannot cancel an in-flight RPC. Abort only prevents subsequent requests/results.
    const page = decodeCatalogPage(await query(offset))
    signal?.throwIfAborted()
    if (page.offset !== offset || !page.types.length && page.offset < page.total) {
      throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned inconsistent catalog paging.')
    }
    if (new Set(page.types.map(type => type.typeId)).size !== page.types.length) {
      throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned duplicate catalog entries.')
    }
    return page
  }
  private async pages(query: (offset: number) => Promise<unknown>, signal?: AbortSignal): Promise<HostTypeSummary[]> {
    const types: HostTypeSummary[] = []
    let total: number | undefined
    while (total === undefined || types.length < total) {
      const page = await this.page(query, types.length, signal)
      if (total !== undefined && page.total !== total) {
        throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned inconsistent catalog paging.')
      }
      total = page.total
      types.push(...page.types)
    }
    if (new Set(types.map(type => type.typeId)).size !== types.length) {
      throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned duplicate catalog entries.')
    }
    return types
  }
  async search(request: CatalogQuery): Promise<CatalogResults> {
    request.signal?.throwIfAborted()
    const info = await this.info(), filter = request.filter
    request.signal?.throwIfAborted()
    const query = request.query.trim()
    const rackFilter = filter && 'rack' in filter && !('moduleTypeId' in filter) ? filter.rack : null
    const parameters: CatalogSearchRequest = { query, prefix: request.mode === 'prefix', limit: rackFilter ? 50 : 500 }
    if (filter && 'path' in filter && filter.path.length) {
      const category = info.categories.find(category => `Category ${category.categoryId}` === filter.path[0])
      const group = category?.groups.find(group => group.name === filter.path[1])
      if (!category || filter.path.length > 2 || filter.path.length === 2 && !group) return { items: [], source: 'engine' }
      parameters.categoryId = category.categoryId
      if (group) parameters.groupId = group.groupId
    }
    // This is the catalog's explicit category identity, not inferred fitting compatibility.
    if (filter && 'bay' in filter && filter.bay === 'drone') parameters.categoryId = 18
    const page = await this.page(filter && 'moduleTypeId' in filter
      ? offset => this.bridge.catalogCharges({ moduleTypeId: filter.moduleTypeId, offset, limit: 500 }).then(unwrapHost)
      : offset => this.bridge.searchCatalog({ ...parameters, offset }).then(unwrapHost), request.offset ?? 0, request.signal)
    const types = page.types
    const localFilter = rackFilter || filter && 'moduleTypeId' in filter && query
    let matches = filter && 'moduleTypeId' in filter && query
      ? types.filter(type => matchesOfficialName(type.names, type.name, query, request.mode === 'prefix')) : types
    if (rackFilter) {
      matches = []
      // Stdio RPCs cannot be cancelled. Keep only one lookup in flight for this
      // bounded page, and never queue the rest after the search is superseded.
      for (const type of types) {
        request.signal?.throwIfAborted()
        const details = await this.details(type.typeId)
        request.signal?.throwIfAborted()
        if (details.rack === rackFilter) matches.push(type)
      }
    }
    const nextOffset = page.offset + types.length
    return { items: matches.map(type => this.item(type, info)), source: 'engine',
      ...(!localFilter ? { total: page.total } : {}),
      ...(nextOffset < page.total ? { nextOffset } : {}) }
  }
  private details(typeId: number) {
    const cached = this.types.get(typeId)
    if (cached) return cached
    const pending = this.bridge.catalogType({ typeId }).then(unwrapHost).then(decodeTypeInfo).then(info => {
      if (info.type.typeId !== typeId) throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned the wrong catalog type.')
      return info
    })
    this.types.set(typeId, pending)
    pending.catch(() => { if (this.types.get(typeId) === pending) this.types.delete(typeId) })
    return pending
  }
  async type(typeId: number): Promise<Availability<CatalogItem>> {
    const [type, info] = await Promise.all([this.details(typeId), this.info()])
    return available({ ...this.item(type.type, info, type.groupName),
      ...(type.attributeInfo ? { attributes: type.attributes, attributeInfo: type.attributeInfo } : {}) })
  }
  async description(typeId: number) {
    const params = { schemaVersion: 'type-description-v1' as const, typeId }
    assertContract(params.schemaVersion, 'request', params)
    if (!this.bridge.catalogDescription) return missing<ReturnType<typeof decodeTypeDescription>>(undeclared)
    const result = decodeTypeDescription(unwrapHost(await this.bridge.catalogDescription(params)))
    this.sameType(typeId, result.typeId)
    return available(result)
  }
  async traits(typeId: number) {
    const params = { schemaVersion: 'type-traits-v1' as const, typeId }
    assertContract(params.schemaVersion, 'request', params)
    if (!this.bridge.catalogTraits) return missing<ReturnType<typeof decodeTypeTraits>>(undeclared)
    const result = decodeTypeTraits(unwrapHost(await this.bridge.catalogTraits(params)))
    this.sameType(typeId, result.typeId)
    return available(result)
  }
  async effects(typeId: number) {
    const params = { schemaVersion: 'type-effects-v1' as const, typeId }
    assertContract(params.schemaVersion, 'request', params)
    if (!this.bridge.catalogEffects) return missing<ReturnType<typeof decodeTypeEffects>>(undeclared)
    const result = decodeTypeEffects(unwrapHost(await this.bridge.catalogEffects(params)))
    this.sameType(typeId, result.typeId)
    return available(result)
  }
  private sameType(expected: number, actual: number) {
    if (actual !== expected) throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned the wrong catalog type.')
  }
  async charges(typeId: number, signal?: AbortSignal): Promise<Availability<number[]>> {
    const types = await this.pages(offset => this.bridge.catalogCharges({ moduleTypeId: typeId, offset, limit: 500 }).then(unwrapHost), signal)
    return available(types.map(type => type.typeId))
  }
  async rack(typeId: number): Promise<Availability<Rack>> {
    const info = await this.details(typeId)
    return info.rack === null ? missing('目录未声明此类型的安装槽位') : available(info.rack)
  }
  async requirements(typeId: number): Promise<Availability<{ typeId: number; level: number }[]>> {
    const info = await this.details(typeId)
    return available(info.requiredSkills.map(skill => ({ typeId: skill.skillTypeId, level: skill.level })))
  }
  async layout(typeId: number): Promise<Availability<FittingLayout>> {
    const info = await this.details(typeId)
    return info.slots ? available({ source: 'engine', racks: info.slots,
      ...(info.hardpoints ? { hardpoints: info.hardpoints } : {}), unsupported: info.unsupported }) : missing(undeclared)
  }
  async states(typeId: number): Promise<Availability<ModuleState[]>> {
    const info = await this.details(typeId)
    return info.metadataStates ? available(info.metadataStates) : missing(undeclared)
  }
  async acceptedStates(typeId: number): Promise<Availability<ModuleState[]>> {
    const info = await this.details(typeId)
    return info.acceptedStates ? available(info.acceptedStates) : missing(undeclared)
  }
  async inventory(typeId: number, context?: 'eft'): Promise<Availability<'drone' | 'cargo'>> {
    const info = await this.details(typeId)
    if (info.type.categoryId === 18) return available('drone')
    // Unlike an explicit drop into cargo, an EFT stack has no destination.
    // Only admit known modules, charges and implant/booster stacks. In
    // particular, a possible fighter reserve must never become ordinary cargo.
    if (context === 'eft' && !info.rack && ![7, 8, 20].includes(info.type.categoryId)) return missing(undeclared)
    return available('cargo')
  }
  async loadout(typeId: number): Promise<Availability<LoadoutSlot>> {
    const info = await this.details(typeId)
    if (info.type.categoryId !== 20 || !info.attributeInfo) return missing(undeclared)
    const entries = Object.entries(info.attributeInfo)
    // These are Host internal metadata names, not localized labels or guessed IDs.
    const boosters = entries.filter(([, attribute]) => attribute.name === 'boosterness')
    const implants = entries.filter(([, attribute]) => attribute.name === 'implantness')
    if (boosters.length > 1 || implants.length > 1) return missing(undeclared)
    const kind = boosters.length ? 'booster' : 'implant'
    const entry = (boosters.length ? boosters : implants)[0]
    const slot = entry && info.attributes[Number(entry[0])]
    return typeof slot === 'number' && Number.isSafeInteger(slot) && slot > 0 && slot <= 1000
      ? available({ kind, slot }) : missing(undeclared)
  }
}
