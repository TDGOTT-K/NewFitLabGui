import fixture from './display-fixture.json'
import companion from './equipment-names.dev.json'
import { matchesName } from '../i18n/translator'
import { matchesOfficialName } from './localization'
import type { HostNames } from './metadata'
import type { Rack } from '../engine/types'
import { desktopHost } from '../engine/host-contract'
import { HostCatalogAdapter } from './host'
import type { Availability, CatalogClient, CatalogItem, CatalogQuery, CatalogResults, FittingLayout } from './types'
export { HostCatalogAdapter } from './host'

export const CATALOG_UNAVAILABLE = '尚未接入 NewFitlab 目录服务，安装槽位、兼容弹药和技能需求暂不可用'
const unavailable = <T>(): Availability<T> => ({ status: 'unavailable', reason: CATALOG_UNAVAILABLE })
// Compile-time DEV data edge, following the skill projection. Never enrich Host rows.
const displayNames: Readonly<Record<string, HostNames>> = import.meta.env.DEV ? companion.namesByTypeId : {}
const displayItem = (item: CatalogItem): CatalogItem => {
  const names = displayNames[item.typeId]
  // Exclusions stay genuinely mapless, not names: undefined or an alternate Chinese map.
  return names ? { ...item, names } : item
}

/** Public display snapshot only. No attributes, effects, compatibility or game rules. */
export class DisplayCatalogAdapter implements CatalogClient {
  readonly source = 'display-fixture' as const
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
    const items = fixture.map(displayItem).filter(item => path.every((label, i) => item.path[i] === label) &&
      (!q || [item.name, item.englishName, String(item.typeId), ...item.path].some(value =>
        request.mode === 'prefix' ? value.toLocaleLowerCase().startsWith(q) : value.toLocaleLowerCase().includes(q)) ||
        (item.names ? matchesOfficialName(item.names, item.englishName, q, request.mode === 'prefix')
          : request.mode !== 'prefix' && matchesName(item.name, item.englishName, q))))
    return { items, source: 'display-fixture' }
  }
  async type(typeId: number): Promise<Availability<CatalogItem>> {
    // Public identity/description of reference/fixture.json's sole ship. No attributes,
    // effects, traits, prices or skill requirements; this adapter is development-only.
    if (typeId === 587) return { status: 'available', value: {
      typeId: 587, name: '裂谷级', englishName: 'Rifter', groupId: 25,
      path: ['舰船', '护卫舰', '标准护卫舰', '米玛塔尔'],
      description: '裂谷级是一种非常强大的战斗护卫舰，可以轻松和当今最出色的护卫舰一较高下。它诞生于米玛塔尔起义期间，其后经历了许多次重大设计调整。裂谷级护卫舰具有多种多样的攻击能力，因此是战场上难以琢磨而又致命的对手。',
    } }
    const item = fixture.find(item => item.typeId === typeId)
    return item ? { status: 'available', value: displayItem(item) } : unavailable()
  }
  async charges(_typeId: number): Promise<Availability<number[]>> { return unavailable() }
  async rack(_typeId: number): Promise<Availability<Rack>> { return unavailable() }
  async requirements(_typeId: number): Promise<Availability<{ typeId: number; level: number }[]>> { return unavailable() }
}

/** Packaged builds must not silently substitute display fixtures for a catalog. */
export class UnavailableCatalogClient implements CatalogClient {
  readonly source = 'unavailable' as const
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
