import fixture from './display-fixture.json'
import type { Rack } from '../engine/types'
import { desktopHost } from '../engine/host-contract'
import { HostCatalogAdapter } from './host'
import type { Availability, CatalogClient, CatalogItem, CatalogQuery, CatalogResults, FittingLayout } from './types'
export { HostCatalogAdapter } from './host'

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

// Vite folds this branch at build time: production never constructs the mock,
// and its display-fixture data is tree-shaken out of the renderer bundle.
const host = desktopHost()
export const defaultCatalogClient: CatalogClient = host ? new HostCatalogAdapter(host) : import.meta.env.DEV
  ? new DisplayCatalogAdapter()
  : new UnavailableCatalogClient()
