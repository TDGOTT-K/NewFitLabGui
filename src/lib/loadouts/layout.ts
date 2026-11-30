import { readPlans, type LoadoutPlan } from './model'
import type { DraftStorage } from '../workbench/drafts'
import { catalogs } from '../i18n/keyed/messages'

/**
 * GUI-only presentation metadata, independent of the strict basic-plan/Host
 * contracts. Paths are exact, case-sensitive logical names separated by '/'
 * (not filesystem paths). An absent assignment or path '' means ungrouped.
 * Missing ancestors are projected. Explicit ordering is optional so legacy
 * layouts retain their original folder and plan order.
 */
export interface PlanLayout {
  version: 1
  revision: number
  folders: string[]
  assignments: { planId: string; path: string }[]
  order?: PlanLayoutKey[]
}
export type PlanLayoutKey = `f:${string}` | `p:${string}`
export const planFolderKey = (folder: string): PlanLayoutKey => `f:${folder}`
export const planRowKey = (id: string): PlanLayoutKey => `p:${id}`
export const PLAN_LAYOUT_KEY = 'newfitlab.gui.loadout-layout.v1'
export type PlanLayoutRead = { status: 'ok'; data: PlanLayout | null } | { status: 'corrupt' | 'unavailable' }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(key => allowed.includes(key))
const path = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1000 &&
  v.split('/').length <= 16 && v.split('/').every(part => !!part.trim() && part === part.trim())
const validOrderKey = (value: unknown): value is PlanLayoutKey => {
  if (typeof value !== 'string') return false
  const id = value.slice(2)
  return value.startsWith('f:') ? path(id) : value.startsWith('p:') && !!id.trim() && id.length <= 80
}

export function validPlanLayout(v: unknown): v is PlanLayout {
  return object(v) && keys(v, ['version', 'revision', 'folders', 'assignments', 'order']) && v.version === 1 &&
    typeof v.revision === 'number' && Number.isSafeInteger(v.revision) && v.revision >= 0 &&
    Array.isArray(v.folders) && v.folders.length <= 500 && v.folders.every(path) && new Set(v.folders).size === v.folders.length &&
    Array.isArray(v.assignments) && v.assignments.length <= 500 && v.assignments.every(a =>
      object(a) && keys(a, ['planId', 'path']) && typeof a.planId === 'string' && !!a.planId.trim() && a.planId.length <= 80 &&
      (a.path === '' || path(a.path))) && new Set(v.assignments.map(a => a.planId)).size === v.assignments.length &&
    (!('order' in v) || Array.isArray(v.order) && v.order.length <= 16_500 &&
      v.order.every(validOrderKey) && new Set(v.order).size === v.order.length)
}

/** No write/repair/migration, including when future or unreadable data exists. */
export function readPlanLayout(storage: Pick<DraftStorage, 'getItem'>): PlanLayoutRead {
  let raw: string | null
  try { raw = storage.getItem(PLAN_LAYOUT_KEY) } catch { return { status: 'unavailable' } }
  if (raw === null) return { status: 'ok', data: null }
  try {
    const data: unknown = JSON.parse(raw)
    return validPlanLayout(data) ? { status: 'ok', data: structuredClone(data) } : { status: 'corrupt' }
  } catch { return { status: 'corrupt' } }
}

export type PlanFolderCommand = { kind: 'create'; parent: string } | { kind: 'rename'; source: string }
export type PlanFolderEdit = { layout: PlanLayout | null; planRevision: number }
type PlanFolderResult =
  | { status: 'saved'; data: PlanLayout; path: string; parent: string }
  | { status: 'unchanged' | 'conflict' | 'invalid' | 'corrupt' | 'unavailable' | 'write-failed' }

export const PLAN_FOLDER_NAME_LIMIT = 40
const reservedNames = new Set(Object.values(catalogs).map(catalog => catalog['loadouts.ungrouped'].toLowerCase()))
export const planFolderParent = (folder: string) => folder.slice(0, Math.max(0, folder.lastIndexOf('/')))
export function remapPlanFolder(path: string, source: string, target: string): string {
  return path === source || path.startsWith(source + '/') ? target + path.slice(source.length) : path
}
export function remapPlanLayoutKey(key: PlanLayoutKey, source: string, target: string): PlanLayoutKey {
  return key.startsWith('f:') ? planFolderKey(remapPlanFolder(key.slice(2), source, target)) : key
}
const under = (path: string, parent: string) => path === parent || path.startsWith(parent + '/')

