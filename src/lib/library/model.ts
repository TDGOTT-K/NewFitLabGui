import fixture from '../../../reference/fixture.json'
import catalog from './catalog.json'
import { matchesName } from '../i18n/translator'
import { matchesOfficialName } from '../catalog/localization'
import { libraryHullNames } from './names'
import type { CatalogItem } from '../catalog/types'

/** Display-only snapshot of public hull identities, not engine attributes or game rules. */
export interface LibraryHull {
  id: number
  name: string
  en: string
  path: string[]
}

export type LibraryFit = Pick<(typeof fixture.fits)[number], 'id' | 'name' | 'shipId' | 'characterName' | 'tags' | 'notes'>
export type LibraryFilter = { path: string[] } | { hullId: number } | null
export interface LibraryBranch {
  key: string
  name: string
  path: string[]
  children: LibraryBranch[]
  hulls: LibraryHull[]
}

// The sample library is deliberately separate from personal storage. No save APIs are used.
export const exampleFits: readonly LibraryFit[] = fixture.fits
export const exampleCatalog: readonly LibraryHull[] = catalog
export const hullIndex = new Map(exampleCatalog.map(hull => [hull.id, hull]))
export const UNTAGGED = '__untagged__'
// Canonical UI identities, independent of presentation locale.
export const SHIP_ROOT = '舰船'
export const FACTION_LOGOS: Record<string, number> = { '艾玛': 500003, '加达里': 500001, '盖伦特': 500004, '米玛塔尔': 500002 }

export function buildTree(hulls: readonly LibraryHull[]): LibraryBranch {
  const root: LibraryBranch = { key: '', name: '', path: [], children: [], hulls: [] }
  for (const hull of hulls) {
    let branch = root
    for (const label of hull.path) {
      let child = branch.children.find(child => child.name === label)
      if (!child) {
        const path = [...branch.path, label]
        child = { key: JSON.stringify(path), name: label, path, children: [], hulls: [] }
        branch.children.push(child)
      }
      branch = child
    }
    branch.hulls.push(hull)
  }
  const sort = (branch: LibraryBranch) => {
    branch.children.sort((a, b) => Number(a.name === '未列入市场') - Number(b.name === '未列入市场') ||
      a.name.localeCompare(b.name, 'zh'))
    branch.hulls.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    branch.children.forEach(sort)
  }
  sort(root)
  return root
}

export function matchesScope(fit: LibraryFit, filter: LibraryFilter): boolean {
  if (!filter) return true
  if ('hullId' in filter) return fit.shipId === filter.hullId
  const hull = hullIndex.get(fit.shipId)
  return filter.path.every((label, i) => hull?.path[i] === label)
}

export function filterFits(fits: readonly LibraryFit[], filter: LibraryFilter, tags: readonly string[], query: string,
  official?: Readonly<Record<number, CatalogItem>>): LibraryFit[] {
  const q = query.trim().toLocaleLowerCase()
  return fits.filter(fit => {
    if (!matchesScope(fit, filter)) return false
    if (!tags.every(tag => tag === UNTAGGED ? !fit.tags.length : fit.tags.includes(tag))) return false
    if (!q) return true
    const hull = hullIndex.get(fit.shipId)
    const item = official?.[fit.shipId]
    // The Library admits hulls; when connected, only the Host supplies their identity.
    const identity = hull && (official ? item : hull)
    if (identity && String(fit.shipId).includes(q)) return true
    // Keep the empty tag slot and literal spaces. Aliases never join the phrase.
    const text = [fit.name, identity?.name, fit.tags.join(' '), fit.notes].join(' ')
    if (text.toLocaleLowerCase().includes(q)) return true
    if (official) return !!item && matchesOfficialName(item.names, item.englishName, q)
    if (!hull) return false
    const names = libraryHullNames(fit.shipId)
    return names ? matchesOfficialName(names, hull.en, q) : matchesName(hull.name, hull.en, q)
  })
}

export function scopedTags(fits: readonly LibraryFit[], filter: LibraryFilter): string[] {
  const scoped = fits.filter(fit => matchesScope(fit, filter))
  const tags = [...new Set(scoped.flatMap(fit => fit.tags))].sort((a, b) => a.localeCompare(b, 'zh'))
  return scoped.some(fit => !fit.tags.length) ? [...tags, UNTAGGED] : tags
}

export const libraryTree = buildTree(exampleCatalog)
