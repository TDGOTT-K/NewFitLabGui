import type { DraftStorage } from '../workbench/drafts'
import { readPlans, type LoadoutLibrary, type LoadoutPlan } from './model'
import { PLAN_LAYOUT_KEY, planFolderKey, planFolderParent, planOrderRanks, planTreeEntries,
  projectPlanTree, readPlanLayout, remapPlanFolder, remapPlanLayoutKey, validPlanLayout,
  type PlanFolder, type PlanLayout, type PlanLayoutKey } from './layout'

export type PlanDropIntent =
  | { mode: 'before' | 'after'; target: PlanLayoutKey }
  | { mode: 'inside'; target: PlanLayoutKey | null }
export type PlanDragOrigin = { source: PlanLayoutKey; layout: PlanLayout | null; library: LoadoutLibrary }
type Relocation =
  | { status: 'saved'; data: PlanLayout; destination: string; moved: PlanLayoutKey }
  | { status: 'unchanged' | 'invalid' | 'conflict' }

/** Keep the root plan bucket separate. Within a real folder both row kinds
 * share the same ordering, matching the library's folder and plan targets. */
export function planRelocator(plans: readonly LoadoutPlan[], original: PlanLayout | null) {
  const layout: PlanLayout = original ?? { version: 1, revision: 0, folders: [], assignments: [] }
  const tree = projectPlanTree(plans, layout), ranks = planOrderRanks(layout)
  const parents = new Map<PlanLayoutKey, string>()
  const isFolder = (key: PlanLayoutKey) => key.startsWith('f:')
  function collect(folders: PlanFolder[], rows: LoadoutPlan[], parent: string) {
    for (const entry of planTreeEntries(folders, rows, ranks)) {
      parents.set(entry.key, parent)
      if ('folder' in entry) collect(entry.folder.folders, entry.folder.plans, entry.folder.path)
    }
  }
  collect([], tree.ungrouped, '')
  collect(tree.folders, [], '')
  const order = [...parents.keys()]
  const folderPaths = order.filter(isFolder).map(key => key.slice(2))
  const reservedPaths = [...folderPaths, ...layout.assignments.map(a => a.path)]
  const under = (value: string, parent: string) => value === parent || value.startsWith(parent + '/')

  return (source: PlanLayoutKey, intent: PlanDropIntent): Relocation => {
    const { mode, target } = intent
    const sourceParent = parents.get(source)
    const targetParent = target === null ? '' : parents.get(target)
    if (sourceParent === undefined || targetParent === undefined) return { status: 'conflict' }
    if (source === target || mode === 'inside' && target && !isFolder(target)) return { status: 'invalid' }
    const destination = mode === 'inside' ? target?.slice(2) ?? '' : targetParent
    const folder = isFolder(source), id = source.slice(2)
    if (folder && under(destination, id)) return { status: 'invalid' }
    // Root folders and root plans occupy separate groups. Relative ordering
    // across those groups has no visible meaning.
    if (mode !== 'inside' && target && !destination && isFolder(target) !== folder) return { status: 'invalid' }
    const name = id.slice(id.lastIndexOf('/') + 1)
    const movedPath = folder && destination ? destination + '/' + name : name
    const moved = folder ? planFolderKey(movedPath) : source
    if (folder && moved !== source && reservedPaths.some(value => under(value, movedPath))) {
      return { status: 'invalid' }
    }

    const rewritePath = (value: string) => folder ? remapPlanFolder(value, id, movedPath) : value
    const rewriteKey = (key: PlanLayoutKey) => folder ? remapPlanLayoutKey(key, id, movedPath) : key
    const nextOrder = order.filter(key => key !== source).map(rewriteKey)
    const targetIndex = target === null ? -1 : nextOrder.indexOf(target)
    if (mode === 'inside') nextOrder.push(moved)
    else nextOrder.splice(targetIndex + (mode === 'after' ? 1 : 0), 0, moved)

    if (sourceParent === destination) {
      const sibling = (key: PlanLayoutKey) => parents.get(key) === destination && (!!destination || isFolder(key) === folder)
      const siblings = nextOrder.filter(sibling)
      if (order.filter(sibling).every((key, index) => siblings[index] === key)) return { status: 'unchanged' }
    }
    const assignments = layout.assignments.map(a => ({
      planId: a.planId,
      path: !folder && a.planId === id ? destination : rewritePath(a.path),
    }))
    if (!folder && destination && !assignments.some(a => a.planId === id)) assignments.push({ planId: id, path: destination })
    const folders = layout.folders.map(rewritePath)
    // Keep an implicit folder visible when its last child moves away.
    const knownPaths = [...folders, ...assignments.filter(a => parents.has(`p:${a.planId}`)).map(a => a.path)]
    if (sourceParent && !knownPaths.some(value => under(value, sourceParent))) folders.push(sourceParent)
    const data: PlanLayout = { ...layout, revision: layout.revision + 1, folders, assignments, order: nextOrder }
    return validPlanLayout(data) ? { status: 'saved', data, destination, moved } : { status: 'invalid' }
  }
}

/** A drag owns a snapshot of both inputs. Acknowledge only one layout write. */
export function relocateSavedPlan(storage: DraftStorage, origin: PlanDragOrigin, intent: PlanDropIntent):
  Relocation | { status: 'corrupt' | 'unavailable' | 'write-failed' } {
  const layout = readPlanLayout(storage)
  if (layout.status !== 'ok') return { status: layout.status }
  const library = readPlans(storage)
  if (library.status !== 'ok') return { status: library.status }
  if (JSON.stringify(layout.data) !== JSON.stringify(origin.layout) ||
      JSON.stringify(library.data) !== JSON.stringify(origin.library)) return { status: 'conflict' }
  const result = planRelocator(library.data.plans, layout.data)(origin.source, intent)
  if (result.status !== 'saved') return result
  try {
    storage.setItem(PLAN_LAYOUT_KEY, JSON.stringify(result.data))
    return result
  } catch { return { status: 'write-failed' } }
}
