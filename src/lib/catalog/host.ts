import { decodeCatalogPage, decodeEngineInfo, decodeTypeInfo, HostClientError, unwrapHost,
  type CatalogSearchRequest, type HostBridge, type HostCatalogPage, type HostEngineInfo, type HostTypeSummary } from '../engine/host-contract'
import type { ModuleState, Rack } from '../engine/types'
import type { Availability, CatalogClient, CatalogItem, CatalogQuery, CatalogResults, FittingLayout } from './types'

const missing = <T>(reason: string): Availability<T> => ({ status: 'unavailable', reason })
const available = <T>(value: T): Availability<T> => ({ status: 'available', value })
const undeclared = 'fit-eval-v1 目录未声明此编辑能力，当前数据不可用'

/** Published Host catalog. Category labels expose IDs because the Host has no category names. */
export class HostCatalogAdapter implements CatalogClient {
  readonly source = 'engine' as const
  private metadata?: Promise<HostEngineInfo>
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
      path: [`Category ${type.categoryId}`, group] }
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
    if (filter && 'rack' in filter && !('moduleTypeId' in filter)) {
      return { items: [], source: 'engine', unavailable: 'fit-eval-v1 尚未提供按槽位搜索；可按名称查询装备槽位' }
    }
    const parameters: CatalogSearchRequest = { query, prefix: request.mode === 'prefix', limit: 500 }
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
    const localFilter = filter && 'moduleTypeId' in filter && query
    const matches = localFilter
      ? types.filter(type => request.mode === 'prefix' ? type.name.toLocaleLowerCase().startsWith(query.toLocaleLowerCase())
        : type.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) : types
    const nextOffset = page.offset + types.length
    return { items: matches.map(type => this.item(type, info)), source: 'engine',
      ...(!localFilter ? { total: page.total } : {}),
      ...(nextOffset < page.total ? { nextOffset } : {}) }
  }
  private async details(typeId: number) {
    const info = decodeTypeInfo(unwrapHost(await this.bridge.catalogType({ typeId })))
    if (info.type.typeId !== typeId) throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned the wrong catalog type.')
    return info
  }
  async type(typeId: number): Promise<Availability<CatalogItem>> {
    const [type, info] = await Promise.all([this.details(typeId), this.info()])
    return available(this.item(type.type, info, type.groupName))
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
  async layout(_typeId: number): Promise<Availability<FittingLayout>> { return missing(undeclared) }
  async states(_typeId: number): Promise<Availability<ModuleState[]>> { return missing(undeclared) }
  async inventory(_typeId: number): Promise<Availability<'drone' | 'cargo'>> { return missing(undeclared) }
}
