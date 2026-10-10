import fixture from './display-fixture.json'
import type { Rack } from '../engine/types'
import type { Availability, CatalogClient, CatalogItem, CatalogQuery, CatalogResults } from './types'

export const CATALOG_UNAVAILABLE = '演示目录：尚未接入 NewFitlab 目录服务，安装槽位、兼容弹药和技能需求暂不可用'
const unavailable = <T>(): Availability<T> => ({ status: 'unavailable', reason: CATALOG_UNAVAILABLE })

/** Public display snapshot only. No attributes, effects, compatibility or game rules. */
export class DisplayCatalogAdapter implements CatalogClient {
  async search(request: CatalogQuery): Promise<CatalogResults> {
    if (request.filter && !('path' in request.filter)) {
      return { items: [], source: 'display-fixture', unavailable: CATALOG_UNAVAILABLE }
    }
    const path = request.filter && 'path' in request.filter ? request.filter.path : []
    const q = request.query.trim().toLocaleLowerCase()
    const items = fixture.filter(item => path.every((label, i) => item.path[i] === label) &&
      (!q || [item.name, item.englishName, String(item.typeId), ...item.path].some(value =>
        request.mode === 'prefix' ? value.toLocaleLowerCase().startsWith(q) : value.toLocaleLowerCase().includes(q))))
    return { items, source: 'display-fixture' }
  }
  async type(typeId: number): Promise<Availability<CatalogItem>> {
    const item = fixture.find(item => item.typeId === typeId)
    return item ? { status: 'available', value: item } : unavailable()
  }
  async charges(_typeId: number): Promise<Availability<number[]>> { return unavailable() }
  async rack(_typeId: number): Promise<Availability<Rack>> { return unavailable() }
  async requirements(_typeId: number): Promise<Availability<{ typeId: number; level: number }[]>> { return unavailable() }
}

/** Upstream issue 316 specifies method names, not final payloads yet. A supplied codec must map the
 * published schema to the normalized UI types; the renderer never invents wire fields.
 * No transport is installed until the Host contract lands. */
export interface CatalogCodec {
  searchRequest(query: CatalogQuery): unknown
  searchResult(response: unknown): CatalogResults
  typeRequest(typeId: number): unknown
  typeResult(response: unknown): Availability<CatalogItem>
  chargesRequest(typeId: number): unknown
  chargesResult(response: unknown): Availability<number[]>
  rack(response: unknown): Availability<Rack>
  requirements(response: unknown): Availability<{ typeId: number; level: number }[]>
}
export type CatalogRpc = (method: 'catalog.search' | 'catalog.type' | 'catalog.charges', params: unknown) => Promise<unknown>
export class HostCatalogAdapter implements CatalogClient {
  constructor(private rpc: CatalogRpc, private codec: CatalogCodec) {}
  async search(query: CatalogQuery) { return this.codec.searchResult(await this.rpc('catalog.search', this.codec.searchRequest(query))) }
  async type(typeId: number) { return this.codec.typeResult(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) }
  async charges(typeId: number) { return this.codec.chargesResult(await this.rpc('catalog.charges', this.codec.chargesRequest(typeId))) }
  async rack(typeId: number) { return this.codec.rack(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) }
  async requirements(typeId: number) { return this.codec.requirements(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) }
}

// Mock catalog is limited to the fixed example workbench, including packaged previews.
// It cannot calculate or submit a fit and is never presented as a live engine service.
export const exampleCatalogClient: CatalogClient = new DisplayCatalogAdapter()
