<script lang="ts">
  import { tick } from 'svelte'
  import { language, t, renderMessage } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import type { CatalogClient, CatalogItem } from '../../catalog/types'
  import { workbench, fittingFailure } from '../../workbench/store.svelte'
  import type { PlanBrowserNavigation } from '../../loadouts/browser.svelte'
  import type { LoadoutPlan } from '../../loadouts/model'
  import { implantSetChanges, installedSetCount, isImplantSetCandidate, readImplantSets, type ImplantSet } from '../../loadouts/implant-sets'
  import { BrowserCatalogUnavailable, loadBrowserPage, type PlanBrowserDragSource, type PlanBrowserItem } from '../../loadouts/browser-page'
  let { id, navigation, active, busy = false, plan = null, names = {}, oninstall, onnames, onitemdrag, oninstallset }: {
    id?: string; navigation: PlanBrowserNavigation; active: boolean; busy?: boolean; plan?: LoadoutPlan | null
    names?: Record<number, CatalogItem>
    oninstall?: (id: number) => void; onnames?: (items: CatalogItem[]) => void
    onitemdrag?: (event: DragEvent, source: PlanBrowserDragSource) => void
    oninstallset?: (set: ImplantSet, fill: boolean, source: () => boolean) => void
  } = $props()
  const browserView = $derived(navigation.view)
  let browserSearch: HTMLInputElement
  let browserList: HTMLDivElement
  let items = $state.raw<PlanBrowserItem[]>([])
  let searching = $state(false)
  let completed = $state(false)
  let searchError = $state<Message | null>(null)
  let metadataUnavailable = $state(false)
  let nextOffset = $state<number>()
  let controller: AbortController | undefined
  const menuId = $props.id()
  let scanClient = $state.raw<CatalogClient>()
  let sets = $state.raw<ImplantSet[]>([])
  let setsState = $state<'pending' | 'ready' | 'unavailable'>('pending')
  let expandedSets = $state<Record<string, boolean>>({})
  let setMenu: HTMLDivElement
  let menuLeft = $state(8), menuTop = $state(8)
  const menuPosition = $derived({ left: `${menuLeft}px`, top: `${menuTop}px` })
  let context = $state.raw<{
    set: ImplantSet; item?: PlanBrowserItem; origin: HTMLElement; current: () => boolean
  } | null>(null)
  const showSets = $derived(navigation.kind === 'implant' && navigation.slot === null)
  const browserRows = $derived.by(() => {
    const byId = new Map(showSets ? sets.flatMap(set => set.members.map(member => [member.item.typeId, { set, member }] as const)) : [])
    const groups = new Map<ImplantSet, PlanBrowserItem[]>()
    const matched = new Map<number, ImplantSet>()
    for (const item of items) {
      const entry = byId.get(item.typeId)
      if (!entry || entry.member.item.englishName !== item.englishName || entry.member.slot !== item.declaredSlot.slot) continue
      matched.set(item.typeId, entry.set)
      const group = groups.get(entry.set) ?? []
      group.push(item)
      groups.set(entry.set, group)
    }
    const seen = new Set<ImplantSet>()
    return items.flatMap((item): ({ item: PlanBrowserItem; set?: ImplantSet } | { set: ImplantSet; members: PlanBrowserItem[] })[] => {
      const set = matched.get(item.typeId), members = set && groups.get(set)
      if (!set || !members || members.length < 2) return [{ item, set }]
      if (seen.has(set)) return []
      seen.add(set)
      return [{ set, members: members.sort((a, b) => a.declaredSlot.slot - b.declaredSlot.slot) }]
    })
  })
  export function focusSearch() { browserSearch?.focus({ preventScroll: true }) }
  function clearSlot() {
    navigation.select(navigation.kind)
    focusSearch()
  }
  function dragItem(event: DragEvent, item: PlanBrowserItem) {
    const origin = event.currentTarget as HTMLButtonElement
    const view = browserView, query = view.query, kind = navigation.kind, slot = navigation.slot
    const client = workbench.catalogClient, signal = controller?.signal
    if (!active || busy || !onitemdrag || !signal || signal.aborted || item.declaredSlot.kind !== kind ||
      (slot !== null && item.declaredSlot.slot !== slot)) {
      event.preventDefault()
      return
    }
    onitemdrag(event, { item, client, current: () => active && !signal.aborted && origin.isConnected &&
      client === workbench.catalogClient && browserView === view && view.query === query &&
      navigation.kind === kind && navigation.slot === slot && items.includes(item) })
  }

  $effect(() => {
    const client = workbench.catalogClient
    sets = []
    setsState = 'pending'
    if (!active || scanClient !== client || !client.loadout) return
    const abort = new AbortController()
    void readImplantSets(client, abort.signal).then(result => {
      if (abort.signal.aborted) return
      setsState = result.status
      if (result.status === 'ready') {
        sets = result.sets
        onnames?.(result.sets.flatMap(set => set.members.map(member => member.item)))
      }
    })
    return () => abort.abort()
  })
  $effect(() => {
    if (context && (busy || !context.current())) closeSetMenu(false)
  })

  function itemName(item: CatalogItem) {
    return language.official(item.names, item.englishName) ?? item.englishName
  }
  function setName(set: ImplantSet) {
    const alpha = set.members.find(member => member.item.englishName.endsWith(' Alpha'))
    const name = alpha ? itemName(alpha.item) : ''
    const localized = name.replace(/\s*[-－—]?\s*阿[尔爾]法(?:型)?\s*$/, '').trim()
    return localized && localized !== name ? localized : set.key
  }
  function setChanges(set: ImplantSet, fill: boolean) {
    return implantSetChanges(plan?.items ?? [], set, fill)
  }
  function setDescription(set: ImplantSet, fill: boolean) {
    const changes = setChanges(set, fill)
    if (!changes.length) return fill ? t('loadouts.setNoEmpty') : t('loadouts.setAlready')
    const replace = changes.filter(change => change.previous).length
    return t('loadouts.setCounts', { replace: language.number(replace), install: language.number(changes.length - replace) })
  }
  function setPreview(set: ImplantSet, fill: boolean) {
    const changes = setChanges(set, fill)
    if (!changes.length) return setDescription(set, fill)
    return changes.map(({ member, previous }) => {
      const name = itemName(member.item), slot = language.number(member.slot)
      if (!previous) return t('loadouts.setPreviewInstall', { slot, name })
      const old = names[previous.typeId]
      return t('loadouts.setPreviewReplace', { slot, name,
        previous: old ? itemName(old) : language.number(previous.typeId, { useGrouping: false }) })
    }).join('\n')
  }
  function summaryPreview(set: ImplantSet) {
    return [
      `${t('loadouts.setFull')}:\n${setPreview(set, false)}`,
      `${t('loadouts.setFill')}:\n${setPreview(set, true)}`,
    ].join('\n\n')
  }
  function closeSetMenu(restoreFocus = true) {
    const origin = context?.origin
    context = null
    if (setMenu?.matches(':popover-open')) setMenu.hidePopover()
    if (restoreFocus && active && origin?.isConnected && origin.getClientRects().length) origin.focus({ preventScroll: true })
  }
  function openSetMenu(event: MouseEvent | KeyboardEvent, set: ImplantSet, item?: PlanBrowserItem) {
    if (event instanceof KeyboardEvent && (event.isComposing ||
      (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')))) return
    event.preventDefault()
    event.stopPropagation()
    if (!active || busy || !showSets || !oninstallset) return
    const origin = event.currentTarget as HTMLElement, client = workbench.catalogClient
    const signal = controller?.signal, view = browserView, query = view.query
    const route = location.hash, destination = plan, contents = JSON.stringify(plan)
    const current = () => active && showSets && !!signal && !signal.aborted &&
      browserView === view && view.query === query && workbench.catalogClient === client &&
      location.hash === route && origin.isConnected && sets.includes(set) &&
      plan === destination && JSON.stringify(plan) === contents
    const requested = { set, item, origin, current }
    context = requested
    void tick().then(() => {
      if (context !== requested) return
      if (!current() || busy) { closeSetMenu(false); return }
      setMenu.showPopover()
      const bounds = origin.getBoundingClientRect()
      const pointer = event instanceof MouseEvent && (event.clientX !== 0 || event.clientY !== 0)
      menuLeft = Math.max(8, Math.min(pointer ? event.clientX : bounds.left, innerWidth - setMenu.offsetWidth - 8))
      menuTop = Math.max(8, Math.min(pointer ? event.clientY : bounds.bottom, innerHeight - setMenu.offsetHeight - 8))
      ;(setMenu.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? setMenu).focus()
    })
  }
  function setMenuKey(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeSetMenu()
    } else if (event.key === 'Tab') closeSetMenu()
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const buttons = [...setMenu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
      buttons[next]?.focus()
    }
  }
  function chooseSet(fill: boolean) {
    const selection = context
    if (!selection?.current() || busy || !setChanges(selection.set, fill).length) return
    closeSetMenu()
    oninstallset?.(selection.set, fill, selection.current)
  }

  $effect(() => {
    const view = browserView, query = view.query, kind = navigation.kind, slot = navigation.slot
    const enabled = active, client = workbench.catalogClient
    controller?.abort()
    items = []; nextOffset = undefined; searchError = null; metadataUnavailable = false; searching = false; completed = false
    if (!enabled || !client.loadout) return
    const abort = new AbortController()
    controller = abort
    searching = true
    const timer = setTimeout(() => { void page(query, undefined, abort, client, view, kind, slot) }, 150)
    return () => { clearTimeout(timer); abort.abort() }
  })
  async function page(query: string, offset: number | undefined, abort: AbortController, client = workbench.catalogClient,
    view = browserView, kind = navigation.kind, slot = navigation.slot) {
    const current = () => !abort.signal.aborted && active && client === workbench.catalogClient &&
      view === browserView && query === view.query && kind === navigation.kind && slot === navigation.slot
    if (!current()) return
    searching = true; searchError = null
    try {
      const result = await loadBrowserPage(client, query, { kind, slot }, abort.signal, offset)
      if (!current()) return
      items = [...new Map((offset === undefined ? result.items : [...items, ...result.items]).map(item => [item.typeId, item])).values()]
      metadataUnavailable = (offset !== undefined && metadataUnavailable) || result.metadataUnavailable
      nextOffset = result.nextOffset
      completed = true
      onnames?.(result.items)
      if (kind === 'implant' && slot === null && result.items.some(isImplantSetCandidate)) scanClient = client
      await tick()
      if (current() && browserList) browserList.scrollTop = view.scroll
    } catch (error) {
      if (current()) searchError = error instanceof BrowserCatalogUnavailable
        ? { key: 'characters.plansCatalogUnavailable', params: {} } : fittingFailure(error)
    } finally { if (current()) searching = false }
  }
</script>
  <svelte:window onresize={() => closeSetMenu(false)} onblur={() => closeSetMenu(false)}
    onkeyup={event => {
      // Chromium can emit a second contextmenu when the key is released after focus moves.
      if (!event.isComposing && event.key === 'ContextMenu' && setMenu?.matches(':popover-open')) event.preventDefault()
    }} />
  {#snippet catalogRow(item: PlanBrowserItem, set?: ImplantSet)}
    <button disabled={busy || !oninstall} draggable={active && !busy && !!onitemdrag} data-type-id={item.typeId}
      aria-haspopup={set ? 'menu' : undefined}
      oncontextmenu={event => { if (set) openSetMenu(event, set, item) }}
      onkeydown={event => { if (set) openSetMenu(event, set, item) }}
      ondragstart={event => { closeSetMenu(false); dragItem(event, item) }} onclick={() => oninstall?.(item.typeId)}>
      <span>{itemName(item)}</span><small>{language.number(item.typeId, { useGrouping: false })}</small>
    </button>
  {/snippet}
  <section {id} class="plan-browser" aria-label={t('workbenchTitle.implants')}>
    <b>{t('workbenchTitle.implants')}</b>
    <div class="plan-browser-tabs">
      <button aria-pressed={navigation.kind === 'implant'} onclick={() => navigation.select('implant')}>{t('loadouts.implant')}</button>
      <button aria-pressed={navigation.kind === 'booster'} onclick={() => navigation.select('booster')}>{t('loadouts.booster')}</button>
    </div>
    <input class="plan-item-search" bind:this={browserSearch} aria-label={t('loadouts.searchItems')} placeholder={t('loadouts.searchItems')}
      bind:value={browserView.query} oninput={() => { browserView.scroll = 0 }} />
    {#if navigation.slot !== null}<div class="plan-browser-filter"><button aria-label={t('loadouts.clearSlot')}
      onclick={clearSlot}>{t('loadouts.slot', { slot: navigation.slot })} ×</button></div>{/if}
    {#if !workbench.catalogClient.loadout}<p>{t('characters.plansCatalogUnavailable')}</p>{/if}
    {#if searchError}<p role="alert">{renderMessage(searchError)}</p>{/if}
    {#if metadataUnavailable}<p role="status">{t('loadouts.slotMetadataUnavailable')}</p>{/if}
    {#if showSets && completed && items.some(isImplantSetCandidate)}
      {#if setsState === 'pending'}<p class="boundary" role="status">{t('loadouts.setsLoading')}</p>
      {:else if setsState === 'unavailable'}<p class="boundary">{t('loadouts.setsUnavailable')}</p>{/if}
    {/if}
    <div class="catalog-list" bind:this={browserList} onscroll={() => {
      if (!searching && items.length && browserList.clientHeight) browserView.scroll = browserList.scrollTop
    }}>{#each browserRows as row ('item' in row ? row.item.typeId : row.set.key)}
      {#if 'item' in row}{@render catalogRow(row.item, row.set)}
      {:else}
        {@const expanded = expandedSets[row.set.key] ?? !!browserView.query.trim()}
        <details class="implant-set" open={expanded}>
          <summary data-implant-set={row.set.key} aria-haspopup="menu"
            title={summaryPreview(row.set)}
            onclick={event => { event.preventDefault(); expandedSets[row.set.key] = !expanded }}
            oncontextmenu={event => openSetMenu(event, row.set)} onkeydown={event => openSetMenu(event, row.set)}>
            {setName(row.set)}<small>{t('loadouts.setInstalled', { count: language.number(installedSetCount(plan?.items ?? [], row.set)) })}</small>
          </summary>
          {#each row.members as item (item.typeId)}{@render catalogRow(item, row.set)}{/each}
        </details>
      {/if}
    {/each}</div>
    {#if searching}<p role="status">{t('catalog.loading')}</p>
    {:else if nextOffset !== undefined}<button onclick={() => controller && page(browserView.query, nextOffset, controller)}>{t('catalog.loadMore')}</button>
    {:else if completed && !items.length && workbench.catalogClient.loadout && !searchError && !metadataUnavailable}<p>{t('catalog.noMatches')}</p>{/if}
  </section>
  <div class="implant-set-menu" bind:this={setMenu} popover="auto" role="menu" tabindex="-1"
    aria-label={context ? context.item ? itemName(context.item) : t('loadouts.setTitle', { name: setName(context.set) }) : undefined}
    style:left={menuPosition.left} style:top={menuPosition.top}
    ontoggle={event => { if (event.newState === 'closed' && !setMenu.matches(':popover-open')) context = null }}
    onkeydown={setMenuKey}>
    {#if context}
      <div class="set-menu-title" role="presentation">{context.item ? itemName(context.item) : setName(context.set)}</div>
      {#if context.item}
        <button role="menuitem" disabled={busy || !oninstall} onclick={() => {
          const id = context?.current() ? context.item?.typeId : undefined
          closeSetMenu()
          if (id !== undefined) oninstall?.(id)
        }}>{t('loadouts.installItem')}</button>
      {/if}
      {#each [false, true] as fill}
        {@const label = fill ? t('loadouts.setFill') : t('loadouts.setFull')}
        {@const preview = setPreview(context.set, fill)}
        {@const previewId = `${menuId}-${fill ? 'fill' : 'full'}`}
        <button role="menuitem" disabled={busy || !setChanges(context.set, fill).length}
          aria-label={label} aria-describedby={previewId} title={preview} onclick={() => chooseSet(fill)}>
          <span>{label}</span><small>{setDescription(context.set, fill)}</small>
        </button>
        <span id={previewId} hidden>{preview}</span>
      {/each}
    {/if}
  </div>

<style>
  .plan-browser { display: flex; flex-direction: column; gap: 8px; min-height: 0; padding: 12px 8px 8px; }
  .plan-browser > b { margin: 0; padding: 0 4px; font-size: 12px; }
  .plan-browser-tabs { display: flex; gap: 4px; }
  .plan-browser-tabs button { flex: 1; padding: 5px; font-size: 11px; }
  .plan-browser-tabs button[aria-pressed=true] { background: var(--row); color: var(--accent); border-color: var(--accent); }
  .plan-browser .plan-item-search { margin: 0; padding: 8px; }
  .plan-browser-filter button { font-size: 10px; color: var(--accent); padding: 3px 7px; }
  .plan-browser .catalog-list { flex: 1; min-height: 0; margin: 0; scrollbar-width: thin; scrollbar-color: var(--line) transparent; }

  .plan-browser { min-width: 0; overflow: auto; border-right: 1px solid var(--line); }
  input { width: 100%; min-width: 0; background: var(--bg); color: var(--text); border: 1px solid var(--line); font: inherit; }
  button { white-space: normal; overflow-wrap: anywhere; }
  .catalog-list { display: flex; flex-direction: column; gap: 4px; max-height: 400px; overflow: auto; }
  .catalog-list button { width: 100%; text-align: left; }
  .catalog-list button[draggable=true] { cursor: grab; }
  .implant-set > summary { cursor: pointer; user-select: none; padding: 6px 3px; font-size: 11px; color: var(--accent); overflow-wrap: anywhere; }
  .implant-set > summary:hover { background: var(--row); }
  .implant-set > summary:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
  .implant-set > summary small { float: right; margin-right: 5px; font-size: 10px; color: var(--muted); }
  .implant-set > button { display: flex; align-items: center; gap: 6px; padding: 5px 3px 5px 10px; border: 1px solid transparent; min-height: 39px; }
  .implant-set > button:hover { border-color: var(--accent); }
  .implant-set > button span { font-size: 11px; line-height: 1.4; flex: 1; min-width: 0; }
  .implant-set > button small { font-size: 9px; color: var(--accent); flex-shrink: 0; }
  .implant-set-menu { box-sizing: border-box; position: fixed; inset: auto; margin: 0; width: 250px; max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px); overflow: auto; padding: 5px; background: var(--panel); color: var(--text);
    border: 1px solid var(--floating-border); box-shadow: 0 14px 50px var(--shadow); }
  .set-menu-title { padding: 7px 9px 10px; color: var(--muted); font-size: 11px; border-bottom: 1px solid var(--line); margin-bottom: 4px; overflow-wrap: anywhere; }
  .implant-set-menu > button { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 0; padding: 9px; font-size: 12px; }
  .implant-set-menu > button span { flex: 1; min-width: 0; }
  .implant-set-menu > button small { flex: 1; min-width: 0; font-size: 10px; }
  .implant-set-menu > button:focus-visible { background: var(--row); outline-offset: -1px; }
  small { display: block; font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
  p { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
  button:focus-visible { outline: 1px solid var(--accent); outline-offset: 1px; }
  @media (max-width: 650px) { .plan-browser { padding: 8px 4px; } }
  @media (max-width: 500px) { .plan-browser { border-right: 0; border-bottom: 1px solid var(--line); } }
</style>