/** Check both records read at edit time and acknowledge create/rename in one layout write. */
export function editPlanFolder(storage: DraftStorage, expected: PlanFolderEdit, command: PlanFolderCommand, value: string): PlanFolderResult {
  const name = value.trim()
  if (!name) return { status: 'unchanged' }
  const parent = command.kind === 'create' ? command.parent : planFolderParent(command.source)
  const target = parent ? parent + '/' + name : name
  if (command.kind === 'rename' && target === command.source) return { status: 'unchanged' }
  if (name.length > PLAN_FOLDER_NAME_LIMIT || /[\\/\u0000-\u001f\u007f]/u.test(name) || name === '.' || name === '..' ||
      reservedNames.has(name.toLowerCase()) || !path(target)) return { status: 'invalid' }

  const latest = readPlanLayout(storage)
  if (latest.status !== 'ok') return { status: latest.status }
  const library = readPlans(storage)
  if (library.status !== 'ok') return { status: library.status }
  if (JSON.stringify(latest.data) !== JSON.stringify(expected.layout) || library.data.revision !== expected.planRevision) {
    return { status: 'conflict' }
  }

  const layout = latest.data ?? { version: 1, revision: 0, folders: [], assignments: [] }
  const required = command.kind === 'create' ? parent : command.source
  const currentIds = new Set(library.data.plans.map(plan => plan.id))
  const livePaths = [...layout.folders, ...layout.assignments.filter(a => currentIds.has(a.planId)).map(a => a.path)]
  if (required && !livePaths.some(path => under(path, required))) return { status: 'conflict' }
  if (command.kind === 'rename' && !command.source) return { status: 'invalid' }
  // Include orphaned assignments in collision checks to avoid silently joining
  // distinct groups when a temporarily missing plan comes back.
  if ([...layout.folders, ...layout.assignments.map(a => a.path)].some(path => under(path, target))) {
    return { status: 'invalid' }
  }
  const data: PlanLayout = {
    version: 1,
    revision: layout.revision + 1,
    folders: command.kind === 'create' ? [...layout.folders, target]
      : layout.folders.map(path => remapPlanFolder(path, command.source, target)),
    assignments: command.kind === 'create' ? layout.assignments
      : layout.assignments.map(a => ({ ...a, path: remapPlanFolder(a.path, command.source, target) })),
  }
  if (layout.order) {
    data.order = command.kind === 'rename'
      ? [...new Set(layout.order.map(key => remapPlanLayoutKey(key, command.source, target)))]
      : layout.order
  }
  if (!validPlanLayout(data)) return { status: 'invalid' }
  try {
    storage.setItem(PLAN_LAYOUT_KEY, JSON.stringify(data))
    return { status: 'saved', data, path: target, parent }
  } catch {
    return { status: 'write-failed' }
  }
}

export interface PlanFolder {
  path: string
  name: string
  folders: PlanFolder[]
  plans: LoadoutPlan[]
}
export interface PlanTree { folders: PlanFolder[]; ungrouped: LoadoutPlan[] }

export type PlanTreeEntry = { key: PlanLayoutKey; folder: PlanFolder } | { key: PlanLayoutKey; plan: LoadoutPlan }

export function planTreeEntries(folders: PlanFolder[], plans: LoadoutPlan[], ranks?: ReadonlyMap<PlanLayoutKey, number>): PlanTreeEntry[] {
  const entries: PlanTreeEntry[] = [
    ...folders.map(folder => ({ key: planFolderKey(folder.path), folder })),
    ...plans.map(plan => ({ key: planRowKey(plan.id), plan })),
  ]
  return ranks ? entries.sort((a, b) => (ranks.get(a.key) ?? Infinity) - (ranks.get(b.key) ?? Infinity)) : entries
}

export function planOrderRanks(layout: PlanLayout | null) {
  return layout?.order ? new Map(layout.order.map((key, index) => [key, index])) : undefined
}

/** Input plans/layout are untouched; IDs, item arrays and child paths are exact. */
export function projectPlanTree(plans: readonly LoadoutPlan[], layout: PlanLayout | null, query = ''): PlanTree {
  const tree: PlanTree = { folders: [], ungrouped: [] }, folders = new Map<string, PlanFolder>()
  const ensure = (path: string): PlanFolder => {
    const existing = folders.get(path)
    if (existing) return existing
    const slash = path.lastIndexOf('/'), parent = slash < 0 ? tree.folders : ensure(path.slice(0, slash)).folders
    const folder: PlanFolder = { path, name: path.slice(slash + 1), folders: [], plans: [] }
    folders.set(path, folder); parent.push(folder)
    return folder
  }
  for (const folder of layout?.folders ?? []) ensure(folder)
  // Unknown plan IDs stay in the retained record, but do not invent plan rows
  // or folders. Assignments to current members can also supply implicit paths.
  const assignments = new Map(layout?.assignments.map(a => [a.planId, a.path]))
  for (const plan of plans) {
    const path = assignments.get(plan.id) ?? ''
    const rows = path ? ensure(path).plans : tree.ungrouped
    rows.push(plan)
  }
  const q = query.trim().toLocaleLowerCase()
  if (!q) return tree
  const matches = (plan: LoadoutPlan, path: string) => `${plan.name} ${path}`.toLocaleLowerCase().includes(q)
  const filter = (nodes: PlanFolder[]): PlanFolder[] => nodes.flatMap(folder => {
    const folders = filter(folder.folders), plans = folder.plans.filter(plan => matches(plan, folder.path))
    return folders.length || plans.length || folder.path.toLocaleLowerCase().includes(q) ? [{ ...folder, folders, plans }] : []
  })
  return { folders: filter(tree.folders), ungrouped: tree.ungrouped.filter(plan => matches(plan, '')) }
}
