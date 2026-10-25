<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { language, t, renderMessage } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import type { CatalogItem } from '../../catalog/types'
  import { workbench, fittingFailure } from '../../workbench/store.svelte'
  import { installPlanItem, planFromInput, readPlans, writePlans, validPlan,
    type LoadoutLibrary, type LoadoutPlan } from '../../loadouts/model'
  import { loadoutDrafts } from '../../loadouts/draft.svelte'

  let { active = true, onapplied, workspace = 'fitting' }: { active?: boolean; onapplied?: () => void; workspace?: keyof typeof loadoutDrafts } = $props()
  const editor = $derived(loadoutDrafts[workspace])
  let library = $state<LoadoutLibrary>({ version: 1, revision: 0, plans: [] })
  let blocked = $state<Message | null>(null)
  let status = $state<Message | null>(null)
  let search = $state('')
  let planSearch = $state('')
  let items = $state<CatalogItem[]>([])
  let names = $state<Record<number, CatalogItem>>({})
  let searching = $state(false)
  let searchError = $state<Message | null>(null)
  let nextOffset = $state<number>()
  let controller: AbortController | undefined
  let confirmDialog: HTMLDialogElement
  function liftConfirmation(node: HTMLDialogElement) {
    // Drafts outlive the editor's tab/modal. A confirmation must not inherit a
    // hidden ancestor or a closed dialog when navigation asks about that draft.
    document.body.append(node)
    return { destroy: () => node.remove() }
  }
  let confirmation = $state<Message>({ key: 'loadouts.discardPrompt', params: {} })
  let answer: ((value: boolean) => void) | null = null
  const dirty = $derived(editor.dirty)
  const visiblePlans = $derived(library.plans.filter(p => p.name.toLocaleLowerCase().includes(planSearch.trim().toLocaleLowerCase())))
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }

  onMount(() => {
    const read = readPlans(storage)
    if (read.status === 'ok') refresh(read.data)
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
    return () => { controller?.abort(); answer?.(false); document.removeEventListener('click', navigate, true) }
  })
  $effect(() => {
    // Native-close Save can update the shared draft even if fitting consent
    // subsequently cancels. Refresh the mounted editor's clean library too.
    void editor.baseRevision
    if (active) untrack(() => {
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
  async function guard() { return !editor.busy && (!dirty || await ask({ key: 'loadouts.discardPrompt', params: {} } satisfies Message)) }
  function clearDraft() { editor.plan = null; editor.baseline = ''; editor.baseRevision = null; editor.revokeQuitApproval() }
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
        else editor.baseRevision = data.revision
      }
      else { clearDraft(); status = null }
    }
  }
  function select(plan: LoadoutPlan, saved = true) {
    editor.plan = structuredClone($state.snapshot(plan)); editor.baseline = saved ? JSON.stringify(plan) : ''
    editor.baseRevision = library.revision; status = null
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
      const applied = await workbench.applyLoadout($state.snapshot(editor.plan))
      if (applied) { status = { key: 'loadouts.applied', params: {} } satisfies Message; onapplied?.() }
      else status = 'kind' in workbench.message ? { key: 'loadouts.evaluationFailed', params: {} } satisfies Message : workbench.message
    } finally { editor.busy = false }
  }
</script>

<div class="loadout-plans" aria-busy={editor.busy}>
  <aside class="plan-library" aria-label={t('characters.planLibrary')}>
    <b>{t('characters.planLibrary')}</b>
    <input aria-label={t('characters.searchPlans')} placeholder={t('characters.searchPlansPlaceholder')} bind:value={planSearch} />
    <button disabled={editor.busy} onclick={create}>{t('loadouts.new')}</button>
    <button disabled={editor.busy || !!workbench.fitting.share} onclick={useCurrent}>{t('loadouts.useCurrent')}</button>
    <div class="plan-list">{#each visiblePlans as plan (plan.id)}
      <button class:selected={editor.plan?.id === plan.id} aria-pressed={editor.plan?.id === plan.id} disabled={editor.busy} onclick={() => choose(plan)}>{plan.name}</button>
    {/each}</div>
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
      <label>{t('loadouts.name')}<input maxlength="80" bind:value={editor.plan.name} disabled={editor.busy} /></label>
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
      </div>
    {:else}<p>{t('loadouts.empty')}</p>{/if}
    <p class="boundary">{t('loadouts.basicBoundary')}</p>
    {#if workbench.fitting.share}<p>{t('fitting.importImmutable')}</p>{/if}
    {#if status}<p role="status">{renderMessage(status)}</p>{/if}
  </section>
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
  .selected { border-color: var(--accent); }
  small { display: block; font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
  p { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
  .boundary { color: var(--muted); }
  .installed { display: flex; align-items: center; justify-content: space-between; gap: 8px; border-bottom: 1px solid var(--line); padding: 9px 0; }
  .installed span { min-width: 0; overflow-wrap: anywhere; }
  .plan-actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  dialog { max-width: min(480px, 90vw); border: 1px solid var(--accent); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--shadow); }
  @media (max-width: 900px) { .loadout-plans { grid-template-columns: minmax(140px, .7fr) minmax(200px, 1fr); } .plan-editor { grid-column: 1 / -1; border-top: 1px solid var(--line); } }
  @media (max-width: 500px) { .loadout-plans { display: block; } aside, .plan-browser { border-right: 0; border-bottom: 1px solid var(--line); } }
</style>
