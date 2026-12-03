<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import { language, t, renderMessage } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import type { CatalogItem, LoadoutSlot } from '../../catalog/types'
  import { workbench, fittingFailure } from '../../workbench/store.svelte'
  import { hasSelectedSideEffects, installPlanItem, planFromInput, planVersion, readPlans, writePlans, validPlan,
    type LoadoutItem, type LoadoutLibrary, type LoadoutPlan } from '../../loadouts/model'
  import { loadoutDrafts } from '../../loadouts/draft.svelte'
  import { route } from '../../router.svelte'
  import { copyPlan } from '../../loadouts/copy'
  import { admitPlanClipboard, encodePlanClipboard, pastedPlan } from '../../loadouts/clipboard'
  import { planClipboardScope } from '../../loadouts/clipboard-scope'
  import { beginPlanName, finishPlanName, type PlanNameEdit } from '../../loadouts/name-edit'
  import { planBrowserNavigation, type BrowserKind } from '../../loadouts/browser.svelte'
  import type { PlanBrowserDragSource } from '../../loadouts/browser-page'
  import PlanItemBrowser from './PlanItemBrowser.svelte'
  import { implantSetChanges, projectImplantSet, verifyImplantSet, type ImplantSet } from '../../loadouts/implant-sets'
  import { NO_SKILLS_NAME, readCharacters, type GuiCharacter, type CharacterReadProblem } from '../../characters/model'
  import { NO_SKILLS } from '../../engine/types'
  import { sameDraftValue } from '../../workbench/draft-values'
  import { savePlanAsNew, type SaveAsNewResult } from '../../loadouts/save-as-new'
  import { planItemCounts } from '../../loadouts/summary'
  import { editPlanFolder, PLAN_FOLDER_NAME_LIMIT, planFolderParent, planOrderRanks, planTreeEntries, projectPlanTree, readPlanLayout,
    remapPlanFolder, planFolderKey, planRowKey, type PlanLayout, type PlanFolder, type PlanFolderCommand, type PlanFolderEdit,
    type PlanLayoutKey } from '../../loadouts/layout'
  import { planRelocator, relocateSavedPlan, type PlanDragOrigin, type PlanDropIntent } from '../../loadouts/relocate'
  import { planLibraryDrag } from './plan-library-drag'
  import PlanAnalysisStatus from './PlanAnalysisStatus.svelte'
  import PlanBoosterEffects from './PlanBoosterEffects.svelte'
  import PlanBoosterRoll from './PlanBoosterRoll.svelte'
  import { boosterPlanInput, retainBoosterRoll } from '../../loadouts/booster-roll'
  import type { BoosterTarget, BoosterVerification } from '../../engine/booster-plan-roll'
  import { HostClientError } from '../../engine/host-contract'
  import { makePlanAnalysisRequest } from '../../engine/plan-analysis'
  import type { PlanBoosterEffects as BoosterEffects } from '../../engine/plan-analysis-types'
  import { observePlanAnalysis, type PlanAnalysisObservation } from '../../loadouts/analysis-observation'
  import type { SessionCommitResult } from '../../loadouts/session'
  import { clampWorkspaceSize, DEFAULT_PLAN_WORKSPACE_SIZE, readWorkspaceSize, workspaceSizeBounds, writeWorkspaceSize,
    type WorkspaceAxis, type WorkspaceSize } from '../../loadouts/workspace-size'
  import PlanBenefitFloat from './PlanBenefitFloat.svelte'

  let { active = true, onapplied, workspace = 'fitting' }: { active?: boolean; onapplied?: () => void; workspace?: keyof typeof loadoutDrafts } = $props()
  const workspaceId = $props.id()
  const editor = $derived(loadoutDrafts[workspace])
  const rollInput = $derived(editor.plan && active ? boosterPlanInput($state.snapshot(editor.plan)) : undefined)
  const hasBoosters = $derived(editor.plan?.items.some(item => item.kind === 'booster') ?? false)
  const rollEngine = $derived(workbench.engineClient)
  let boosterOperation = $state.raw<{ owner: typeof editor; phase: 'roll' | 'verify' } | null>(null)
  let boosterNotice = $state.raw<{
    plan: LoadoutPlan; content: string; client: typeof rollEngine; message?: Message; verification?: BoosterVerification
  } | null>(null)
  const currentBoosterNotice = $derived(boosterNotice?.plan === editor.plan && boosterNotice?.client === rollEngine &&
    boosterNotice?.content === JSON.stringify(editor.plan) ? boosterNotice : null)
  $effect(() => {
    // Retire work on tab, route, engine replacement and dialog close, including
    // a reply that arrives after the same plan has been reopened.
    void [active, route.current, rollEngine]
    return () => {
      if (boosterOperation) {
        boosterOperation.owner.busy = false
        boosterOperation = null
      }
      boosterNotice = null
    }
  })
  const analysisTarget = $derived.by(() => {
    const owner = editor.plan
    if (!active || !owner) return null
    const engine = workbench.engineClient
    const items = $state.snapshot(owner.items), pilot = $state.snapshot(owner.pilot)
    const hasBooster = items.some(item => item.kind === 'booster')
    const mode = !pilot || pilot.untrained ? 'untrained' : 'profile'
    const profile = pilot?.profile ?? NO_SKILLS
    // Without a captured pilot, query only for effect identities and keep analysis gated.
    const input = pilot || hasBooster
      ? makePlanAnalysisRequest(items, mode, profile, hasBooster ? 'pilot-plan-v2' : 'pilot-plan-v1')
      : null
    const key = JSON.stringify([items.map(({ kind, slot, typeId }) => [kind, slot, typeId]), pilot])
    return { owner, engine, input, key }
  })
  type AnalysisTarget = NonNullable<typeof analysisTarget>
  let observed = $state.raw<{ target: AnalysisTarget; state: PlanAnalysisObservation } | null>(null)
  let offered = $state.raw<{ target: AnalysisTarget; effects: BoosterEffects[] } | null>(null)
  const analysisState = $derived(observed && observed.target === analysisTarget ? observed.state : null)
  function hasSameOfferScope(before: AnalysisTarget, after: AnalysisTarget | null) {
    return !!after?.input && before.owner === after.owner && before.engine === after.engine && before.key === after.key
  }
  // Keep admitted chips and their focus through selection-only edits. Any
  // owner, slots, pilot, client or availability change retires that offer.
  const offeredEffects = $derived(offered && hasSameOfferScope(offered.target, analysisTarget) ? offered.effects : [])
  $effect(() => {
    const target = analysisTarget
    if (!target?.input) { observed = null; offered = null; return }
    if (untrack(() => offered && !hasSameOfferScope(offered.target, target))) offered = null
    return observePlanAnalysis(target.engine, target.input, () => target === analysisTarget, state => {
      observed = { target, state }
      if (state.phase === 'ready') offered = { target, effects: state.result.boosterEffects ?? [] }
      else if (state.phase !== 'querying') offered = null
    })
  })
  function toggleSideEffect(owner: LoadoutPlan, item: LoadoutItem, id: number) {
    if (!active || editor.busy || editor.plan !== owner || !owner.items.includes(item)) return
    const entry = offeredEffects.find(effect => effect.item.slot === item.slot && effect.item.typeId === item.typeId)
    if (entry?.status !== 'available' || !entry.effects.some(effect => effect.effectId === id)) return
    const ids = new Set(item.enabledSideEffects)
    if (!ids.delete(id)) {
      if (ids.size >= 32) return
      ids.add(id)
    }
    if (ids.size) item.enabledSideEffects = [...ids].sort((a, b) => a - b)
    else delete item.enabledSideEffects
    editor.revokeQuitApproval()
  }
  async function runBoosterAction(phase: 'roll' | 'verify', target?: BoosterTarget) {
    const owner = editor, plan = owner.plan, client = rollEngine
    if (!plan || !canInstallHere() || owner.busy) return
    const input = rollInput, captured = $state.snapshot(plan)
    const receipt = captured.boosterReceipt
    if (phase === 'roll' ? !client.rollBoosters || !hasBoosters || !input
      : !client.verifyBoosterReceipt || !receipt) return
    if (target && !plan.items.some(item => item.kind === target.kind && item.slot === target.slot && item.typeId === target.typeId)) return
    const content = JSON.stringify(plan), hash = location.hash
    const baseline = owner.baseline, revision = owner.baseRevision, version = JSON.stringify(owner.sourceVersion)
    const operation = { owner, phase }
    const current = () => boosterOperation === operation && canInstallHere() && owner === editor &&
      plan === owner.plan && content === JSON.stringify(plan) && location.hash === hash && client === rollEngine &&
      owner.baseline === baseline && owner.baseRevision === revision && JSON.stringify(owner.sourceVersion) === version
    const publish = (notice: { message: Message } | { verification: BoosterVerification }) => {
      if (owner.plan) boosterNotice = { plan: owner.plan, content: JSON.stringify(owner.plan), client, ...notice }
    }
    boosterOperation = operation
    boosterNotice = null
    owner.busy = true
    try {
      if (phase === 'verify') {
        const verification = await client.verifyBoosterReceipt!(receipt!, input)
        if (current()) publish({ verification })
        return
      }
      const result = await client.rollBoosters!(input!, target)
      if (!current()) return
      if (result.status !== 'rolled') {
        const message = result.reason === 'dataMismatch' ? { key: 'loadouts.rollDataChanged', params: {} } satisfies Message
          : result.reason === 'noBooster' ? { key: 'loadouts.rollEmpty', params: {} } satisfies Message
          : result.reason === 'planNotAdmitted' ? { key: 'loadouts.rollNotAdmitted', params: {} } satisfies Message
          : { key: 'loadouts.rollProjectionUnavailable', params: {} } satisfies Message
        publish({ message })
        return
      }
      const next = retainBoosterRoll(captured, result)
      if (!next) throw new Error('Invalid rolled draft')
      owner.plan = next
      owner.revokeQuitApproval()
      publish({ message: { key: 'loadouts.rollComplete', params: {} } satisfies Message })
    } catch (error) {
      if (current()) publish({ message: error instanceof HostClientError &&
        (error.code === -32601 || error.code === 'ENGINE_UNAVAILABLE')
        ? { key: 'loadouts.rollUnavailable', params: {} } satisfies Message
        : { key: 'loadouts.rollFailed', params: {} } satisfies Message })
    } finally {
      if (boosterOperation === operation) {
        boosterOperation = null
        owner.busy = false
      }
    }
  }
  let library = $state<LoadoutLibrary>({ version: 1, revision: 0, plans: [] })
  let blocked = $state<Message | null>(null)
  let status = $state<Message | null>(null)
  const storageFailed = { key: 'loadouts.storageFailed', params: {} } satisfies Message
  const navigation = $derived(planBrowserNavigation[workspace])
  let browser: { focusSearch(): void }
  let planSearch = $state('')
  let layout = $state<PlanLayout | null>(null)
  let layoutProblem = $state<Message | null>(null)
  // Document-local expansion only; search never overwrites it or storage.
  let openFolders = $state<string[]>([''])
  const invalidFolderName = { key: 'loadouts.folderInvalid', params: {} } satisfies Message
  const folderWriteFailed = { key: 'loadouts.folderWriteFailed', params: {} } satisfies Message
  let folderNotice = $state<Message | null>(null)
  let folderEdit = $state.raw<{ command: PlanFolderCommand; expected: PlanFolderEdit; anchor: string; initial: string } | null>(null)
  let folderInput = $state<HTMLInputElement>()
  let folderMenu: HTMLDivElement
  let folderMenuPath = $state('')
  let folderMenuAnchor: HTMLElement | undefined
  let folderMenuX = $state(0), folderMenuY = $state(0)
  const folderMenuPosition = $derived({ left: `${folderMenuX}px`, top: `${folderMenuY}px` })
  let folderRootButton: HTMLButtonElement
  let folderLibrary: HTMLElement
  const canOrganize = $derived(active && !editor.busy && !blocked && !layoutProblem)
  let names = $state<Record<number, CatalogItem>>({})
  let pilots = $state<GuiCharacter[]>([])
  let pilotProblem = $state<CharacterReadProblem | null>(null)
  let confirmDialog: HTMLDialogElement
  let actionsMenu: HTMLDivElement
  let moreButton = $state<HTMLButtonElement>()
  let nameInput = $state<HTMLInputElement>()
  let renameButton = $state<HTMLButtonElement>()
  let name = $state('')
  let naming = $state.raw<{ owner: typeof editor; edit: PlanNameEdit; hash: string } | null>(null)
  let newButton: HTMLButtonElement
  let actionsOpen = $state(false)
  let actionsX = $state(8), actionsY = $state(8)
  const actionsPosition = $derived({ left: `${actionsX}px`, top: `${actionsY}px` })
  let rowMenu: HTMLDivElement
  type RowContext = { id: string; source: string; version: string | undefined; origin: HTMLButtonElement; route: string }
  let rowContext = $state.raw<RowContext | null>(null)
  let rowOpen = $state(false)
  let rowX = $state(8), rowY = $state(8)
  const rowPosition = $derived({ left: `${rowX}px`, top: `${rowY}px` })
  let mounted = false
  let planEditor: HTMLElement
  const itemDragType = 'application/x-newfitlab-plan-item'
  type ItemDrag = {
    source: PlanBrowserDragSource
    owner: typeof editor
    plan: LoadoutPlan | null
    contents: string
    hash: string
    token: string
  }
  let itemDrag = $state.raw<ItemDrag | null>(null)
  let pendingItemDrop: ItemDrag | null = null
  let clipboardBusy = $state(false)
  let pendingClipboard: object | null = null
  function liftConfirmation(node: HTMLDialogElement) {
    // Drafts outlive the editor's tab/modal. A confirmation must not inherit a
    // hidden ancestor or a closed dialog when navigation asks about that draft.
    document.body.append(node)
    return { destroy: () => node.remove() }
  }
  let confirmation = $state<Message>({ key: 'loadouts.discardPrompt', params: {} })
  let answer: ((value: boolean) => void) | null = null
  const dirty = $derived(editor.dirty)
  const hasSavedVersion = $derived(editor.baseline !== '')
  const planTree = $derived(projectPlanTree(library.plans, layout, planSearch))
  const filteringPlans = $derived(!!planSearch.trim())
  const planRanks = $derived(planOrderRanks(layout))
  const canDrag = $derived(canOrganize && !filteringPlans && !folderEdit && !naming && !clipboardBusy && !itemDrag)
  let dragOrigin: PlanDragOrigin | null = null
  let dragOwner: typeof editor | undefined
  let previewMove: ReturnType<typeof planRelocator> | undefined
  let hold = $state<{ x: number; y: number; progress: number } | null>(null)
  let dropLine = $state<{ left: number; top: number; width: number } | null>(null)
  const pixels = (value: number) => value + 'px'
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }
  let workspaceFrame: HTMLElement
  let libraryHead: HTMLElement
  let libraryBody: HTMLElement
  let bodyHidden = $state(false)
  let preferred = $state.raw<WorkspaceSize>({ ...DEFAULT_PLAN_WORKSPACE_SIZE })
  let bounds = $state(workspaceSizeBounds(0, 0, 0))
  const displayed = $derived(bounds ? {
    width: clampWorkspaceSize(preferred.width, bounds.width),
    height: clampWorkspaceSize(preferred.height, bounds.height),
  } : preferred)
  let resizeDrag = $state.raw<{ axis: WorkspaceAxis; handle: HTMLElement; pointer: number; start: number; value: number } | null>(null)
  const resizeKeys = { width: ['ArrowLeft', 'ArrowRight'], height: ['ArrowUp', 'ArrowDown'] }
  const splitters = [
    { axis: 'height', orientation: 'horizontal', label: () => t('loadouts.resizeLibrary') },
    { axis: 'width', orientation: 'vertical', label: () => t('loadouts.resizeBrowser') },
  ] as const
  const pointerPosition = (axis: WorkspaceAxis, event: PointerEvent) => axis === 'width' ? event.clientX : event.clientY

  function measureWorkspace() {
    bounds = workspaceSizeBounds(workspaceFrame.clientWidth, workspaceFrame.clientHeight, libraryHead.offsetHeight)
    bodyHidden = libraryBody.hidden
  }
  function resizeWorkspace(axis: WorkspaceAxis, value: number) {
    if (!bounds) return
    preferred = { ...preferred, [axis]: clampWorkspaceSize(value, bounds[axis]) }
  }
  function startResize(axis: WorkspaceAxis, event: PointerEvent & { currentTarget: HTMLElement }) {
    if (!active || !bounds || resizeDrag || event.button !== 0 || !event.isPrimary) return
    const handle = event.currentTarget
    event.preventDefault()
    handle.focus()
    handle.setPointerCapture(event.pointerId)
    resizeDrag = { axis, handle, pointer: event.pointerId, start: pointerPosition(axis, event), value: displayed[axis] }
  }
  function moveResize(event: PointerEvent) {
    const drag = resizeDrag
    if (drag?.pointer !== event.pointerId || !drag.handle.hasPointerCapture(event.pointerId)) return
    resizeWorkspace(drag.axis, drag.value + pointerPosition(drag.axis, event) - drag.start)
  }
  function releaseResize(event: PointerEvent) {
    const drag = resizeDrag
    if (drag?.pointer === event.pointerId && drag.handle.hasPointerCapture(event.pointerId)) drag.handle.releasePointerCapture(event.pointerId)
  }
  function finishResize() {
    const drag = resizeDrag
    if (!drag) return
    resizeDrag = null
    if (drag.handle.hasPointerCapture(drag.pointer)) drag.handle.releasePointerCapture(drag.pointer)
    writeWorkspaceSize(storage, preferred)
  }
  function resizeWithKey(axis: WorkspaceAxis, event: KeyboardEvent) {
    const [decrease, increase] = resizeKeys[axis]
    if (!active || !bounds || resizeDrag || event.isComposing || (event.key !== decrease && event.key !== increase)) return
    event.preventDefault()
    resizeWorkspace(axis, displayed[axis] + (event.key === increase ? 1 : -1) * (event.shiftKey ? 30 : 10))
    writeWorkspaceSize(storage, preferred)
  }
  function resetResize(axis: WorkspaceAxis) {
    if (!active || !bounds || resizeDrag) return
    preferred = { ...preferred, [axis]: DEFAULT_PLAN_WORKSPACE_SIZE[axis] }
    writeWorkspaceSize(storage, preferred)
  }
  $effect(() => {
    if (active) {
      preferred = readWorkspaceSize(storage)
      return finishResize
    }
  })

  function refreshPilots() {
    const read = readCharacters(storage)
    pilots = 'data' in read ? read.data.characters : []
    pilotProblem = 'data' in read ? null : read.status
  }
  $effect(() => { if (active) untrack(refreshPilots) })
  function choosePilot(event: Event, owner: LoadoutPlan) {
    const control = event.currentTarget as HTMLSelectElement, choice = control.value
    control.value = 'snapshot'
    if (!active || !control.isConnected || editor.busy || answer || editor.plan !== owner || choice === 'snapshot') return
    // The fitting dialog closes before its close event updates active.
    if (control.closest('dialog:not([open])')) return
    if ([...document.querySelectorAll('dialog[open]')].some(dialog => !dialog.contains(control))) return
    if (choice === 'untrained') {
      if (editor.setPilot(owner, { name: NO_SKILLS_NAME, profile: NO_SKILLS, untrained: true })) status = null
      return
    }
    const selected = pilots.find(person => 'roster:' + person.id === choice)
    // The visible choice and current saved roster must agree. A rename/profile
    // replacement while this control is open never changes the user's intent.
    const read = readCharacters(storage)
    const current = 'data' in read ? read.data.characters.find(person => person.id === selected?.id) : undefined
    if (!selected || !current || selected.name !== current.name || !sameDraftValue(selected.profile, current.profile)) {
      refreshPilots(); status = { key: 'loadouts.pilotChanged', params: {} } satisfies Message; return
    }
    if (editor.setPilot(owner, { name: current.name, profile: current.profile })) status = null
  }

  function refreshLayout() {
    const read = readPlanLayout(storage)
    layout = read.status === 'ok' ? read.data : null
    layoutProblem = read.status === 'corrupt' ? { key: 'loadouts.layoutCorrupt', params: {} } satisfies Message
      : read.status === 'unavailable' ? { key: 'loadouts.layoutUnavailable', params: {} } satisfies Message : null
  }
  function startLibraryDrag(source: PlanLayoutKey) {
    if (!canDrag || confirmDialog?.open || folderMenu?.matches(':popover-open') ||
        rowMenu?.matches(':popover-open') || actionsMenu?.matches(':popover-open')) return false
    dragOrigin = { source, layout: $state.snapshot(layout), library: $state.snapshot(library) }
    dragOwner = editor
    previewMove = planRelocator(dragOrigin.library.plans, dragOrigin.layout)
    return true
  }
  function validLibraryDrop(intent: PlanDropIntent) {
    return !!(dragOrigin && dragOwner === editor && canDrag && previewMove?.(dragOrigin.source, intent).status === 'saved')
  }
  function moveLibraryRow(intent: PlanDropIntent) {
    if (!dragOrigin || !validLibraryDrop(intent)) return
    const result = relocateSavedPlan(storage, dragOrigin, intent)
    if (result.status === 'saved') {
      const previous = dragOrigin.source
      const stillOpen = previous.startsWith('f:') && previous !== result.moved
        ? openFolders.map(path => remapPlanFolder(path, previous.slice(2), result.moved.slice(2))) : openFolders
      openFolders = [...new Set([...stillOpen, result.destination])]
      layout = result.data
      folderNotice = null
    } else if (result.status === 'conflict') {
      refreshLayout()
      folderNotice = { key: 'loadouts.conflict', params: {} }
    } else if (result.status !== 'unchanged') {
      folderNotice = result.status === 'invalid' ? invalidFolderName : folderWriteFailed
    }
  }
  const libraryDrag = {
    enabled: () => canDrag && !confirmDialog?.open,
    start: startLibraryDrag,
    validate: validLibraryDrop,
    commit: moveLibraryRow,
    hold: (value: typeof hold) => { hold = value },
    mark: (row: HTMLElement, intent: PlanDropIntent) => {
      if (intent.mode === 'inside') return
      const bounds = row.getBoundingClientRect()
      dropLine = { left: bounds.left, top: intent.mode === 'before' ? bounds.top : bounds.bottom, width: bounds.width }
    },
    clear: () => { dropLine = null },
    end: () => { dragOrigin = null; dragOwner = undefined; previewMove = undefined },
  }
  function toggleFolder(event: MouseEvent, path: string) {
    event.preventDefault()
    if (filteringPlans) return
    closeRowMenu(false)
    openFolders = openFolders.includes(path) ? openFolders.filter(open => open !== path) : [...openFolders, path]
  }
  function focusFolder(path: string) {
    const summary = Array.from(folderLibrary.querySelectorAll<HTMLElement>('summary[data-plan-folder]'))
      .find(node => node.dataset.planFolder === path)
    const anchor = summary ?? folderRootButton
    anchor?.focus({ preventScroll: true })
  }
  function openFolderMenu(event: MouseEvent | KeyboardEvent, target: string, anchor: HTMLElement) {
    if (!canOrganize || folderEdit) return
    event.preventDefault()
    event.stopPropagation()
    folderMenuPath = target
    folderMenuAnchor = anchor
    if (!folderMenu.matches(':popover-open')) folderMenu.showPopover()
    void positionFolderMenu(event, anchor)
  }
  async function positionFolderMenu(event: MouseEvent | KeyboardEvent, anchor: HTMLElement) {
    await tick()
    if (folderMenuAnchor !== anchor || !folderMenu?.matches(':popover-open')) return
    const rect = anchor.getBoundingClientRect()
    const pointer = event instanceof MouseEvent && (event.clientX !== 0 || event.clientY !== 0)
    folderMenuX = Math.max(8, Math.min(pointer ? event.clientX : rect.left, innerWidth - folderMenu.offsetWidth - 8))
    folderMenuY = Math.max(8, Math.min(pointer ? event.clientY : rect.bottom, innerHeight - folderMenu.offsetHeight - 8))
    folderMenu.querySelector('button')?.focus()
  }
  function folderContextKey(event: KeyboardEvent, path: string) {
    if (!event.isComposing && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      openFolderMenu(event, path, event.currentTarget as HTMLElement)
    }
  }
  function folderMenuKey(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      folderMenu.hidePopover()
      folderMenuAnchor?.focus()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = Array.from(folderMenu.querySelectorAll('button'))
    const index = buttons.findIndex(button => button === event.target)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
  async function beginFolderEdit(command: PlanFolderCommand) {
    if (folderMenu.matches(':popover-open')) folderMenu.hidePopover()
    if (!canOrganize || folderEdit) return
    const saved = readPlans(storage)
    if (saved.status !== 'ok') {
      folderNotice = folderWriteFailed
      focusFolder(command.kind === 'create' ? command.parent : command.source)
      return
    }
    const anchor = command.kind === 'create' ? command.parent : command.source
    const initial = command.kind === 'rename' ? anchor.slice(anchor.lastIndexOf('/') + 1) : ''
    const edit = { command, expected: { layout: $state.snapshot(layout), planRevision: saved.data.revision }, anchor, initial }
    folderNotice = null
    folderEdit = edit
    if (anchor && !openFolders.includes(anchor)) openFolders = [...openFolders, anchor]
    await tick()
    if (folderEdit !== edit || !canOrganize) return
    folderInput?.focus()
    folderInput?.select()
  }
  function finishFolderEdit(input: HTMLInputElement, commit: boolean, restoreFocus: boolean) {
    const edit = folderEdit
    if (!edit || input !== folderInput) return
    folderEdit = null
    let focus = edit.anchor
    if (commit && canOrganize && input.isConnected && !input.closest('dialog:not([open]), [hidden]')) {
      const result = editPlanFolder(storage, edit.expected, edit.command, input.value)
      switch (result.status) {
        case 'saved': {
          const command = edit.command
          const stillOpen = command.kind === 'rename'
            ? openFolders.map(path => remapPlanFolder(path, command.source, result.path)) : openFolders
          openFolders = [...new Set([...stillOpen, result.parent, result.path])]
          layout = result.data
          focus = result.path
          break
        }
        case 'unchanged': break
        case 'invalid': folderNotice = invalidFolderName; break
        case 'conflict':
          folderNotice = { key: 'loadouts.conflict', params: {} }
          refreshLayout()
          break
        default: folderNotice = folderWriteFailed
      }
    }
    if (restoreFocus) void tick().then(() => { if (active && !folderEdit) focusFolder(focus) })
  }
  $effect(() => {
    if (!canOrganize) {
      folderEdit = null
      if (folderMenu?.matches(':popover-open')) folderMenu.hidePopover()
    }
  })

  onMount(() => {
    mounted = true
    const sizeObserver = new ResizeObserver(measureWorkspace)
    sizeObserver.observe(workspaceFrame)
    sizeObserver.observe(libraryHead)
    const bodyObserver = new MutationObserver(measureWorkspace)
    bodyObserver.observe(libraryBody, { attributes: true, attributeFilter: ['hidden'] })
    measureWorkspace()
    const read = readPlans(storage)
    if (read.status === 'ok') {
      // Only initial entry into an idle, empty editor defaults to the first plan.
      // Reconciliation clearing a retained selection must not select a different ID.
      const first = !editor.plan && !editor.busy ? read.data.plans[0] : undefined
      refresh(read.data)
      if (first) select(first)
      else if (editor.plan) lookupNames(editor.plan)
    }
    else blocked = read.status === 'corrupt' ? { key: 'loadouts.libraryCorrupt', params: {} } satisfies Message
      : { key: 'loadouts.libraryUnavailable', params: {} } satisfies Message
    const navigate = (event: MouseEvent) => {
      if (route.current !== (workspace === 'characters' ? 'characters' : 'fitting')) return
      if ((!dirty && !editor.busy) || event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return
      const link = event.target.closest<HTMLAnchorElement>('a[href^="#"]')
      if (!link || link.hash === location.hash) return
      event.preventDefault()
      void guard().then(approved => {
        if (!approved || !editor.retireSession()) return
        clearDraft()
        location.hash = link.hash
      })
    }
    document.addEventListener('click', navigate, true)
    const events = new AbortController()
    const capture = { capture: true, signal: events.signal }
    window.addEventListener('dragend', () => { itemDrag = null }, capture)
    window.addEventListener('drop', event => {
      if (!(event.target instanceof Node && planEditor?.contains(event.target))) itemDrag = null
    }, capture)
    window.addEventListener('hashchange', cancelItemDrop, capture)
    window.addEventListener('blur', event => { if (event.target === window) cancelItemDrop() }, capture)
    window.addEventListener('keydown', event => { if (event.key === 'Escape') cancelItemDrop() }, capture)
    return () => {
      mounted = false
      pendingClipboard = null
      cancelItemDrop()
      answer?.(false)
      events.abort()
      sizeObserver.disconnect()
      bodyObserver.disconnect()
      document.removeEventListener('click', navigate, true)
    }
  })
  $effect(() => {
    if (!active || editor.busy || !editor.plan) closeActions(false)
  })
  $effect(() => {
    const current = naming
    if (current && (!active || editor.busy || current.owner !== editor || editor.plan !== current.edit.plan ||
      editor.plan.name !== current.edit.original)) naming = null
  })
  $effect(() => {
    const target = rowContext
    if (!active || editor.busy || !!blocked || (target && !library.plans.some(plan =>
      plan.id === target.id && JSON.stringify(plan) === target.source))) closeRowMenu(false)
  })
  $effect(() => {
    void active; void editor.busy; void workbench.catalogClient
    pendingClipboard = null
    clipboardBusy = false
  })
  $effect(() => {
    // Native-close Save can update the shared draft even if fitting consent
    // subsequently cancels. Refresh the mounted editor's clean library too.
    void editor.baseRevision
    if (active) untrack(() => {
      refreshLayout()
      if (dirty || editor.busy || !!blocked) return
      const read = readPlans(storage)
      if (read.status === 'ok') refresh(read.data)
      else blocked = read.status === 'corrupt' ? { key: 'loadouts.libraryCorrupt', params: {} } satisfies Message
        : { key: 'loadouts.libraryUnavailable', params: {} } satisfies Message
    })
  })
  const browserKinds: readonly BrowserKind[] = ['implant', 'booster']
  function browse(kind: BrowserKind, slot: number) {
    navigation.select(kind, slot)
    browser?.focusSearch()
  }
  function canInstallHere() {
    return mounted && active && planEditor?.isConnected && !planEditor.closest('dialog:not([open]), [hidden]') &&
      !confirmDialog?.open && !naming
  }
  function dragIsCurrent(drag: ItemDrag) {
    return canInstallHere() && drag.owner === editor && drag.plan === editor.plan &&
      drag.contents === JSON.stringify(editor.plan) && drag.hash === location.hash && drag.source.current()
  }
  $effect(() => {
    if (itemDrag && (editor.busy || !dragIsCurrent(itemDrag))) itemDrag = null
  })
  function cancelItemDrop() {
    itemDrag = null
    pendingItemDrop = null
  }
  function beginItemDrag(event: DragEvent, source: PlanBrowserDragSource) {
    if (!canInstallHere() || editor.busy || dragOrigin || !source.current() || !event.dataTransfer) {
      event.preventDefault()
      return
    }
    const token = crypto.randomUUID()
    event.dataTransfer.clearData()
    event.dataTransfer.setData(itemDragType, token)
    event.dataTransfer.effectAllowed = 'copy'
    itemDrag = { source, owner: editor, plan: editor.plan, contents: JSON.stringify(editor.plan), hash: location.hash, token }
  }
  function matchingDropSlot(kind: LoadoutSlot['kind'], slot: number) {
    const declared = itemDrag?.source.item.declaredSlot
    return declared?.kind === kind && declared.slot === slot
  }
  function canDropItem(drag: ItemDrag, event: DragEvent) {
    if (editor.busy || !dragIsCurrent(drag) || !event.dataTransfer?.types.includes(itemDragType) ||
      !(event.target instanceof Element)) return false
    const slot = event.target.closest<HTMLElement>('[data-plan-item-slot]')
    if (slot) {
      const declared = drag.source.item.declaredSlot
      return slot.dataset.planItemSlot === declared.kind + ':' + declared.slot
    }
    return !!event.target.closest('[data-plan-item-content]')
  }
  function overPlanItem(event: DragEvent) {
    if (!itemDrag || !canDropItem(itemDrag, event)) return
    event.preventDefault()
    event.dataTransfer!.dropEffect = 'copy'
  }
  function dropPlanItem(event: DragEvent) {
    const drag = itemDrag
    if (!drag) return
    itemDrag = null
    if (!canDropItem(drag, event) || event.dataTransfer!.getData(itemDragType) !== drag.token) return
    event.preventDefault()
    pendingItemDrop = drag
    void install(drag.source.item.typeId, drag)
  }
  function ask(message: Message) {
    confirmation = message; confirmDialog.showModal()
    return new Promise<boolean>(resolve => { answer = resolve })
  }
  function finish(value: boolean) { confirmDialog.close(); answer?.(value); answer = null }
  async function rename() {
    if (!active || editor.busy || !editor.plan || naming) return
    closeActions(false)
    const current = { owner: editor, edit: beginPlanName(editor.plan), hash: location.hash }
    name = current.edit.original; naming = current
    await tick()
    if (naming === current && active && !editor.busy && current.owner === editor && editor.plan === current.edit.plan) {
      nameInput?.focus(); nameInput?.select()
    }
  }
  async function finishName(current: NonNullable<typeof naming>, commit: boolean, restoreFocus = false) {
    if (naming !== current) return
    naming = null
    // Unmounting the fitting dialog can fire blur before the input is detached.
    if (location.hash !== current.hash) return
    if (active && !editor.busy && current.owner === editor && nameInput?.isConnected &&
      !nameInput.closest('[hidden], dialog:not([open])')) finishPlanName(current.edit, editor.plan, name, commit)
    await tick()
    if (restoreFocus && !naming && active && !editor.busy && location.hash === current.hash &&
      current.owner === editor && editor.plan === current.edit.plan) renameButton?.focus()
  }
  function closeActions(restoreFocus = true) {
    if (actionsMenu?.matches(':popover-open')) actionsMenu.hidePopover()
    if (restoreFocus) moreButton?.focus()
  }
  function openActions() {
    if (!active || editor.busy || !editor.plan || !moreButton) return
    actionsMenu.showPopover()
    const anchor = moreButton.getBoundingClientRect()
    actionsX = Math.max(8, Math.min(anchor.left, innerWidth - actionsMenu.offsetWidth - 8))
    actionsY = Math.max(8, Math.min(anchor.bottom + 4, innerHeight - actionsMenu.offsetHeight - 8))
    actionsMenu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }
  function actionsKey(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeActions() }
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const buttons = [...actionsMenu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      const index = buttons.indexOf(event.target as HTMLButtonElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
      buttons[next]?.focus()
    }
  }
  function focusRow(target: RowContext) {
    if (mounted && active && location.hash === target.route && target.origin.isConnected && target.origin.getClientRects().length) {
      target.origin.focus({ preventScroll: true })
    }
  }
  function closeRowMenu(restoreFocus = true) {
    const target = rowContext
    rowContext = null
    if (rowMenu?.matches(':popover-open')) rowMenu.hidePopover()
    if (restoreFocus && target) focusRow(target)
  }
  function openRowMenu(event: MouseEvent | KeyboardEvent, plan: LoadoutPlan) {
    event.preventDefault(); event.stopPropagation()
    if (!clipboardScope(event.target) || !!blocked) return
    closeActions(false)
    const origin = event.currentTarget as HTMLButtonElement, bounds = origin.getBoundingClientRect()
    rowContext = { id: plan.id, source: JSON.stringify(plan),
      version: JSON.stringify(planVersion(library, plan.id)), origin, route: location.hash }
    rowMenu.showPopover()
    const pointer = event instanceof MouseEvent && (event.clientX !== 0 || event.clientY !== 0)
    const x = pointer ? event.clientX : bounds.left
    const y = pointer ? event.clientY : bounds.bottom
    rowX = Math.max(8, Math.min(x, innerWidth - rowMenu.offsetWidth - 8))
    rowY = Math.max(8, Math.min(y, innerHeight - rowMenu.offsetHeight - 8))
    rowMenu.querySelector('button')?.focus()
  }
  function rowKeys(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRowMenu() }
    else if (event.key === 'Tab') closeRowMenu()
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const buttons = [...rowMenu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      const index = buttons.indexOf(event.target as HTMLButtonElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
      buttons[next]?.focus()
    }
  }
  function rowKeyUp(event: KeyboardEvent) {
    // Windows Chromium can dispatch another contextmenu on release after
    // keydown opens the popover and moves focus to the first menu item.
    if (!event.isComposing && event.key === 'ContextMenu' && rowMenu.matches(':popover-open')) {
      event.preventDefault()
    }
  }
  async function createCopy() {
    const target = rowContext, owner = editor, requested = editor.plan
    const serialized = JSON.stringify(requested)
    const baseline = editor.baseline, revision = editor.baseRevision, version = JSON.stringify(editor.sourceVersion)
    closeRowMenu(false)
    if (!target || !active || editor.busy || !!blocked || confirmDialog?.open) return
    if (!await guard()) { focusRow(target); return }
    // Consent belongs to this owner and exact draft, not a later native-close,
    // route, or other editor operation. No shared saved records are modified.
    if (!mounted || !active || editor !== owner || editor.busy || !!blocked || location.hash !== target.route ||
      !target.origin.isConnected || !target.origin.getClientRects().length || editor.plan !== requested ||
      JSON.stringify(editor.plan) !== serialized || editor.baseline !== baseline || editor.baseRevision !== revision ||
      JSON.stringify(editor.sourceVersion) !== version) return
    const read = readPlans(storage)
    if (read.status !== 'ok') {
      blocked = read.status === 'corrupt' ? { key: 'loadouts.libraryCorrupt', params: {} }
        : { key: 'loadouts.libraryUnavailable', params: {} }
      focusRow(target); return
    }
    const source = read.data.plans.find(plan => plan.id === target.id)
    if (!source || JSON.stringify(source) !== target.source || JSON.stringify(planVersion(read.data, source.id)) !== target.version) {
      status = { key: 'loadouts.conflict', params: {} }; focusRow(target); return
    }
    const drafts = Object.values(loadoutDrafts).flatMap(draft => draft.plan ? [$state.snapshot(draft.plan)] : [])
    const copy = copyPlan(source, [...read.data.plans, ...drafts], t('library.copySuffix'))
    if (!copy) { status = { key: 'loadouts.copyUnavailable', params: {} } satisfies Message; focusRow(target); return }
    const message: Message = { key: 'loadouts.copyUnsaved', params: {} }
    if (!await adoptUnsavedCopy(read.data, copy, target.route, message)) focusRow(target)
  }
  async function adoptUnsavedCopy(data: LoadoutLibrary, copy: LoadoutPlan, route: string, message: Message) {
    if (dirty && !editor.retireSession()) return false
    const owner = editor
    library = data
    select(copy, false); editor.revokeQuitApproval()
    status = message
    const selected = editor.plan
    await tick()
    if (mounted && active && !editor.busy && editor === owner && editor.plan === selected &&
      location.hash === route && renameButton?.isConnected &&
      !renameButton.closest('[hidden], dialog:not([open])')) renameButton.focus()
    return true
  }
  function clipboardScope(target: EventTarget | null) {
    return planClipboardScope(folderLibrary, target, active, editor.busy)
  }
  function copyEvent(event: ClipboardEvent) {
    if (!clipboardScope(event.target) || clipboardBusy || !!blocked || !event.clipboardData || !editor.plan) return
    const raw = encodePlanClipboard($state.snapshot(editor.plan))
    if (!raw) { status = { key: 'loadouts.clipboardUnavailable', params: {} } satisfies Message; return }
    try {
      event.clipboardData.setData('text/plain', raw)
      event.preventDefault()
      status = { key: 'loadouts.clipboardCopied', params: {} } satisfies Message
    } catch { status = { key: 'loadouts.clipboardWriteFailed', params: {} } satisfies Message }
  }
  function pasteEvent(event: ClipboardEvent) {
    const origin = event.target
    if (!(origin instanceof HTMLElement) || !clipboardScope(origin) || clipboardBusy || !!blocked || !event.clipboardData) return
    event.preventDefault()
    try {
      const raw = event.clipboardData.getData('text/plain')
      void pasteClipboard(async () => raw, origin)
    } catch { status = { key: 'loadouts.clipboardReadFailed', params: {} } satisfies Message }
  }
  function clipboardRequest(origin: HTMLElement) {
    const owner = editor, plan = editor.plan, content = JSON.stringify(plan)
    const baseline = editor.baseline, revision = editor.baseRevision, version = JSON.stringify(editor.sourceVersion)
    const client = workbench.catalogClient, route = location.hash, request = {}
    const sameOwner = () => mounted && editor === owner && editor.plan === plan && JSON.stringify(editor.plan) === content &&
      editor.baseline === baseline && editor.baseRevision === revision && JSON.stringify(editor.sourceVersion) === version &&
      workbench.catalogClient === client && location.hash === route && clipboardScope(origin)
    pendingClipboard = request
    clipboardBusy = true
    return {
      client, route,
      current: () => pendingClipboard === request && !blocked && sameOwner(),
      finish(restoreFocus: boolean) {
        if (pendingClipboard !== request) return
        pendingClipboard = null
        clipboardBusy = false
        if (restoreFocus) void tick().then(() => {
          if (!pendingClipboard && sameOwner()) origin.focus({ preventScroll: true })
        })
      },
    }
  }
  async function copySaved() {
    const target = rowContext
    closeRowMenu(false)
    if (!target || !clipboardScope(target.origin) || clipboardBusy || !!blocked || location.hash !== target.route) return
    const read = readPlans(storage)
    if (read.status !== 'ok') {
      blocked = { key: read.status === 'corrupt' ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable', params: {} }
      focusRow(target); return
    }
    const source = read.data.plans.find(plan => plan.id === target.id)
    if (!source || JSON.stringify(source) !== target.source || JSON.stringify(planVersion(read.data, source.id)) !== target.version) {
      status = { key: 'loadouts.conflict', params: {} }; focusRow(target); return
    }
    const raw = encodePlanClipboard(source)
    if (!raw) { status = { key: 'loadouts.clipboardUnavailable', params: {} } satisfies Message; focusRow(target); return }
    const request = clipboardRequest(target.origin)
    try {
      await navigator.clipboard.writeText(raw)
      if (request.current()) status = { key: 'loadouts.clipboardCopied', params: {} } satisfies Message
    } catch {
      if (request.current()) status = { key: 'loadouts.clipboardWriteFailed', params: {} } satisfies Message
    } finally { request.finish(request.current()) }
  }
  function pasteSaved() {
    const target = rowContext
    closeRowMenu(false)
    if (target?.route === location.hash) void pasteClipboard(() => navigator.clipboard.readText(), target.origin)
  }
  async function pasteClipboard(readText: () => Promise<string>, origin: HTMLElement) {
    if (!clipboardScope(origin) || clipboardBusy || !!blocked) return
    const request = clipboardRequest(origin)
    let restoreFocus = false
    try {
      let raw: string
      try { raw = await readText() }
      catch {
        if (request.current()) {
          status = { key: 'loadouts.clipboardReadFailed', params: {} } satisfies Message
          restoreFocus = true
        }
        return
      }
      if (!request.current()) return
      const result = await admitPlanClipboard(raw, request.client)
      if (!request.current()) return
      if (result.status !== 'available') {
        status = result.status === 'invalid' ? { key: 'loadouts.clipboardInvalid', params: {} } satisfies Message
          : { key: 'loadouts.clipboardUnavailable', params: {} } satisfies Message
        restoreFocus = true; return
      }
      if (!await guard()) { restoreFocus = request.current(); return }
      if (!request.current()) return
      const read = readPlans(storage)
      if (read.status !== 'ok') {
        blocked = { key: read.status === 'corrupt' ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable', params: {} }
        restoreFocus = true; return
      }
      const drafts = Object.values(loadoutDrafts).flatMap(draft => draft.plan ? [$state.snapshot(draft.plan)] : [])
      const copy = pastedPlan(result.value, [...read.data.plans, ...drafts])
      if (!copy) { status = { key: 'loadouts.clipboardInvalid', params: {} } satisfies Message; restoreFocus = true; return }
      restoreFocus = !await adoptUnsavedCopy(read.data, copy, request.route, { key: 'loadouts.clipboardUnsaved', params: {} } satisfies Message)
    } finally { request.finish(restoreFocus) }
  }
  async function rollback() {
    closeActions(false)
    if (editor.busy || !editor.plan || !dirty) return
    const saved = hasSavedVersion, selectedId = editor.plan.id, requested = JSON.stringify(editor.plan)
    if (!await ask(saved ? { key: 'loadouts.restorePrompt', params: { name: editor.plan.name } } satisfies Message
      : { key: 'loadouts.discardPrompt', params: {} } satisfies Message)) { moreButton?.focus(); return }
    // Consent belongs only to the draft shown in that confirmation, including
    // when another lifecycle (such as native-close consent) updates the editor.
    if (editor.busy || !dirty || JSON.stringify(editor.plan) !== requested) { moreButton?.focus(); return }
    // Restore the saved library member, never the installed fitting. A newer
    // library is read-only here; an unreadable original leaves the draft intact.
    if (saved) {
      const read = readPlans(storage)
      if (read.status !== 'ok') {
        blocked = read.status === 'corrupt' ? { key: 'loadouts.libraryCorrupt', params: {} }
          : { key: 'loadouts.libraryUnavailable', params: {} }
        moreButton?.focus(); return
      }
      if (!editor.retireSession()) { moreButton?.focus(); return }
      library = read.data; blocked = null
      const plan = read.data.plans.find(plan => plan.id === selectedId)
      if (plan) { select(plan); status = { key: 'loadouts.restored', params: {} } satisfies Message }
      else { clearDraft(); status = { key: 'loadouts.deleted', params: {} } satisfies Message }
    } else {
      if (!editor.retireSession()) { moreButton?.focus(); return }
      clearDraft(); status = { key: 'loadouts.discarded', params: {} } satisfies Message
    }
    await tick()
    if (editor.plan) renameButton?.focus()
    else newButton?.focus()
  }
  async function guard() {
    if (editor.busy || answer) return false
    if (!dirty) return true
    const owner = editor, plan = editor.plan, requested = JSON.stringify(plan), hash = location.hash
    const baseline = editor.baseline, revision = editor.baseRevision, version = JSON.stringify(editor.sourceVersion)
    return await ask({ key: 'loadouts.discardPrompt', params: {} } satisfies Message) && mounted && location.hash === hash &&
      editor === owner && editor.plan === plan && !editor.busy && JSON.stringify(editor.plan) === requested &&
      editor.baseline === baseline && editor.baseRevision === revision && JSON.stringify(editor.sourceVersion) === version
  }
  function clearDraft() {
    naming = null
    editor.plan = null; editor.baseline = ''; editor.baseRevision = null; editor.sourceVersion = undefined; editor.revokeQuitApproval()
  }
  function refresh(data: LoadoutLibrary) {
    library = data
    // A clean selection follows the same saved ID, including deletion. Dirty
    // session drafts keep their original revision even across component unmount.
    if (!dirty && !editor.busy && editor.plan) {
      const current = data.plans.find(plan => plan.id === editor.plan!.id)
      if (current) {
        if (JSON.stringify(current) !== editor.baseline) select(current)
        // A same-content refresh must not erase the just-acknowledged Save
        // message. The clean editor can adopt the freshly read library revision.
        else {
          editor.baseRevision = data.revision
          editor.sourceVersion = planVersion(data, current.id)
        }
      }
      else { clearDraft(); status = null }
    }
  }
  function select(plan: LoadoutPlan, saved = true) {
    naming = null
    editor.plan = structuredClone($state.snapshot(plan)); editor.baseline = saved ? JSON.stringify(plan) : ''
    editor.baseRevision = library.revision; status = null
    editor.sourceVersion = saved ? planVersion(library, plan.id) : undefined
    editor.revokeQuitApproval()
    lookupNames(plan)
  }
  function lookupNames(plan: LoadoutPlan) {
    // Name lookups are presentation only. Missing names retain the exact type ID.
    for (const item of plan.items) if (!names[item.typeId]) {
      void workbench.catalogClient.type(item.typeId).then(result => {
        if (result.status === 'available') names[item.typeId] = result.value
      }).catch(() => {})
    }
  }
  async function choose(plan: LoadoutPlan) {
    if (await guard() && (!dirty || editor.retireSession())) select(plan)
  }
  async function create() {
    if (!active || !await guard() || !active || editor.busy) return
    if (dirty && !editor.retireSession()) return
    select({ id: crypto.randomUUID(), name: t('loadouts.new'), items: [] }, false)
    await rename()
  }
  async function useCurrent() {
    if (workbench.fitting.share) { status = { key: 'fitting.importImmutable', params: {} } satisfies Message; return }
    if (!await guard()) return
    editor.busy = true; status = null
    const input = structuredClone($state.snapshot(workbench.input)), client = workbench.catalogClient
    try {
      const plan = await planFromInput(input, client, t('loadouts.draft'))
      if (!dirty || editor.retireSession()) select(plan, false)
    }
    catch (error) { status = fittingFailure(error) }
    finally { editor.busy = false }
  }
  async function install(typeId: number, drop?: ItemDrag) {
    if (editor.busy) return
    const owner = editor, plan = owner.plan, client = workbench.catalogClient
    const hash = location.hash, contents = JSON.stringify(plan), revision = library.revision
    const current = plan ? $state.snapshot(plan) : { id: crypto.randomUUID(), name: t('loadouts.new'), items: [] }
    const stillCurrent = () => drop ? pendingItemDrop === drop && dragIsCurrent(drop)
      : canInstallHere() && owner === editor && owner.plan === plan && JSON.stringify(plan) === contents &&
        workbench.catalogClient === client && location.hash === hash
    owner.busy = true
    status = null
    try {
      const next = await installPlanItem(current, client, typeId, drop?.source.item.declaredSlot)
      if (!stillCurrent() || next === current) return
      if (!plan) owner.baseRevision = revision
      owner.plan = next
    } catch (error) {
      if (stillCurrent()) status = fittingFailure(error)
    } finally {
      if (pendingItemDrop === drop) pendingItemDrop = null
      owner.busy = false
    }
  }
  async function installSet(set: ImplantSet, fill: boolean, sourceIsCurrent: () => boolean) {
    if (editor.busy || !canInstallHere() || !sourceIsCurrent() || !implantSetChanges(editor.plan?.items ?? [], set, fill).length) return
    const owner = editor, plan = owner.plan, client = workbench.catalogClient
    const contents = JSON.stringify(plan), baseline = owner.baseline, baseRevision = owner.baseRevision
    const sourceVersion = JSON.stringify(owner.sourceVersion), revision = library.revision
    const current = plan ? $state.snapshot(plan) : { id: crypto.randomUUID(), name: t('loadouts.new'), items: [] }
    const stillCurrent = () => canInstallHere() && sourceIsCurrent() && owner === editor &&
      workbench.catalogClient === client && owner.plan === plan && JSON.stringify(plan) === contents &&
      owner.baseline === baseline && owner.baseRevision === baseRevision &&
      JSON.stringify(owner.sourceVersion) === sourceVersion && library.revision === revision
    owner.busy = true
    status = null
    try {
      const verified = await verifyImplantSet(client, set)
      if (!stillCurrent()) return
      const next = verified ? projectImplantSet(current, set, fill) : null
      if (!next) { status = { key: 'loadouts.setsUnavailable', params: {} }; return }
      if (!plan) owner.baseRevision = revision
      owner.plan = next
    } finally { owner.busy = false }
  }
  function persist(plans: LoadoutPlan[]) {
    if (blocked) return false
    const result = editor.commitSession(() => writePlans(storage, { ...$state.snapshot(library), revision: editor.baseRevision ?? library.revision }, plans))
    if (result.ok) { library = result.data; return true }
    status = result.reason === 'conflict' ? { key: 'loadouts.conflict', params: {} } satisfies Message
      : result.reason === 'session-failed' ? { key: 'loadouts.sessionFailed', params: {} } satisfies Message : storageFailed
    if (result.reason === 'corrupt' || result.reason === 'unavailable') blocked = result.reason === 'corrupt'
      ? { key: 'loadouts.libraryCorrupt', params: {} } satisfies Message : { key: 'loadouts.libraryUnavailable', params: {} } satisfies Message
    return false
  }
  function save() {
    if (blocked) return
    const result = editor.save(storage)
    if (result.ok) { library = result.data; status = { key: 'loadouts.saved', params: {} } satisfies Message }
    else status = result.reason === 'write-failed' ? storageFailed : { key: result.reason === 'conflict' ? 'loadouts.conflict' : result.reason === 'corrupt' ? 'loadouts.libraryCorrupt'
      : result.reason === 'unavailable' ? 'loadouts.libraryUnavailable' : result.reason === 'session-failed' ? 'loadouts.sessionFailed'
      : 'loadouts.invalid', params: {} }
  }
  async function saveAsNew() {
    closeActions(false)
    if (!active || editor.busy || !editor.plan || !!blocked) { moreButton?.focus(); return }
    let result: SessionCommitResult<SaveAsNewResult>
    try {
      const reserved = Object.values(loadoutDrafts).flatMap(draft => draft.plan ? [$state.snapshot(draft.plan)] : [])
      const source = $state.snapshot(editor.plan)
      result = editor.commitSession(() => savePlanAsNew(storage,
        { ...$state.snapshot(library), revision: editor.baseRevision ?? library.revision }, source, reserved))
    } catch { status = { key: 'loadouts.storageFailed', params: {} } satisfies Message; moreButton?.focus(); return }
    if (!result.ok) {
      status = result.reason === 'invalid' ? { key: 'loadouts.saveAsNewInvalid', params: {} } satisfies Message
        : result.reason === 'conflict' ? { key: 'loadouts.conflict', params: {} } satisfies Message
        : result.reason === 'session-failed' ? { key: 'loadouts.sessionFailed', params: {} } satisfies Message : storageFailed
      if (result.reason === 'corrupt' || result.reason === 'unavailable') blocked = result.reason === 'corrupt'
        ? { key: 'loadouts.libraryCorrupt', params: {} } : { key: 'loadouts.libraryUnavailable', params: {} }
      moreButton?.focus(); return
    }
    // No selection/baseline/revision/quit change before acknowledged storage.
    library = result.data; select(result.plan); editor.revokeQuitApproval()
    status = { key: 'loadouts.savedAsNew', params: { name: result.plan.name } } satisfies Message
    const owner = editor, selected = editor.plan
    await tick()
    if (active && !editor.busy && editor === owner && editor.plan === selected && renameButton?.isConnected) renameButton.focus()
  }
  async function removePlan() {
    if (!editor.plan || editor.busy || !await ask({ key: 'loadouts.deletePrompt', params: { name: editor.plan.name } } satisfies Message)) return
    if (persist($state.snapshot(library.plans).filter(p => p.id !== editor.plan!.id))) {
      clearDraft(); status = { key: 'loadouts.deleted', params: {} } satisfies Message
    }
  }
  async function apply() {
    if (!editor.plan || editor.busy) return
    editor.busy = true; status = null
    try {
      const applied = await workbench.applyLoadout($state.snapshot(editor.plan), {
        source: editor.baseline ? $state.snapshot(editor.sourceVersion) : undefined,
        customized: dirty,
      })
      if (applied) { status = { key: 'loadouts.applied', params: {} } satisfies Message; onapplied?.() }
      else status = 'kind' in workbench.message ? { key: 'loadouts.evaluationFailed', params: {} } satisfies Message : workbench.message
    } finally { editor.busy = false }
  }
</script>

{#snippet inlineFolderInput()}
  {#if folderEdit}
    <input class="plan-folder-input" bind:this={folderInput} value={folderEdit.initial} maxlength={PLAN_FOLDER_NAME_LIMIT}
      aria-label={folderEdit.command.kind === 'rename' ? t('characters.renameFolder') : t('characters.folderName')}
      placeholder={t('characters.folderName')}
      onblur={event => finishFolderEdit(event.currentTarget, true, false)}
      onkeydown={event => {
        if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return
        event.preventDefault()
        event.stopPropagation()
        finishFolderEdit(event.currentTarget, event.key === 'Enter', true)
      }} />
  {/if}
{/snippet}
{#snippet planRow(plan: LoadoutPlan)}
    {@const counts = planItemCounts(plan.items)}
    <button data-plan-id={plan.id} class:selected={editor.plan?.id === plan.id} aria-pressed={editor.plan?.id === plan.id}
      data-plan-drag-key={planRowKey(plan.id)} draggable={canDrag}
      aria-haspopup="menu" aria-expanded={rowOpen && rowContext?.origin.dataset.planId === plan.id}
      oncontextmenu={event => openRowMenu(event, plan)} onkeydown={event => {
        if (!event.isComposing && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) openRowMenu(event, plan)
      }}
      disabled={editor.busy} onclick={() => choose(plan)}>
      <span class="plan-entry-name" translate="no" title={plan.name}>{plan.name}</span>
      <small class="plan-entry-counts">{t('loadouts.itemCounts', counts)}</small>
    </button>
{/snippet}
{#snippet treeRows(folders: PlanFolder[], plans: LoadoutPlan[], depth: number)}
  {#each planTreeEntries(folders, plans, planRanks) as entry (entry.key)}
    {#if 'folder' in entry}
      {@render folderRow(entry.folder, depth)}
    {:else}
      {@render planRow(entry.plan)}
    {/if}
  {/each}
{/snippet}
{#snippet folderRow(folder: PlanFolder, depth: number)}
    <details class="plan-tree-group" data-folder-path={folder.path} open={filteringPlans || openFolders.includes(folder.path)}>
      <summary data-plan-folder={folder.path} aria-haspopup="menu" data-plan-drag-key={planFolderKey(folder.path)} draggable={canDrag}
        onclick={event => toggleFolder(event, folder.path)}
        oncontextmenu={event => openFolderMenu(event, folder.path, event.currentTarget)}
        onkeydown={event => folderContextKey(event, folder.path)}><span translate="no">{folder.name}</span></summary>
      {#if folderEdit?.anchor === folder.path}{@render inlineFolderInput()}{/if}
      <div class="plan-tree-children" class:deep={depth >= 4}>
        {@render treeRows(folder.folders, folder.plans, depth + 1)}
        {#if !folder.folders.length && !folder.plans.length}<span class="plan-tree-empty">{t('loadouts.emptyFolder')}</span>{/if}
      </div>
    </details>
{/snippet}

<div class="loadout-plans" bind:this={workspaceFrame} aria-busy={editor.busy}
  style:--plan-browser-width={pixels(displayed.width)} style:--plan-library-height={pixels(displayed.height)}>
  <aside bind:this={folderLibrary} class="plan-library" aria-label={t('characters.planLibrary')} oncopy={copyEvent} onpaste={pasteEvent}
    use:planLibraryDrag={libraryDrag}
    oncontextmenu={event => {
      if (event.target instanceof Element && !event.target.closest('button,input,summary,.plan-tree-group')) {
        openFolderMenu(event, '', folderRootButton)
      }
    }}>
    <div class="plan-library-head" bind:this={libraryHead}>
      <b>{t('characters.planLibrary')}</b>
      <div class="plan-library-actions">
        <button bind:this={newButton} disabled={editor.busy} onclick={create}>{t('loadouts.new')}</button>
        <button disabled={editor.busy || !!workbench.fitting.share} onclick={useCurrent}>{t('loadouts.useCurrent')}</button>
        <button bind:this={folderRootButton} disabled={!canOrganize} onclick={() => beginFolderEdit({ kind: 'create', parent: '' })}
          onkeydown={event => folderContextKey(event, '')}>{t('characters.newFolder')}</button>
        <button class="plan-paste" disabled={editor.busy || clipboardBusy || !!blocked}
          onclick={event => { void pasteClipboard(() => navigator.clipboard.readText(), event.currentTarget) }}>{t('loadouts.clipboardPaste')}</button>
      </div>
    </div>
    <div class="plan-library-body" id={workspaceId + '-library-body'} bind:this={libraryBody}>
      <input class="plan-search" aria-label={t('characters.searchPlans')} placeholder={t('characters.searchPlansPlaceholder')}
        bind:value={planSearch} oninput={() => closeRowMenu(false)} />
      {#if folderEdit?.anchor === ''}{@render inlineFolderInput()}{/if}
      {#key filteringPlans}
        <div class="plan-list">
          {#if planTree.ungrouped.length}
            <details class="plan-tree-group" data-folder-path="" open={filteringPlans || openFolders.includes('')}>
              <summary data-plan-drag-key="f:" onclick={event => toggleFolder(event, '')}>{t('loadouts.ungrouped')}</summary>
              <div class="plan-tree-children">{@render treeRows([], planTree.ungrouped, 0)}</div>
            </details>
          {/if}
          {@render treeRows(planTree.folders, [], 0)}
          {#if !filteringPlans && (planTree.ungrouped.length || planTree.folders.length)}
            <div class="plan-library-blank" data-plan-drag-blank aria-hidden="true"></div>
          {/if}
          {#if filteringPlans && !planTree.ungrouped.length && !planTree.folders.length}<p>{t('loadouts.noMatchingPlans')}</p>{/if}
        </div>
      {/key}
      {#if layoutProblem}<p role="alert">{renderMessage(layoutProblem)}</p>{/if}
      {#if folderNotice}<p class="plan-folder-notice" role="alert">{renderMessage(folderNotice)}</p>{/if}
      {#if blocked}<p role="alert">{renderMessage(blocked)}</p>{/if}
    </div>
    {#if canDrag && hold}
      <div class="plan-drag-hold" aria-hidden="true" style:left={pixels(hold.x + 14)} style:top={pixels(hold.y + 14)}
        class:ready={hold.progress === 1} style:--hold-progress={hold.progress}></div>
    {/if}
    {#if canDrag && dropLine}
      <div class="plan-drag-line" aria-hidden="true" style:left={pixels(dropLine.left)} style:top={pixels(dropLine.top)}
        style:width={pixels(dropLine.width)}></div>
    {/if}
  </aside>
  {#each splitters as { axis, orientation, label }}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (A window splitter is a focusable ARIA separator.) -->
    <div class="plan-splitter" data-axis={axis} data-dragging={resizeDrag?.axis === axis ? axis : undefined}
      hidden={!active || !bounds || (axis === 'height' && bodyHidden)}
      role="separator" tabindex="0" aria-orientation={orientation} aria-label={label()}
      aria-controls={workspaceId + (axis === 'height' ? '-library-body' : '-browser')}
      aria-valuemin={bounds?.[axis].min} aria-valuemax={bounds?.[axis].max} aria-valuenow={displayed[axis]}
      onpointerdown={event => startResize(axis, event)} onpointermove={moveResize}
      onpointerup={releaseResize} onpointercancel={releaseResize}
      onlostpointercapture={event => {
        if (resizeDrag?.pointer === event.pointerId && resizeDrag.handle === event.currentTarget) finishResize()
      }}
      onkeydown={event => resizeWithKey(axis, event)} ondblclick={() => resetResize(axis)}></div>
  {/each}
  <PlanItemBrowser id={workspaceId + '-browser'} bind:this={browser} {navigation} {active} busy={editor.busy} oninstall={install} onitemdrag={beginItemDrag}
    plan={editor.plan} {names} oninstallset={installSet}
    onnames={items => { for (const item of items) names[item.typeId] = item }} />
  <section class="plan-editor" bind:this={planEditor} aria-label={t('loadouts.name')} ondragover={overPlanItem} ondrop={dropPlanItem}>
    {#if editor.plan}
      {@const owner = editor.plan}
      <div class="plan-name-row">
        {#if naming}
          {@const current = naming}
          <input class="plan-name-input" bind:this={nameInput} aria-label={t('loadouts.name')} maxlength="80" bind:value={name} disabled={editor.busy}
            onblur={() => finishName(current, true)} onkeydown={event => {
              if (event.isComposing || event.keyCode === 229) return
              if (event.key === 'Enter' || event.key === 'Escape') {
                event.preventDefault(); event.stopPropagation()
                void finishName(current, event.key === 'Enter', true)
              }
            }} />
        {:else}
          <h2 translate="no"><button type="button" class="plan-name-heading" disabled={editor.busy} onclick={rename}>{editor.plan.name}</button></h2>
          <button type="button" class="edit-name-icon" disabled={editor.busy} bind:this={renameButton} aria-label={t('loadouts.editName')} title={t('loadouts.editName')} onclick={rename}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15Z" /></svg>
          </button>
        {/if}
      </div>
      {#if dirty}<small>{t('loadouts.draft')}</small>{/if}
      <div class="plan-meta" data-plan-item-content>
        {#key owner.id}
        <label>{t('loadouts.calculationPilot')}
          <select aria-label={t('loadouts.calculationPilot')} value="snapshot" disabled={editor.busy || !active || !validPlan(editor.plan)}
            onfocus={refreshPilots} onpointerdown={refreshPilots} onchange={event => choosePilot(event, owner)}>
            <option value="snapshot">{!owner.pilot ? t('loadouts.noCalculationPilot')
              : owner.pilot.untrained ? t('characters.none') : t('loadouts.retainedPilot', { name: owner.pilot.name })}</option>
            <option value="untrained">{t('characters.none')}</option>
            {#each pilots as person (person.id)}<option value={'roster:' + person.id}>{person.name}</option>{/each}
          </select>
        </label>
        {/key}
      </div>
      {#if pilotProblem}<p role="alert">{pilotProblem === 'corrupt' ? t('characters.libraryCorrupt') : t('characters.libraryUnavailable')}</p>{/if}
      <div class="installed-list" data-plan-item-content>{#each editor.plan.items as item (`${item.kind}:${item.slot}`)}
        <div class="installed" data-installed-type={item.typeId} data-plan-item-slot={item.kind + ':' + item.slot}
          class:drop-compatible={matchingDropSlot(item.kind, item.slot)}>
          <span><small>{item.kind === 'implant' ? t('loadouts.implant') : t('loadouts.booster')} · {t('loadouts.slot', { slot: item.slot })}</small>
            {#if names[item.typeId]}{language.official(names[item.typeId]!.names, names[item.typeId]!.englishName)}{/if}
            <small>{language.number(item.typeId, { useGrouping: false })}</small></span>
          <button aria-label={t('loadouts.remove', { typeId: item.typeId })} disabled={editor.busy} onclick={() => { if (editor.plan) editor.plan.items = editor.plan.items.filter(i => i.kind !== item.kind || i.slot !== item.slot) }}>×</button>
        </div>
        {#if item.kind === 'booster' && active}
          {#key item.typeId}
            <PlanBoosterEffects
              offer={offeredEffects.find(entry => entry.item.slot === item.slot && entry.item.typeId === item.typeId)}
              querying={!!analysisTarget?.input && (!analysisState || analysisState.phase === 'querying')}
              selected={item.enabledSideEffects ?? []} disabled={editor.busy}
              ontoggleeffect={id => toggleSideEffect(owner, item, id)} />
          {/key}
          {#if rollInput && rollEngine.rollBoosters}
            <button type="button" class="plan-roll-slot" disabled={editor.busy || !!naming}
              onclick={() => runBoosterAction('roll', { kind: 'booster', slot: item.slot, typeId: item.typeId })}>
              {t('loadouts.rollSlot', { slot: item.slot })}
            </button>
          {/if}
        {/if}
      {:else}<p>{t('loadouts.empty')}</p>{/each}</div>
      {#each browserKinds as kind}
        <div class="plan-section-head" data-plan-item-content>{kind === 'implant' ? t('loadouts.implant') : t('loadouts.booster')}</div>
        <div class:plan-boosters={kind === 'booster'} class="plan-slots" data-plan-item-content>
          {#each Array.from({ length: kind === 'implant' ? 10 : 3 }, (_, index) => index + 1) as slot}
            {#if !editor.plan.items.some(item => item.kind === kind && item.slot === slot)}
              <button class="plan-empty-slot" data-empty-kind={kind} data-empty-slot={slot}
                data-plan-item-slot={kind + ':' + slot} class:drop-compatible={matchingDropSlot(kind, slot)}
                aria-label={t('loadouts.chooseSlot', { kind: kind === 'implant' ? t('loadouts.implant') : t('loadouts.booster'), slot })}
                aria-pressed={navigation.kind === kind && navigation.slot === slot}
                onclick={() => browse(kind, slot)}>
                <small>{language.number(slot, { minimumIntegerDigits: 2, useGrouping: false })}</small><span class="plan-plus" aria-hidden="true">＋</span>
                <span>{t('loadouts.chooseKind', { kind: kind === 'implant' ? t('loadouts.implant') : t('loadouts.booster') })}</span>
              </button>
            {/if}
          {/each}
        </div>
      {/each}
      <div class="plan-actions">
        <button disabled={editor.busy || !!blocked || !validPlan(editor.plan)} onclick={save}>{t('characters.save')}</button>
        <button disabled={editor.busy || !!blocked || !library.plans.some(p => p.id === editor.plan?.id)} onclick={removePlan}>{t('loadouts.delete')}</button>
        <button disabled={editor.busy || !editor.plan.items.length} onclick={() => { if (editor.plan) editor.plan.items = [] }}>{t('loadouts.clear')}</button>
        <button disabled={editor.busy || !validPlan(editor.plan) || !!workbench.fitting.share || hasSelectedSideEffects(editor.plan)}
          onclick={apply}>{t('loadouts.apply')}</button>
        <button bind:this={moreButton} disabled={editor.busy} aria-haspopup="menu" aria-expanded={actionsOpen}
          aria-label={t('loadouts.moreActions')} onclick={openActions}>{t('loadouts.more')}</button>
      </div>
    {:else}<button type="button" class="plan-create-slot" data-plan-item-content disabled={editor.busy} onclick={create}>
      <span class="plan-create-plus" aria-hidden="true">＋</span><span class="plan-create-label">{t('loadouts.createPlan')}</span>
    </button>{/if}
    {#if active && editor.plan}
      <PlanAnalysisStatus pilot={editor.plan.pilot} supported={!!analysisTarget?.input} observation={analysisState} />
      {#if hasBoosters || editor.plan.boosterReceipt}
        <PlanBoosterRoll receipt={editor.plan.boosterReceipt} {hasBoosters}
          supported={!!rollEngine.rollBoosters} canRoll={!!rollInput} hasPilot={!!editor.plan.pilot}
          canVerify={!!rollEngine.verifyBoosterReceipt} disabled={editor.busy || !!naming}
          phase={boosterOperation?.phase} notice={currentBoosterNotice}
          onroll={() => runBoosterAction('roll')} onverify={() => runBoosterAction('verify')} />
      {/if}
      {#if hasSelectedSideEffects(editor.plan)}<p class="boundary">{t('loadouts.effectsFittingUnsupported')}</p>{/if}
    {/if}
    <p class="boundary" data-plan-item-content>{t('loadouts.basicBoundary')}</p>
    {#if workbench.fitting.share}<p>{t('fitting.importImmutable')}</p>{/if}
    {#if status}<p class="plan-action-status" role="status">{renderMessage(status)}</p>{/if}
    {#if editor.sessionNotice && editor.sessionNotice.key !== status?.key}
      <p class="plan-session-status" role="status">{renderMessage(editor.sessionNotice)}</p>
    {/if}
  </section>
</div>
<div class="plan-folder-menu" bind:this={folderMenu} popover="auto" role="menu" tabindex="-1"
  aria-label={t('loadouts.folderActions')} style:left={folderMenuPosition.left} style:top={folderMenuPosition.top} onkeydown={folderMenuKey}>
  {#if folderMenuPath}
    <button role="menuitem" onclick={() => beginFolderEdit({ kind: 'create', parent: folderMenuPath })}>{t('loadouts.newChildFolder')}</button>
    <button role="menuitem" onclick={() => beginFolderEdit({ kind: 'rename', source: folderMenuPath })}>{t('characters.renameFolder')}</button>
  {:else}
    <button role="menuitem" onclick={() => beginFolderEdit({ kind: 'create', parent: '' })}>{t('characters.newFolder')}</button>
  {/if}
</div>
<div class="plan-row-menu" bind:this={rowMenu} popover="auto" role="menu" tabindex="-1"
  aria-label={t('loadouts.savedActions')} style:left={rowPosition.left} style:top={rowPosition.top}
  ontoggle={() => { rowOpen = rowMenu.matches(':popover-open'); if (!rowOpen) rowContext = null }}
  onkeydown={rowKeys} onkeyup={rowKeyUp}>
  <button role="menuitem" disabled={editor.busy || !!blocked || !active} onclick={createCopy}>{t('loadouts.createCopy')}</button>
  <button role="menuitem" disabled={editor.busy || clipboardBusy || !!blocked || !active} onclick={copySaved}>{t('loadouts.clipboardCopy')}</button>
  <button role="menuitem" disabled={editor.busy || clipboardBusy || !!blocked || !active} onclick={pasteSaved}>{t('loadouts.clipboardPaste')}</button>
</div>
<div class="plan-actions-menu" bind:this={actionsMenu} popover="auto" role="menu" tabindex="-1"
  aria-label={t('loadouts.moreActions')} style:left={actionsPosition.left} style:top={actionsPosition.top}
  ontoggle={event => { actionsOpen = event.newState === 'open' }} onkeydown={actionsKey}>
  <button role="menuitem" disabled={editor.busy || !!blocked || !active} onclick={saveAsNew}>{t('loadouts.saveAsNew')}</button>
  {#if dirty}<button role="menuitem" onclick={rollback}>{hasSavedVersion ? t('loadouts.restoreSaved') : t('loadouts.discardUnsaved')}</button>{/if}
</div>
<dialog class="plan-confirm" use:liftConfirmation bind:this={confirmDialog} aria-label={t('characters.confirm')} oncancel={event => { event.preventDefault(); finish(false) }}>
  <p>{renderMessage(confirmation)}</p><button onclick={() => finish(true)}>{t('characters.confirm')}</button><button onclick={() => finish(false)}>{t('workbenchTitle.cancel')}</button>
</dialog>
<!-- Keep the floating entry after the menus so reverse tabbing returns to the More button. -->
<PlanBenefitFloat visible={active && !!editor.plan} />

<style>
  /* The active plan manager places the library above the two working panes (old style.css:542–559, 566–567). */
  .loadout-plans { position: relative; display: grid; grid-template-columns: var(--plan-browser-width) minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr);
    box-sizing: border-box; height: 100%; min-width: 0; min-height: 0; border: 1px solid var(--line); background: var(--panel); color: var(--text); }
  .plan-library { grid-column: 1 / -1; display: flex; flex-direction: column; min-width: 0; border-bottom: 1px solid var(--line); }
  .plan-library-head { box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; min-height: 50px; padding: 8px 12px; }
  .plan-library-head b { flex: 1 1 auto; min-width: 0; font-size: 12px; font-weight: 600; overflow-wrap: anywhere; }
  .plan-library-actions { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
  .plan-library-actions button { padding: 4px 10px; font-size: 11px; }
  .plan-library-body { box-sizing: border-box; display: flex; flex-direction: column; gap: 7px; height: var(--plan-library-height); padding: 0 12px 10px; overflow: auto; }
  .plan-library-body:global([hidden]), .plan-splitter[hidden] { display: none; }
  .plan-splitter { position: absolute; z-index: 2; touch-action: none; }
  .plan-splitter[data-axis=height] { grid-area: 2 / 1 / 3 / -1; inset: -4px 0 auto; height: 8px; cursor: row-resize; }
  .plan-splitter[data-axis=width] { grid-area: 2 / 2 / 3 / 3; inset: 0 auto 0 -4px; width: 8px; cursor: col-resize; }
  .plan-splitter:is(:hover, :focus-visible, [data-dragging]) { background: color-mix(in srgb, var(--accent) 35%, transparent); }
  :global(body:has(.plan-splitter[data-dragging=height]) *) { cursor: row-resize !important; user-select: none !important; }
  :global(body:has(.plan-splitter[data-dragging=width]) *) { cursor: col-resize !important; user-select: none !important; }
  .plan-library-body > .plan-search { width: 240px; max-width: 100%; flex-shrink: 0; margin: 0; font-size: 11px; }
  .plan-library-body > :is(.plan-folder-input, p) { flex-shrink: 0; margin: 0; }
  .loadout-plans > :global(.plan-browser) { grid-column: 1; grid-row: 2; }
  .loadout-plans > :global(.plan-browser .catalog-list:not(:empty)) { min-height: 4rem; }
  .plan-editor { grid-column: 2; grid-row: 2; min-width: 0; min-height: 0; padding: 12px; overflow: auto; }
  label { display: block; margin-bottom: 10px; }
  input { box-sizing: border-box; display: block; width: 100%; min-width: 0; margin: 8px 0; padding: 7px; background: var(--bg); border: 1px solid var(--line); color: var(--text); font: inherit; }
  button { white-space: normal; overflow-wrap: anywhere; }
  .plan-folder-input:focus-visible { outline: 1px solid var(--accent); outline-offset: 1px; }
  .plan-folder-notice { color: var(--danger); }
  .plan-list { flex: 1; min-height: 0; min-width: 0; overflow: auto; }
  .plan-list button { width: 100%; font-size: 11px; text-align: left; }
  .plan-library-blank { min-height: 12px; }
  .plan-library :global([data-plan-drag-key][draggable=true]) { cursor: grab; }
  .plan-drag-hold, .plan-drag-line { position: fixed; z-index: 3; pointer-events: none; }
  .plan-drag-hold { width: 20px; height: 20px; border-radius: 50%;
    background: conic-gradient(var(--accent) calc(var(--hold-progress) * 1turn), var(--line) 0); }
  .plan-drag-hold::after { content: ''; position: absolute; inset: 3px; border-radius: inherit; background: var(--bg); }
  .plan-drag-hold.ready::after { background: var(--row); }
  .plan-drag-line { border-top: 2px dashed var(--accent); }
  .plan-library :global([data-plan-drop-intent=inside]), .plan-library:global([data-plan-drop-intent=inside]) {
    outline: 2px solid var(--accent); outline-offset: -2px;
  }
  .plan-tree-group { margin: 0; min-width: 0; }
  .plan-tree-group > summary { padding: 7px 6px; border-radius: 4px; cursor: pointer; overflow-wrap: anywhere; }
  .plan-tree-group > summary::marker { color: var(--accent); }
  .plan-tree-group > summary:hover { background: var(--row); }
  .plan-tree-group > summary:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
  .plan-tree-children { border-inline-start: 1px solid var(--line); margin: 0 0 4px 5px; padding-inline-start: 8px; }
  .plan-tree-children.deep { margin-inline-start: 0; padding-inline-start: 2px; }
  .plan-tree-children > button { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 8px; min-width: 0; padding: 5px 9px; }
  .plan-entry-name { flex: 1 1 80px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .plan-entry-counts { flex: 0 1 auto; min-width: 0; max-width: 100%; }
  .plan-tree-empty { font-size: 11px; color: var(--muted); padding: 6px 8px; display: block; }
  .selected { border-color: var(--accent); }
  .plan-section-head { margin: 13px 0 9px; font-size: 12px; }
  .plan-slots { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
  .plan-boosters { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .plan-empty-slot { display: flex; align-items: center; min-width: 0; gap: 6px; padding: 6px; min-height: 34px; border: 1px solid var(--line); border-radius: 4px; background: var(--bg); color: var(--text); text-align: left; }
  .plan-empty-slot:hover { background: var(--row); }
  .plan-empty-slot[aria-pressed=true] { border-color: var(--accent); }
  .plan-empty-slot:focus-visible { outline: 1px solid var(--accent); outline-offset: 1px; }
  .plan-empty-slot > small { font: 10px monospace; color: var(--muted); }
  .plan-empty-slot > span:last-child { font-size: 11px; line-height: 1.45; }
  .plan-plus { flex-shrink: 0; color: var(--accent); font-size: 16px; line-height: 1; }
  @media (max-width: 650px) { .plan-slots { grid-template-columns: minmax(0, 1fr); } }
  small { display: block; font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
  p { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
  .boundary { color: var(--muted); }
  .plan-meta label { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; justify-items: start; }
  .plan-meta select { font: inherit; width: min(100%, 18rem); min-width: 0; background: var(--bg); color: var(--text);
    border: 1px solid var(--line); border-radius: 4px; padding: 6px 8px; }
  .installed { display: flex; align-items: center; justify-content: space-between; gap: 8px; border-bottom: 1px solid var(--line); padding: 9px 0; }
  :is(.plan-empty-slot, .installed).drop-compatible {
    border-color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, var(--bg));
  }
  .installed.drop-compatible { outline: 1px solid var(--accent); outline-offset: -1px; }
  .installed span { min-width: 0; overflow-wrap: anywhere; }
  .plan-actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  .plan-roll-slot { margin: 0 8px 6px; }
  /* Active old style.css:89-95,536,564; no toolbar/placement changes here. */
  .plan-name-row { display: flex; align-items: center; gap: 7px; min-height: 32px; min-width: 0; }
  .plan-name-row h2 { box-sizing: border-box; min-width: 0; margin: 0; font-size: 18px; font-weight: 600; overflow-wrap: anywhere; }
  .plan-name-heading { display: block; max-width: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: text; }
  .plan-name-heading:hover { background: transparent; }
  .edit-name-icon { box-sizing: border-box; display: grid; place-items: center; width: 25px; height: 25px; padding: 4px; border-color: transparent; color: var(--muted); font-size: 11px; flex-shrink: 0; }
  .edit-name-icon svg { width: 16px; height: 16px; }
  .edit-name-icon:hover { color: var(--accent); border-color: var(--line); }
  /* The later old plan-editor input rule (536) wins border/padding/radius. */
  .plan-name-input { box-sizing: border-box; font: inherit; font-size: 18px; min-width: 0; max-width: 100%; width: 340px; margin: 0; background: var(--bg); border: 1px solid var(--line); color: var(--text); padding: 8px; border-radius: 3px; }
  .plan-create-slot { box-sizing: border-box; width: 100%; min-width: 0; min-height: 132px; display: flex; align-items: center; justify-content: center; gap: 16px; padding: 20px 16px; border: 1px dashed var(--line); background: var(--panel); color: var(--text); font-size: 17px; text-align: start; }
  .plan-create-plus { flex: none; font-size: 32px; line-height: 1; color: var(--accent); }
  .plan-create-label { min-width: 0; overflow-wrap: anywhere; }
  .plan-create-slot:not(:disabled):hover, .plan-create-slot:focus-visible { border-color: var(--accent); background: var(--row); }
  .plan-create-slot:focus-visible { outline-offset: -3px; }
  :is(.plan-actions-menu, .plan-folder-menu, .plan-row-menu) { position: fixed; inset: auto; margin: 0; padding: 5px; width: 205px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; background: var(--panel); color: var(--text); border: 1px solid var(--line); box-shadow: 0 8px 28px var(--shadow); font-size: 12px; }
  .plan-row-menu { width: 240px; }
  :is(.plan-actions-menu, .plan-folder-menu, .plan-row-menu) > button { display: block; width: 100%; padding: 9px; border: 0; background: transparent; text-align: left; font-size: 12px; color: var(--text); white-space: normal; overflow-wrap: anywhere; }
  :is(.plan-actions-menu, .plan-folder-menu, .plan-row-menu) > button:is(:hover, :focus-visible) { background: var(--row); outline: 1px solid var(--accent); outline-offset: -1px; }
  dialog { max-width: min(480px, 90vw); border: 1px solid var(--accent); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--shadow); }
  @media (max-width: 500px) {
    .loadout-plans { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1.4fr) minmax(0, 1fr); }
    .plan-splitter[data-axis=width] { display: none; }
    .loadout-plans > :global(.plan-browser) { gap: 6px; }
    .plan-editor { grid-column: 1; grid-row: 3; }
  }
</style>
