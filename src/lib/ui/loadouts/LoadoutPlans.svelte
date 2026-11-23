<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import { language, t, renderMessage } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import type { CatalogItem } from '../../catalog/types'
  import { workbench, fittingFailure } from '../../workbench/store.svelte'
  import { installPlanItem, planFromInput, planVersion, readPlans, writePlans, validPlan,
    type LoadoutLibrary, type LoadoutPlan } from '../../loadouts/model'
  import { loadoutDrafts } from '../../loadouts/draft.svelte'
  import { copyPlan } from '../../loadouts/copy'
  import { savePlanAsNew, type SaveAsNewResult } from '../../loadouts/save-as-new'
  import { planItemCounts } from '../../loadouts/summary'
  import { projectPlanTree, readPlanLayout, type PlanLayout, type PlanFolder } from '../../loadouts/layout'

  let { active = true, onapplied, workspace = 'fitting' }: { active?: boolean; onapplied?: () => void; workspace?: keyof typeof loadoutDrafts } = $props()
  const editor = $derived(loadoutDrafts[workspace])
  let library = $state<LoadoutLibrary>({ version: 1, revision: 0, plans: [] })
  let blocked = $state<Message | null>(null)
  let status = $state<Message | null>(null)
  let search = $state('')
  let planSearch = $state('')
  let layout = $state<PlanLayout | null>(null)
  let layoutProblem = $state<Message | null>(null)
  // Document-local expansion only; search never overwrites it or storage.
  let openFolders = $state<string[]>([''])
  let items = $state<CatalogItem[]>([])
  let names = $state<Record<number, CatalogItem>>({})
  let searching = $state(false)
  let searchError = $state<Message | null>(null)
  let nextOffset = $state<number>()
  let controller: AbortController | undefined
  let confirmDialog: HTMLDialogElement
  let actionsMenu: HTMLDivElement
  let moreButton = $state<HTMLButtonElement>()
  let nameInput = $state<HTMLInputElement>()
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
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }

  function refreshLayout() {
    const read = readPlanLayout(storage)
    layout = read.status === 'ok' ? read.data : null
    layoutProblem = read.status === 'corrupt' ? { key: 'loadouts.layoutCorrupt', params: {} } satisfies Message
      : read.status === 'unavailable' ? { key: 'loadouts.layoutUnavailable', params: {} } satisfies Message : null
  }
  function toggleFolder(event: MouseEvent, path: string) {
    event.preventDefault()
    if (filteringPlans) return
    closeRowMenu(false)
    openFolders = openFolders.includes(path) ? openFolders.filter(open => open !== path) : [...openFolders, path]
  }

  onMount(() => {
    mounted = true
    const read = readPlans(storage)
    if (read.status === 'ok') {
      // Only initial entry into an idle, empty editor defaults to the first plan.
      // Reconciliation clearing a retained selection must not select a different ID.
      const first = !editor.plan && !editor.busy ? read.data.plans[0] : undefined
      refresh(read.data)
      if (first) select(first)
    }
    else blocked = read.status === 'corrupt' ? { key: 'loadouts.libraryCorrupt', params: {} } satisfies Message
      : { key: 'loadouts.libraryUnavailable', params: {} } satisfies Message
    const navigate = (event: MouseEvent) => {
      if ((!dirty && !editor.busy) || event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return
      const link = event.target.closest<HTMLAnchorElement>('a[href^="#"]')
      if (!link || link.hash === location.hash) return
      event.preventDefault()
      void guard().then(approved => { if (approved) { clearDraft(); location.hash = link.hash } })
    }
    document.addEventListener('click', navigate, true)
    return () => { mounted = false; controller?.abort(); answer?.(false); document.removeEventListener('click', navigate, true) }
  })
  $effect(() => {
    if (!active || editor.busy || !editor.plan) closeActions(false)
  })
  $effect(() => {
    const target = rowContext
    if (!active || editor.busy || blocked || (target && !library.plans.some(plan =>
      plan.id === target.id && JSON.stringify(plan) === target.source))) closeRowMenu(false)
  })
  $effect(() => {
    // Native-close Save can update the shared draft even if fitting consent
    // subsequently cancels. Refresh the mounted editor's clean library too.
    void editor.baseRevision
    if (active) untrack(() => {
      refreshLayout()
      if (dirty || editor.busy || blocked) return
      const read = readPlans(storage)
      if (read.status === 'ok') refresh(read.data)
      else blocked = read.status === 'corrupt' ? { key: 'loadouts.libraryCorrupt', params: {} } satisfies Message
        : { key: 'loadouts.libraryUnavailable', params: {} } satisfies Message
    })
  })
  $effect(() => {
    const query = search, enabled = active, client = workbench.catalogClient
    controller?.abort()
    if (!enabled || !client.loadout) { items = []; searching = false; return }
    const abort = new AbortController()
    controller = abort
    items = []; nextOffset = undefined; searchError = null; searching = true
    const timer = setTimeout(() => { void page(query, undefined, abort, client) }, 150)
    return () => { clearTimeout(timer); abort.abort() }
  })
  async function page(query: string, offset: number | undefined, abort: AbortController, client = workbench.catalogClient) {
    searching = true; searchError = null
    try {
      const result = await client.search({ query, filter: { path: ['Category 20'] }, offset, signal: abort.signal })
      if (abort.signal.aborted) return
      if (result.source !== 'engine' || result.unavailable) throw new Error('unavailable')
      items = offset === undefined ? result.items : [...items, ...result.items]
      nextOffset = result.nextOffset
      for (const item of result.items) names[item.typeId] = item
    } catch (error) {
      if (!abort.signal.aborted) searchError = fittingFailure(error)
    } finally { if (!abort.signal.aborted) searching = false }
  }
  function ask(message: Message) {
    confirmation = message; confirmDialog.showModal()
    return new Promise<boolean>(resolve => { answer = resolve })
  }
  function finish(value: boolean) { confirmDialog.close(); answer?.(value); answer = null }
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
    if (!active || editor.busy || blocked || confirmDialog?.open) return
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
      event.preventDefault(); rowMenu.querySelector('button')?.focus()
    }
  }
  async function createCopy() {
    const target = rowContext, owner = editor, requested = editor.plan
    const serialized = JSON.stringify(requested)
    const baseline = editor.baseline, revision = editor.baseRevision, version = JSON.stringify(editor.sourceVersion)
    closeRowMenu(false)
    if (!target || !active || editor.busy || blocked || confirmDialog?.open) return
    if (!await guard()) { focusRow(target); return }
    // Consent belongs to this owner and exact draft, not a later native-close,
    // route, or other editor operation. No shared saved records are modified.
    if (!mounted || !active || editor !== owner || editor.busy || blocked || location.hash !== target.route ||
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
    library = read.data
    select(copy, false); editor.revokeQuitApproval()
    status = { key: 'loadouts.copyUnsaved', params: {} } satisfies Message
    const selected = editor.plan
    await tick()
    if (mounted && active && !editor.busy && editor === owner && editor.plan === selected &&
      location.hash === target.route && nameInput?.isConnected) nameInput.focus()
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
      library = read.data; blocked = null
      const plan = read.data.plans.find(plan => plan.id === selectedId)
      if (plan) { select(plan); editor.revokeQuitApproval(); status = { key: 'loadouts.restored', params: {} } satisfies Message }
      else { clearDraft(); status = { key: 'loadouts.deleted', params: {} } satisfies Message }
    } else { clearDraft(); status = { key: 'loadouts.discarded', params: {} } satisfies Message }
    await tick()
    if (editor.plan) nameInput?.focus()
    else newButton?.focus()
  }
  async function guard() { return !editor.busy && (!dirty || await ask({ key: 'loadouts.discardPrompt', params: {} } satisfies Message)) }
  function clearDraft() {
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
    editor.plan = structuredClone($state.snapshot(plan)); editor.baseline = saved ? JSON.stringify(plan) : ''
    editor.baseRevision = library.revision; status = null
    editor.sourceVersion = saved ? planVersion(library, plan.id) : undefined
    // Name lookups are presentation only. Missing names retain the exact type ID.
    for (const item of plan.items) if (!names[item.typeId]) {
      void workbench.catalogClient.type(item.typeId).then(result => {
        if (result.status === 'available') names[item.typeId] = result.value
      }).catch(() => {})
    }
  }
  async function choose(plan: LoadoutPlan) { if (await guard()) select(plan) }
  async function create() {
    if (await guard()) select({ id: crypto.randomUUID(), name: t('loadouts.new'), items: [] }, false)
  }
  async function useCurrent() {
    if (workbench.fitting.share) { status = { key: 'fitting.importImmutable', params: {} } satisfies Message; return }
    if (!await guard()) return
    editor.busy = true; status = null
    const input = structuredClone($state.snapshot(workbench.input)), client = workbench.catalogClient
    try { select(await planFromInput(input, client, t('loadouts.draft')), false) }
    catch (error) { status = fittingFailure(error) }
    finally { editor.busy = false }
  }
  async function install(typeId: number) {
    if (editor.busy) return
    editor.busy = true; status = null
    if (!editor.plan) editor.baseRevision = library.revision
    const current = editor.plan ? structuredClone($state.snapshot(editor.plan)) : { id: crypto.randomUUID(), name: t('loadouts.new'), items: [] }
    try { editor.plan = await installPlanItem(current, workbench.catalogClient, typeId) }
    catch (error) { status = fittingFailure(error) }
    finally { editor.busy = false }
  }
  function persist(plans: LoadoutPlan[]) {
    if (blocked) return false
    const result = writePlans(storage, { ...$state.snapshot(library), revision: editor.baseRevision ?? library.revision }, plans)
    if (result.ok) { library = result.data; return true }
    status = result.reason === 'conflict' ? { key: 'loadouts.conflict', params: {} } satisfies Message
      : { key: 'loadouts.storageFailed', params: {} } satisfies Message
    if (result.reason === 'corrupt' || result.reason === 'unavailable') blocked = result.reason === 'corrupt'
      ? { key: 'loadouts.libraryCorrupt', params: {} } satisfies Message : { key: 'loadouts.libraryUnavailable', params: {} } satisfies Message
    return false
  }
  function save() {
    if (!editor.plan || editor.busy || !validPlan(editor.plan)) return
    const plan = structuredClone($state.snapshot(editor.plan)); plan.name = plan.name.trim()
    const plans = library.plans.some(p => p.id === plan.id) ? library.plans.map(p => p.id === plan.id ? plan : $state.snapshot(p)) : [...$state.snapshot(library.plans), plan]
    if (persist(plans)) { select(plan); status = { key: 'loadouts.saved', params: {} } satisfies Message }
  }
  async function saveAsNew() {
    closeActions(false)
    if (!active || editor.busy || !editor.plan || blocked) { moreButton?.focus(); return }
    let result: SaveAsNewResult
    try {
      const reserved = Object.values(loadoutDrafts).flatMap(draft => draft.plan ? [$state.snapshot(draft.plan)] : [])
      result = savePlanAsNew(storage, { ...$state.snapshot(library), revision: editor.baseRevision ?? library.revision },
        $state.snapshot(editor.plan), reserved)
    } catch { status = { key: 'loadouts.storageFailed', params: {} } satisfies Message; moreButton?.focus(); return }
    if (!result.ok) {
      status = result.reason === 'invalid' ? { key: 'loadouts.saveAsNewInvalid', params: {} } satisfies Message
        : result.reason === 'conflict' ? { key: 'loadouts.conflict', params: {} } satisfies Message
        : { key: 'loadouts.storageFailed', params: {} } satisfies Message
      if (result.reason === 'corrupt' || result.reason === 'unavailable') blocked = result.reason === 'corrupt'
        ? { key: 'loadouts.libraryCorrupt', params: {} } : { key: 'loadouts.libraryUnavailable', params: {} }
      moreButton?.focus(); return
    }
    // No selection/baseline/revision/quit change before acknowledged storage.
    library = result.data; select(result.plan); editor.revokeQuitApproval()
    status = { key: 'loadouts.savedAsNew', params: { name: result.plan.name } } satisfies Message
    const owner = editor, selected = editor.plan
    await tick()
    if (active && !editor.busy && editor === owner && editor.plan === selected && nameInput?.isConnected) nameInput.focus()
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

{#snippet planRows(plans: LoadoutPlan[])}
  {#each plans as plan (plan.id)}
    {@const counts = planItemCounts(plan.items)}
    <button data-plan-id={plan.id} class:selected={editor.plan?.id === plan.id} aria-pressed={editor.plan?.id === plan.id}
      aria-haspopup="menu" aria-expanded={rowOpen && rowContext?.origin.dataset.planId === plan.id}
      oncontextmenu={event => openRowMenu(event, plan)} onkeydown={event => {
        if (!event.isComposing && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) openRowMenu(event, plan)
      }}
      disabled={editor.busy} onclick={() => choose(plan)}>
      <span class="plan-entry-name" translate="no" title={plan.name}>{plan.name}</span>
      <small class="plan-entry-counts">{t('loadouts.itemCounts', counts)}</small>
    </button>
  {/each}
{/snippet}
{#snippet folderRows(folders: PlanFolder[], depth: number)}
  {#each folders as folder (folder.path)}
    <details class="plan-tree-group" data-folder-path={folder.path} open={filteringPlans || openFolders.includes(folder.path)}>
      <summary onclick={event => toggleFolder(event, folder.path)}><span translate="no">{folder.name}</span></summary>
      <div class="plan-tree-children" class:deep={depth >= 4}>
        {@render folderRows(folder.folders, depth + 1)}
        {@render planRows(folder.plans)}
        {#if !folder.folders.length && !folder.plans.length}<span class="plan-tree-empty">{t('loadouts.emptyFolder')}</span>{/if}
      </div>
    </details>
  {/each}
{/snippet}

<div class="loadout-plans" aria-busy={editor.busy}>
  <aside class="plan-library" aria-label={t('characters.planLibrary')}>
    <b>{t('characters.planLibrary')}</b>
    <input aria-label={t('characters.searchPlans')} placeholder={t('characters.searchPlansPlaceholder')} bind:value={planSearch}
      oninput={() => closeRowMenu(false)} />
    <button bind:this={newButton} disabled={editor.busy} onclick={create}>{t('loadouts.new')}</button>
    <button disabled={editor.busy || !!workbench.fitting.share} onclick={useCurrent}>{t('loadouts.useCurrent')}</button>
    {#key filteringPlans}
      <div class="plan-list">
        {#if planTree.ungrouped.length}
          <details class="plan-tree-group" data-folder-path="" open={filteringPlans || openFolders.includes('')}>
            <summary onclick={event => toggleFolder(event, '')}>{t('loadouts.ungrouped')}</summary>
            <div class="plan-tree-children">{@render planRows(planTree.ungrouped)}</div>
          </details>
        {/if}
        {@render folderRows(planTree.folders, 0)}
        {#if filteringPlans && !planTree.ungrouped.length && !planTree.folders.length}<p>{t('loadouts.noMatchingPlans')}</p>{/if}
      </div>
    {/key}
    {#if layoutProblem}<p role="alert">{renderMessage(layoutProblem)}</p>{/if}
    {#if blocked}<p role="alert">{renderMessage(blocked)}</p>{/if}
  </aside>
  <section class="plan-browser" aria-label={t('workbenchTitle.implants')}>
    <b>{t('workbenchTitle.implants')}</b>
    <input aria-label={t('loadouts.searchItems')} placeholder={t('loadouts.searchItems')} bind:value={search} disabled={!workbench.catalogClient.loadout} />
    {#if !workbench.catalogClient.loadout}<p>{t('characters.plansCatalogUnavailable')}</p>{/if}
    {#if searchError}<p role="alert">{renderMessage(searchError)}</p>{/if}
    <div class="catalog-list">{#each items as item (item.typeId)}
      <button disabled={editor.busy} data-type-id={item.typeId} onclick={() => install(item.typeId)}><span>{language.official(item.names, item.englishName)}</span><small>{language.number(item.typeId, { useGrouping: false })}</small></button>
    {/each}</div>
    {#if searching}<p role="status">{t('catalog.loading')}</p>
    {:else if nextOffset !== undefined}<button onclick={() => controller && page(search, nextOffset, controller)}>{t('catalog.loadMore')}</button>
    {:else if !items.length && workbench.catalogClient.loadout && !searchError}<p>{t('catalog.noMatches')}</p>{/if}
  </section>
  <section class="plan-editor" aria-label={t('loadouts.name')}>
    {#if editor.plan}
      <label>{t('loadouts.name')}<input bind:this={nameInput} maxlength="80" bind:value={editor.plan.name} disabled={editor.busy} /></label>
      {#if dirty}<small>{t('loadouts.draft')}</small>{/if}
      <div class="installed-list">{#each editor.plan.items as item (`${item.kind}:${item.slot}`)}
        <div class="installed" data-installed-type={item.typeId}>
          <span><small>{item.kind === 'implant' ? t('loadouts.implant') : t('loadouts.booster')} · {t('loadouts.slot', { slot: item.slot })}</small>
            {#if names[item.typeId]}{language.official(names[item.typeId]!.names, names[item.typeId]!.englishName)}{/if}
            <small>{language.number(item.typeId, { useGrouping: false })}</small></span>
          <button aria-label={t('loadouts.remove', { typeId: item.typeId })} disabled={editor.busy} onclick={() => { if (editor.plan) editor.plan.items = editor.plan.items.filter(i => i.kind !== item.kind || i.slot !== item.slot) }}>×</button>
        </div>
      {:else}<p>{t('loadouts.empty')}</p>{/each}</div>
      <div class="plan-actions">
        <button disabled={editor.busy || !!blocked || !validPlan(editor.plan)} onclick={save}>{t('characters.save')}</button>
        <button disabled={editor.busy || !!blocked || !library.plans.some(p => p.id === editor.plan?.id)} onclick={removePlan}>{t('loadouts.delete')}</button>
        <button disabled={editor.busy || !editor.plan.items.length} onclick={() => { if (editor.plan) editor.plan.items = [] }}>{t('loadouts.clear')}</button>
        <button disabled={editor.busy || !validPlan(editor.plan) || !!workbench.fitting.share} onclick={apply}>{t('loadouts.apply')}</button>
        <button bind:this={moreButton} disabled={editor.busy} aria-haspopup="menu" aria-expanded={actionsOpen}
          aria-label={t('loadouts.moreActions')} onclick={openActions}>{t('loadouts.more')}</button>
      </div>
    {:else}<p>{t('loadouts.empty')}</p>{/if}
    <p class="boundary">{t('loadouts.basicBoundary')}</p>
    {#if workbench.fitting.share}<p>{t('fitting.importImmutable')}</p>{/if}
    {#if status}<p role="status">{renderMessage(status)}</p>{/if}
  </section>
</div>
<div class="plan-row-menu" bind:this={rowMenu} popover="auto" role="menu" tabindex="-1"
  aria-label={t('loadouts.savedActions')} style:left={rowPosition.left} style:top={rowPosition.top}
  ontoggle={() => { rowOpen = rowMenu.matches(':popover-open'); if (!rowOpen) rowContext = null }} onkeydown={rowKeys}>
  <button role="menuitem" disabled={editor.busy || !!blocked || !active} onclick={createCopy}>{t('loadouts.createCopy')}</button>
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

<style>
  .loadout-plans { display: grid; grid-template-columns: minmax(160px, .7fr) minmax(200px, 1fr) minmax(250px, 1.3fr); height: 100%; min-height: 350px; background: var(--panel); color: var(--text); }
  aside, section { min-width: 0; padding: 12px; overflow: auto; }
  aside, .plan-browser { border-right: 1px solid var(--line); }
  b, label { display: block; margin-bottom: 10px; }
  input { display: block; width: 100%; min-width: 0; margin: 8px 0; padding: 7px; background: var(--bg); border: 1px solid var(--line); color: var(--text); font: inherit; }
  button { white-space: normal; overflow-wrap: anywhere; }
  .plan-library > button { margin: 0 4px 6px 0; }
  .catalog-list, .plan-list { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; max-height: 400px; overflow: auto; }
  .catalog-list button, .plan-list button { width: 100%; text-align: left; }
  .plan-list { display: block; }
  .plan-tree-group { margin: 0; min-width: 0; }
  .plan-tree-group > summary { padding: 7px 6px; border-radius: 4px; cursor: pointer; overflow-wrap: anywhere; }
  .plan-tree-group > summary::marker { color: var(--accent); }
  .plan-tree-group > summary:hover { background: var(--row); }
  .plan-tree-group > summary:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
  .plan-tree-children { border-inline-start: 1px solid var(--line); margin: 0 0 4px 5px; padding-inline-start: 8px; }
  .plan-tree-children.deep { margin-inline-start: 0; padding-inline-start: 2px; }
  .plan-tree-children > button { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 8px; min-width: 0; padding: 6px 8px; }
  .plan-entry-name { flex: 1 1 80px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .plan-entry-counts { flex: 0 1 auto; min-width: 0; max-width: 100%; }
  .plan-tree-empty { font-size: 11px; color: var(--muted); padding: 6px 8px; display: block; }
  .selected { border-color: var(--accent); }
  small { display: block; font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
  p { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
  .boundary { color: var(--muted); }
  .installed { display: flex; align-items: center; justify-content: space-between; gap: 8px; border-bottom: 1px solid var(--line); padding: 9px 0; }
  .installed span { min-width: 0; overflow-wrap: anywhere; }
  .plan-actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  /* Both plan menus share the editor's token-based surface. */
  .plan-actions-menu, .plan-row-menu { position: fixed; inset: auto; margin: 0; padding: 5px; width: 205px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; background: var(--panel); color: var(--text); border: 1px solid var(--line); box-shadow: 0 8px 28px var(--shadow); font-size: 12px; }
  .plan-row-menu { width: 240px; }
  .plan-actions-menu > button, .plan-row-menu > button { display: block; width: 100%; padding: 9px; border: 0; background: transparent; text-align: left; font-size: 12px; color: var(--text); white-space: normal; overflow-wrap: anywhere; }
  .plan-actions-menu > button:hover, .plan-actions-menu > button:focus-visible, .plan-row-menu > button:hover, .plan-row-menu > button:focus-visible { background: var(--row); outline: 1px solid var(--accent); outline-offset: -1px; }
  dialog { max-width: min(480px, 90vw); border: 1px solid var(--accent); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--shadow); }
  @media (max-width: 900px) { .loadout-plans { grid-template-columns: minmax(140px, .7fr) minmax(200px, 1fr); } .plan-editor { grid-column: 1 / -1; border-top: 1px solid var(--line); } }
  @media (max-width: 500px) { .loadout-plans { display: block; } aside, .plan-browser { border-right: 0; border-bottom: 1px solid var(--line); } }
</style>
