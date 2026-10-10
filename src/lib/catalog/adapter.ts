import fixture from './display-fixture.json'
import type { ModuleState, Rack } from '../engine/types'
import type { Availability, CatalogClient, CatalogItem, CatalogQuery, CatalogResults, FittingLayout } from './types'

export const CATALOG_UNAVAILABLE = '尚未接入 NewFitlab 目录服务，安装槽位、兼容弹药和技能需求暂不可用'
const unavailable = <T>(): Availability<T> => ({ status: 'unavailable', reason: CATALOG_UNAVAILABLE })

/** Public display snapshot only. No attributes, effects, compatibility or game rules. */
export class DisplayCatalogAdapter implements CatalogClient {
  async layout(hullTypeId: number): Promise<Availability<FittingLayout>> {
    // Fixed presentation of reference/fixture.json, NOT fitting compatibility or calculations.
    // These visible counts reproduce the frozen screenshot only. Editing requires engine metadata.
    return hullTypeId === 587 ? { status: 'available', value: {
      source: 'display-fixture', racks: { high: 3, med: 3, low: 4, rig: 3, sub: 0 },
      hardpoints: { turret: 3, launcher: 2 },
    } } : unavailable()
  }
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

/** Packaged builds must not silently substitute display fixtures for a catalog. */
export class UnavailableCatalogClient implements CatalogClient {
  async search(_request: CatalogQuery): Promise<CatalogResults> {
    return { items: [], source: 'unavailable', unavailable: CATALOG_UNAVAILABLE }
  }
  async type(_typeId: number): Promise<Availability<CatalogItem>> { return unavailable() }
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
  layout?(response: unknown): Availability<FittingLayout>
  states?(response: unknown): Availability<ModuleState[]>
  inventory?(response: unknown): Availability<'drone' | 'cargo'>
}
export type CatalogRpc = (method: 'catalog.search' | 'catalog.type' | 'catalog.charges', params: unknown) => Promise<unknown>
export class HostCatalogAdapter implements CatalogClient {
  constructor(private rpc: CatalogRpc, private codec: CatalogCodec) {}
  async search(query: CatalogQuery) { return this.codec.searchResult(await this.rpc('catalog.search', this.codec.searchRequest(query))) }
  async type(typeId: number) { return this.codec.typeResult(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) }
  async charges(typeId: number) { return this.codec.chargesResult(await this.rpc('catalog.charges', this.codec.chargesRequest(typeId))) }
  async rack(typeId: number) { return this.codec.rack(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) }
  async requirements(typeId: number) { return this.codec.requirements(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) }
  async layout(typeId: number) { return this.codec.layout ? this.codec.layout(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) : unavailable<FittingLayout>() }
  async states(typeId: number) { return this.codec.states ? this.codec.states(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) : unavailable<ModuleState[]>() }
  async inventory(typeId: number) { return this.codec.inventory ? this.codec.inventory(await this.rpc('catalog.type', this.codec.typeRequest(typeId))) : unavailable<'drone' | 'cargo'>() }
}

// Vite folds this branch at build time: production never constructs the mock,
// and its display-fixture data is tree-shaken out of the renderer bundle.
// A connected HostCatalogAdapter can later be supplied through the browser's client prop.
export const defaultCatalogClient: CatalogClient = import.meta.env.DEV
  ? new DisplayCatalogAdapter()
  : new UnavailableCatalogClient()
