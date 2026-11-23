import type { LoadoutPlan } from './model'
import type { DraftStorage } from '../workbench/drafts'

/**
 * GUI-only presentation metadata, independent of the strict basic-plan/Host
 * contracts. Paths are exact, case-sensitive logical names separated by '/'
 * (not filesystem paths). An absent assignment or path '' means ungrouped.
 * Missing ancestors are projected, never written back. Array order is retained;
 * no reorder, open preference or folder mutation contract is introduced here.
 *
 * Future writers (issues 249/250) must re-read this record and the saved library,
 * guard revision/errors, and retain unrelated/temporarily orphaned assignments.
 * They must not amend LoadoutPlan, silently repair unknown versions/fields, or
 * treat this read-only projection as a normalized record to persist.
 */
export interface PlanLayout {
  version: 1
  revision: number
  folders: string[]
  assignments: { planId: string; path: string }[]
}
export const PLAN_LAYOUT_KEY = 'newfitlab.gui.loadout-layout.v1'
export type PlanLayoutRead = { status: 'ok'; data: PlanLayout | null } | { status: 'corrupt' | 'unavailable' }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(key => allowed.includes(key))
const path = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1000 &&
  v.split('/').length <= 16 && v.split('/').every(part => !!part.trim() && part === part.trim())

export function validPlanLayout(v: unknown): v is PlanLayout {
  return object(v) && keys(v, ['version', 'revision', 'folders', 'assignments']) && v.version === 1 &&
    typeof v.revision === 'number' && Number.isSafeInteger(v.revision) && v.revision >= 0 &&
    Array.isArray(v.folders) && v.folders.length <= 500 && v.folders.every(path) && new Set(v.folders).size === v.folders.length &&
    Array.isArray(v.assignments) && v.assignments.length <= 500 && v.assignments.every(a =>
      object(a) && keys(a, ['planId', 'path']) && typeof a.planId === 'string' && !!a.planId.trim() && a.planId.length <= 80 &&
      (a.path === '' || path(a.path))) && new Set(v.assignments.map(a => a.planId)).size === v.assignments.length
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

export interface PlanFolder {
  path: string
  name: string
  folders: PlanFolder[]
  plans: LoadoutPlan[]
}
export interface PlanTree { folders: PlanFolder[]; ungrouped: LoadoutPlan[] }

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
