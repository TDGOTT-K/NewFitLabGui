import type { CatalogClient, CatalogItem } from '../catalog/types'
import { validPlan, type LoadoutItem, type LoadoutPlan } from './model'

export interface ImplantMember { item: CatalogItem; slot: number }
export interface ImplantSet { key: string; members: ImplantMember[] }
export type SetCatalog = { status: 'ready'; sets: ImplantSet[] } | { status: 'unavailable' }
const pattern = /^(Low|Mid|High)-grade (.+) (Alpha|Beta|Gamma|Delta|Epsilon|Omega)$/
const typeId = (id: number) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647
const unavailable = (): SetCatalog => ({ status: 'unavailable' })

export function isImplantSetCandidate(item: CatalogItem) {
  return pattern.test(item.englishName)
}

/** Public implant-sets.js grammar, not an EVE benefit/member/slot lookup table. */
export function recognizeImplantSets(members: readonly ImplantMember[]): ImplantSet[] {
  const groups = new Map<string, ImplantMember[]>()
  for (const member of members) {
    const match = pattern.exec(member.item.englishName)
    if (!match) continue
    const key = `${match[1]}-grade ${match[2]}`
    groups.set(key, [...(groups.get(key) ?? []), member])
  }
  return [...groups].flatMap(([key, rows]) => {
    if (rows.length !== 6 || rows.some(m => !typeId(m.item.typeId) || !Number.isInteger(m.slot) || m.slot < 1 || m.slot > 6) ||
      new Set(rows.map(m => m.slot)).size !== 6 || new Set(rows.map(m => m.item.typeId)).size !== 6 ||
      new Set(rows.map(m => pattern.exec(m.item.englishName)![3])).size !== 6) return []
    return [{ key, members: structuredClone([...rows].sort((a, b) => a.slot - b.slot)) }]
  })
}

/** No grouping from a query page, truncated catalog, fixture source, or guessed slots. */
export async function readImplantSets(client: CatalogClient, signal: AbortSignal): Promise<SetCatalog> {
  if (client.source !== 'engine' || !client.loadout || signal.aborted) return unavailable()
  try {
    const rows: CatalogItem[] = [], ids = new Set<number>()
    let total: number | undefined, offset = 0
    for (;;) {
      const result = await client.search({ query: '', filter: { path: ['Category 20'] }, offset, signal })
      if (signal.aborted || result.source !== 'engine' || result.unavailable || !Number.isSafeInteger(result.total) ||
        result.total! < 0 || result.total! > 100000 || (total !== undefined && total !== result.total)) return unavailable()
      total = result.total!
      for (const item of result.items) {
        if (!typeId(item.typeId) || ids.has(item.typeId) || typeof item.englishName !== 'string') return unavailable()
        ids.add(item.typeId); rows.push(structuredClone(item))
      }
      if (rows.length > total) return unavailable()
      if (result.nextOffset === undefined) {
        if (rows.length !== total) return unavailable()
        break
      }
      if (!result.items.length || result.nextOffset !== rows.length || result.nextOffset <= offset || result.nextOffset >= total) return unavailable()
      offset = result.nextOffset
    }
    const groups = new Map<string, CatalogItem[]>()
    for (const item of rows) {
      const match = pattern.exec(item.englishName)
      if (match) {
        const key = `${match[1]}-grade ${match[2]}`
        groups.set(key, [...(groups.get(key) ?? []), item])
      }
    }
    const members: ImplantMember[] = []
    let metadataUnavailable = false
    for (const candidates of groups.values()) {
      // A missing/ambiguous family is ungrouped, never completed with guessed rows.
      if (candidates.length !== 6) continue
      const metadata = await Promise.all(candidates.map(async item => {
        try {
          const result = await client.loadout!(item.typeId)
          return result.status === 'available' ? result.value : null
        } catch { return null }
      }))
      if (signal.aborted) return unavailable()
      if (metadata.some(slot => !slot)) {
        metadataUnavailable = true
        continue
      }
      if (metadata.some(slot => slot?.kind !== 'implant')) continue
      candidates.forEach((item, index) => members.push({ item, slot: metadata[index]!.slot }))
    }
    const sets = recognizeImplantSets(members)
    if (metadataUnavailable && !sets.length) return unavailable()
    return { status: 'ready', sets }
  } catch { return unavailable() }
}

/** Re-check declared metadata at activation; a stale catalog must not edit a draft. */
export async function verifyImplantSet(client: CatalogClient, set: ImplantSet): Promise<boolean> {
  if (client.source !== 'engine' || !client.loadout || !validSet(set)) return false
  try {
    const checks = await Promise.all(set.members.map(async member => {
      const [type, slot] = await Promise.all([client.type(member.item.typeId), client.loadout!(member.item.typeId)])
      return type.status === 'available' && type.value.typeId === member.item.typeId &&
        type.value.englishName === member.item.englishName && slot.status === 'available' &&
        slot.value.kind === 'implant' && slot.value.slot === member.slot
    }))
    return checks.every(Boolean)
  } catch { return false }
}
function validSet(set: ImplantSet) {
  // Recognition may omit unrelated rows; validate the entire supplied set,
  // never just a qualifying subset before activation or projection.
  if (set.members.length !== 6) return false
  const recognized = recognizeImplantSets(set.members)
  return recognized.length === 1 && recognized[0]!.key === set.key
}
export function implantSetChanges(items: readonly LoadoutItem[], set: ImplantSet, fillOnly: boolean) {
  return set.members.map(member => ({ member, previous: items.find(i => i.kind === 'implant' && i.slot === member.slot) }))
    .filter(({ member, previous }) => fillOnly ? !previous : previous?.typeId !== member.item.typeId)
}
export function installedSetCount(items: readonly LoadoutItem[], set: ImplantSet) {
  return set.members.filter(m => items.some(i => i.kind === 'implant' && i.slot === m.slot && i.typeId === m.item.typeId)).length
}
/** Atomic input projection. No storage, fitting, receipt, evaluation or history side effects. */
export function projectImplantSet(plan: LoadoutPlan, set: ImplantSet, fillOnly: boolean): LoadoutPlan | null {
  if (!validPlan(plan) || !validSet(set)) return null
  const changes = implantSetChanges(plan.items, set, fillOnly), slots = new Set(changes.map(c => c.member.slot))
  const next = structuredClone(plan)
  next.items = [...next.items.filter(i => i.kind !== 'implant' || !slots.has(i.slot)),
    ...changes.map(({ member }) => ({ typeId: member.item.typeId, kind: 'implant' as const, slot: member.slot }))]
  return validPlan(next) ? next : null
}
