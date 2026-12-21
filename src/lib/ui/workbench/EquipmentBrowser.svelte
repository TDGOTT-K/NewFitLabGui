<script lang="ts">
  import { language, t, renderMessage } from "../../settings/language.svelte"
  import { onDestroy, tick, untrack } from 'svelte'
  import { HostClientError } from '../../engine/host-contract'
  import { catalogFailure } from '../../catalog/presentation'
  import type { Message } from '../../i18n/keyed/messages'
  import { buildCatalogTree } from '../../catalog/tree'
  import { catalogLocation } from '../../catalog/location'
  import displayIcons from '../../catalog/display-icons.json'
  import type { CatalogBranch, CatalogClient, CatalogItem, CatalogQuery, CatalogResults, EquipmentEditRequest } from '../../catalog/types'
  import type { HostNames } from '../../catalog/metadata'
  import { workbench } from '../../workbench/store.svelte'
  import { itemInfo, type ItemInfoRequest } from '../../item-info/state.svelte'
  import { pendingOffset, type WorkbenchScroll } from './pane-scroll'

  let { client = workbench.catalogClient, reentryOffset, ownsScroll = () => true }: {
    client?: CatalogClient; reentryOffset?: WorkbenchScroll['tree']; ownsScroll?: () => boolean
  } = $props()
  const treeScroll = pendingOffset(untrack(() => reentryOffset), () => ownsScroll())
  export function readScroll() { return treeScroll.read(treeElement) }
  let query = $state('')
  let results = $state<CatalogResults>({ items: [], source: 'unavailable' })
  let loading = $state(true)
  let loadingMore = $state(false)
  let searchError = $state<Message | null>(null)
  let pageError = $state<Message | null>(null)
  let expanded = $state(new Set<string>())
  let searchCollapsed = $state(new Set<string>())
  let selected = $state<number | null>(null)
  let menuItem = $state<CatalogItem | null>(null)
  let menuPath = $state<string[] | null>(null)
  let menu = $state<HTMLElement>()
  let menuPosition = $state({ x: 8, y: 8 })
  let menuGeneration = 0
  let menuOrigin: HTMLElement | null = null
  let treeElement: HTMLDivElement
  let searchInput: HTMLInputElement
  let notice: HTMLDialogElement
  let noticeMessage = $state<Message>({ key: 'catalog.unavailable', params: {} } satisfies Message)
  // Canonical adapter reasons are data, never translated or echoed as UI copy.
  let noticeReason: string | undefined
  const abyssNotice: Message = { key: 'catalog.abyssUnavailable', params: {} }
  let sequence = 0
  let pathNames = $state<Record<string, HostNames>>({})
  let activeSearch: { adapter: CatalogClient; request: CatalogQuery; controller: AbortController; current: number } | undefined
  let mounted = true
  let locateVersion = $state(0)
  let pendingLocation: { request: ItemInfoRequest; info: ItemInfoRequest | null } | null = null
  let located = $state<number | null>(null)
  let locatingFocus = false
  const removeLocator = itemInfo.registerLocator(request => {
    if (request.client !== client || (request.inventory ? !request.inventory.current() : request !== itemInfo.request)) return
    closeMenu(false); workbench.equipmentPreview.cancel()
    query = ''; workbench.catalogFilter = null
    // Old locateItem clears filter, not selectedSlots. Preserve an independent
    // rack selection; bay/charge targets exist only as the cleared filter.
    const target = workbench.selectedTarget
    if (target && ('bay' in target || target.ammo)) workbench.selectedTarget = null
    pendingLocation = { request, info: itemInfo.request }; locateVersion++
  })
  onDestroy(() => { removeLocator(); mounted = false; workbench.equipmentDrag = null; workbench.equipmentPreview.cancel() })
  const tree = $derived(buildCatalogTree(results.items))
  const q = $derived(query.trim().toLocaleLowerCase())
  const filter = $derived(workbench.catalogFilter)
  const filterLabel = $derived(!filter ? '' : 'path' in filter ? filter.path.map((key, index) => {
    const names = pathNames[JSON.stringify(filter.path.slice(0, index + 1))]
    return language.branch({ name: key, names })
  }).join(' / ') :
    'bay' in filter ? (filter.bay === 'drone' ? t('catalog.droneFilter') : t('slots.cargoBay')) :
    'moduleTypeId' in filter ? t('catalog.chargeFilter', { typeId: String(filter.moduleTypeId) }) :
      t('catalog.rackFilter', { rack: ({ high: t('slots.high'), med: t('slots.med'), low: t('slots.low'), rig: t('slots.rig'), sub: t('slots.sub') })[filter.rack], index: filter.index + 1 }))
  const icons: Record<string, string> = displayIcons
  const pixels = (value: number) => `${value}px`
  const tierBadge = (item: CatalogItem) => item.englishName.endsWith(' II') ? item.englishName.slice(-2) : ''
  $effect(() => {
    const names: Record<string, HostNames> = {}
    for (const item of results.items) item.pathNames?.forEach((map, index) => {
      names[JSON.stringify(item.path.slice(0, index + 1))] = map
    })
    // Retain previous official maps without subscribing this merge to its own output.
    if (Object.keys(names).length) pathNames = { ...untrack(() => pathNames), ...names }
  })

  // One catalog owns both browser intent and fitting compatibility/layout metadata.
  $effect(() => { workbench.catalogClient = client })

  $effect(() => {
    locateVersion
    const pending = pendingLocation, location = pending?.request
    pendingLocation = null
    const controller = new AbortController()
    const request = { query, filter, signal: controller.signal }
    const adapter = client
    const current = ++sequence
    // Only the initial page of this visit may restore an offset. Query/filter
    // changes and explicit locate continue to own their normal scrolling.
    if (current !== 1 || location) treeScroll.cancel()
    workbench.equipmentPreview.cancel()
    activeSearch = { adapter, request, controller, current }
    loading = true
    loadingMore = false; pageError = null; searchError = null
    results = { items: [], source: adapter.source ?? 'unavailable' }
    selected = null; located = null; menuItem = null; menuPath = null
    const isCurrent = () => mounted && !controller.signal.aborted && current === sequence
    const locationCurrent = () => isCurrent() && itemInfo.request === pending?.info &&
      (!location?.inventory || location.inventory.current())
    // Abort superseded work immediately; only sending the replacement is debounced (200 ms).
    const timer = setTimeout(() => {
      void (location ? catalogLocation(adapter, request, location.typeId, locationCurrent) : adapter.search(request)).then(async response => {
        if (!isCurrent()) return
        if (location?.inventory && !locationCurrent()) { locateVersion++; return }
        results = response; loading = false
        if (current === 1 && !location) {
          if (response.unavailable) treeScroll.cancel()
          else {
            await tick()
            if (isCurrent()) treeScroll.restore(treeElement)
          }
        }
        if (!location || !locationCurrent()) return
        const item = response.items.find(item => item.typeId === location.typeId)
        if (!item) { workbench.message = { key: 'catalog.itemUnavailable', params: { typeId: location.typeId } }; return }
        const next = new Set(expanded)
        item.path.forEach((_, index) => next.add(JSON.stringify(item.path.slice(0, index + 1))))
        expanded = next; selected = item.typeId; located = item.typeId
        await tick()
        if (!locationCurrent()) return
        const row = treeElement.querySelector<HTMLElement>(`[data-id="${item.typeId}"]`)
        row?.scrollIntoView({ block: 'center' })
        // A locate is navigation, not an installation preview/evaluation.
        locatingFocus = true
        try { row?.focus({ preventScroll: true }) } finally { locatingFocus = false }
        workbench.message = { key: 'catalog.located', params: { name: language.item(item) } } satisfies Message
      }).catch(error => {
        if (!isCurrent()) return
        if (location?.inventory && !locationCurrent()) { locateVersion++; return }
        treeScroll.cancel()
        searchError = catalogFailure(error, { key: 'catalog.searchFailed', params: {} } satisfies Message)
        results = { items: [], source: 'unavailable' }
        loading = false
      })
    }, 200)
    return () => { clearTimeout(timer); controller.abort(); sequence++ }
  })
  $effect(() => { q; searchCollapsed = new Set() })

  async function loadMore() {
    const search = activeSearch, offset = results.nextOffset
    if (!search || search.controller.signal.aborted || loading || loadingMore || offset === undefined) return
    loadingMore = true; pageError = null
    try {
      const response = await search.adapter.search({ ...search.request, offset })
      if (search.controller.signal.aborted || search.current !== sequence) return
      if (response.unavailable) { pageError = { key: 'catalog.unavailable', params: {} }; return }
      if (results.total !== undefined && response.total !== results.total) {
        throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned inconsistent catalog paging.')
      }
      const items = [...results.items, ...response.items]
      if (new Set(items.map(item => item.typeId)).size !== items.length) {
        throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned duplicate catalog entries.')
      }
      results = { ...response, items }
    } catch (error) {
      if (search.controller.signal.aborted || search.current !== sequence) return
      pageError = catalogFailure(error, { key: 'catalog.moreFailed', params: {} } satisfies Message)
    } finally {
      if (!search.controller.signal.aborted && search.current === sequence) loadingMore = false
    }
  }

  function isOpen(branch: CatalogBranch) { return q ? !searchCollapsed.has(branch.key) : expanded.has(branch.key) }
  function setOpen(branch: CatalogBranch, open: boolean) {
    if (q) {
      const next = new Set(searchCollapsed)
      if (open) next.delete(branch.key); else next.add(branch.key)
      searchCollapsed = next
    } else {
      const next = new Set(expanded)
      if (open) next.add(branch.key); else next.delete(branch.key)
      expanded = next
    }
  }
  function requestEdit(item: CatalogItem, gesture: EquipmentEditRequest['gesture']) {
    selected = item.typeId
    void workbench.requestEquipmentEdit({ typeId: item.typeId, gesture, target: filter }, client)
    closeMenu()
  }
  function drag(event: DragEvent, item: CatalogItem) {
    workbench.equipmentPreview.cancel()
    if (!event.dataTransfer) return
    selected = item.typeId
    workbench.equipmentDrag = item.typeId
    event.dataTransfer.setData('application/x-newfitlab-catalog-type', String(item.typeId))
    event.dataTransfer.setData('text/plain', String(item.typeId))
    event.dataTransfer.effectAllowed = 'copy'
    closeMenu(false)
  }
  async function openMenu(event: MouseEvent | KeyboardEvent, item: CatalogItem | null, path: string[] | null = null) {
    workbench.equipmentPreview.cancel()
    event.preventDefault(); event.stopPropagation()
    menuOrigin = event.currentTarget as HTMLElement
    const origin = menuOrigin.getBoundingClientRect(), generation = ++menuGeneration
    // Old app.js openMenu: pointer position, or the keyboard origin's left/bottom.
    // Capture before awaiting rendering; focusing the menu must not scroll the tree.
    const x = event instanceof KeyboardEvent ? origin.left : event.clientX
    const y = event instanceof KeyboardEvent ? origin.bottom : event.clientY
    if (item) selected = item.typeId
    menuItem = item; menuPath = path
    await tick()
    if (generation !== menuGeneration || !menu || !(menuItem || menuPath)) return
    menuPosition = { x: Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) }
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }
  function closeMenu(focus = true) {
    if (!menuItem && !menuPath) return
    menuGeneration++
    menuItem = null; menuPath = null
    if (focus && menuOrigin?.isConnected) menuOrigin.focus()
  }
  async function explain(message: Message, reason?: string) {
    noticeMessage = message
    noticeReason = reason
    closeMenu(false)
    notice.showModal()
  }
  async function filterPath(path: string[]) {
    closeMenu(false)
    workbench.selectedTarget = null
    workbench.catalogFilter = { path: [...path] }
    await tick(); searchInput.focus()
  }
  async function capability(kind: 'charges' | 'rack' | 'requirements', item: CatalogItem) {
    const current = sequence
    try {
      const result = kind === 'charges' ? await client.charges(item.typeId, activeSearch?.controller.signal) : await client[kind](item.typeId)
      if (!mounted || current !== sequence) return
      if (result.status === 'unavailable') {
        await explain(client.source === 'engine'
          ? { key: 'catalog.capabilityUnavailable', params: {} } satisfies Message
          : { key: 'catalog.unavailable', params: {} } satisfies Message, result.reason)
        return
      }
      // Installing and interpreting requirements belong to future fit/state clients.
      if (kind === 'charges') {
        closeMenu(false); workbench.catalogFilter = { moduleTypeId: item.typeId }
        await tick(); searchInput.focus()
      } else await explain({ key: 'catalog.capabilityReceived', params: {} } satisfies Message)
    } catch (error) { if (mounted && current === sequence) await explain(catalogFailure(error, { key: 'catalog.capabilityFailed', params: {} } satisfies Message)) }
  }
  function outside(event: PointerEvent | WheelEvent) {
    if (event.target instanceof Element && !event.target.closest('.catalog-menu')) closeMenu(false)
  }
  async function navigate(event: KeyboardEvent) {
    if (event.isComposing || !(event.target instanceof HTMLElement)) return
    const target = event.target
    if (target.closest('.catalog-menu')) {
      const buttons = [...menu!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      const index = buttons.indexOf(target as HTMLButtonElement)
      if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') event.preventDefault(); closeMenu() }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
          (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
        buttons[next]?.focus()
      }
      return
    }
    if (event.key === 'Escape') {
      if (menuItem || menuPath) { event.preventDefault(); closeMenu(); return }
      if (itemInfo.request) return // The non-modal info window owns Escape until it closes.
      workbench.equipmentDrag = null
      if (target === searchInput) { query = ''; return }
      selected = null; searchInput.focus(); return
    }
    if (target === searchInput && ['ArrowDown', 'Enter'].includes(event.key)) {
      event.preventDefault(); treeElement.querySelector<HTMLElement>('summary, .item')?.focus(); return
    }
    if (!target.closest('#tree')) return
    const controls = [...treeElement.querySelectorAll<HTMLElement>('summary, .item')].filter(el => el.checkVisibility())
    const index = controls.indexOf(target)
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 :
        Math.max(0, Math.min(controls.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
      controls[next]?.focus(); return
    }
    if (target.tagName === 'SUMMARY' && ['ArrowRight', 'ArrowLeft'].includes(event.key)) {
      event.preventDefault()
      const details = target.parentElement as HTMLDetailsElement
      const branch = findBranch(tree, details.dataset.path!)
      if (!branch) return
      if (event.key === 'ArrowRight') {
        if (!isOpen(branch)) { setOpen(branch, true); await tick() }
        else details.querySelector<HTMLElement>(':scope > details > summary, :scope > .item')?.focus()
      } else if (isOpen(branch)) setOpen(branch, false)
      else details.parentElement?.closest('details')?.querySelector('summary')?.focus()
    } else if (event.key === 'ArrowLeft') target.parentElement?.closest('details')?.querySelector('summary')?.focus()
  }
  function findBranch(node: CatalogBranch, key: string): CatalogBranch | undefined {
    if (node.key === key) return node
    for (const child of node.children) { const found = findBranch(child, key); if (found) return found }
  }
</script>

<svelte:window onpointerdown={outside} onwheel={outside} onresize={() => closeMenu(false)}
  onblur={() => { closeMenu(false); workbench.equipmentDrag = null }}
  onkeydown={event => { if (event.target instanceof Element && event.target.closest('.catalog-browser')) void navigate(event) }} />

{#snippet menuLabel(label: string, info = false)}
  <svg class="menu-action-icon" viewBox="0 0 24 24" aria-hidden="true">
    {#if info}<circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7v.5" />
    {:else}<path d="M4 15v5h16v-5M12 3v12m-4-4 4 4 4-4" />{/if}
  </svg><span class="menu-action-label">{label}</span>
{/snippet}

{#snippet branch(node: CatalogBranch)}
  {#each node.children as child (child.key)}
    <details data-path={child.key} open={isOpen(child)}>
      <summary onclick={event => { event.preventDefault(); setOpen(child, !isOpen(child)) }}
        oncontextmenu={event => openMenu(event, null, child.path)}
        onkeydown={event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') void openMenu(event, null, child.path) }}>
        {#if icons[child.key]}<img class="tree-icon" src={icons[child.key]} alt="" />{/if}{language.branch(child)}
      </summary>
      {#if isOpen(child)}{@render branch(child)}{/if}
    </details>
  {/each}
  {#each node.items as item (item.typeId)}
    <div class="item" class:selected={selected === item.typeId} class:located={located === item.typeId} draggable="true" tabindex="0" role="button"
      data-id={item.typeId} aria-label={language.item(item)} aria-pressed={selected === item.typeId}
      onclick={() => selected = item.typeId} onfocus={() => {
        selected = item.typeId
        if (!locatingFocus && workbench.equipmentDrag === null) workbench.queueEquipmentPreview(item.typeId, 'hover')
      }}
      onpointerenter={() => { if (workbench.equipmentDrag === null) workbench.queueEquipmentPreview(item.typeId, 'hover') }}
      onpointerleave={() => { if (workbench.equipmentDrag === null) workbench.equipmentPreview.cancel() }}
      onblur={() => { if (workbench.equipmentDrag === null) workbench.equipmentPreview.cancel() }}
      ondblclick={() => requestEdit(item, 'double-click')}
      onkeydown={event => {
        if (event.key === 'Enter') { event.preventDefault(); requestEdit(item, 'keyboard') }
        else if (event.key === ' ') { event.preventDefault(); selected = item.typeId }
        else if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') void openMenu(event, item)
      }} oncontextmenu={event => openMenu(event, item)}
      ondragstart={event => drag(event, item)} ondragend={() => { workbench.equipmentDrag = null; workbench.equipmentPreview.cancel() }}>
      <img src={`https://images.evetech.net/types/${item.typeId}/icon?size=64`} alt="" loading="lazy" draggable="false" />
      <span>{language.item(item)}</span><em>{tierBadge(item)}</em>
    </div>
  {/each}
{/snippet}

<div class="catalog-browser" role="group" aria-label={t('catalog.groupLabel')} aria-describedby="catalog-source">
  <span id="catalog-source" class="sr-only">{results.source === 'display-fixture' ? t('catalog.fixtureSource') : results.source === 'engine' ? t('catalog.engineSource') : t('catalog.unavailable')}</span>
  <div class="panel-title equipment-browser-heading">
    <span class="equipment-browser-name">{t('catalog.browserTitle')}</span>
    <button class="equipment-browser-switch" aria-label={t('catalog.abyssEntry')} data-availability="unavailable" title={t('catalog.abyssHint')} onclick={() => explain(abyssNotice)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="m12 2 7 5 2 7-7 8-9-5-2-7Z" opacity=".5" /><path d="m12 4-4 6 5 2-3 8 7-9-5-2 2-5Z" fill="currentColor" stroke="none" /></svg><span>{t('catalog.abyssEntry')}</span>
    </button>
    <small id="count" title={results.source === 'display-fixture' ? t('catalog.fixtureCountHint') : results.source === 'engine' ? t('catalog.engineCountHint') : t('catalog.disconnectedHint')}>{loading ? t('catalog.loading') : searchError || results.unavailable ? t('catalog.unavailableLabel') : results.total === undefined && results.nextOffset !== undefined ? t('catalog.loadedItemCount', { count: results.items.length }) : t('catalog.itemCount', { count: results.total ?? results.items.length })}</small>
  </div>
  <div class="search"><input id="search" bind:this={searchInput} bind:value={query} placeholder={t('catalog.searchPlaceholder')} aria-label={t('catalog.searchLabel')} /></div>
  <div id="filter">{#if filter}<button aria-label={t('catalog.clearFilter')} onclick={() => { workbench.catalogFilter = null; workbench.selectedTarget = null; searchInput.focus() }}>{t('catalog.filterButton', { filter: filterLabel })}</button>{/if}</div>
  <div id="tree" bind:this={treeElement} aria-busy={loading || loadingMore} onscroll={treeScroll.cancel} onwheel={treeScroll.cancel}>
    {#if loading}<div class="hint" role="status">{t('catalog.loading')}</div>
    {:else if searchError}<div class="hint" role="status">{renderMessage(searchError)}</div>
    {:else if results.unavailable}<div class="hint" role="status">{t('catalog.unavailable')}</div>
    {:else if !results.items.length}<div class="hint" role="status">{results.nextOffset !== undefined ? t('catalog.noLoadedMatches') : t('catalog.noMatches')}</div>
    {:else}{@render branch(tree)}{/if}
    {#if !loading && results.nextOffset !== undefined}
      {#if pageError !== null}<div class="hint" role="status">{renderMessage(pageError)}</div>{/if}
      <button class="load-more" disabled={loadingMore} onclick={loadMore}>{loadingMore ? t('catalog.loadingMore') : t('catalog.loadMore')}</button>
    {/if}
  </div>
  <footer title={t('catalog.unavailable')}>{t('catalog.gestureHint')}</footer>
  {#if menuItem || menuPath}
    <div class="catalog-menu" role="menu" aria-label={t('catalog.menuLabel')} bind:this={menu}
      style:left={pixels(menuPosition.x)} style:top={pixels(menuPosition.y)}>
      <div class="menu-title">{menuItem ? language.item(menuItem) : menuPath?.map((label, index) => {
        const node = findBranch(tree, JSON.stringify(menuPath!.slice(0, index + 1)))
        return language.branch({ name: label, names: node?.names })
      }).join(' / ')}</div>
      {#if menuItem}
        {@const item = menuItem}
        <button role="menuitem" onclick={() => requestEdit(item, 'menu')}>{@render menuLabel(t('catalog.install'))}</button>
        <button role="menuitem" onclick={() => capability('charges', item)}>{@render menuLabel(t('slots.filterAmmo'))}</button>
        <button role="menuitem" onclick={() => capability('rack', item)}>{@render menuLabel(t('catalog.rackCapability'))}</button>
        <button role="menuitem" onclick={() => capability('requirements', item)}>{@render menuLabel(t('catalog.requirementsCapability'))}</button>
        <button role="menuitem" onclick={() => filterPath(item.path)}>{@render menuLabel(t('catalog.filterCategory'))}</button>
        <button role="menuitem" onclick={() => {
          const typeId = item.typeId
          closeMenu(); itemInfo.open(typeId, client, menuOrigin)
        }}>{@render menuLabel(t('slots.showInfo'), true)}</button>
      {:else if menuPath}<button role="menuitem" onclick={() => filterPath(menuPath!)}>{@render menuLabel(t('catalog.filterCategory'))}</button>{/if}
      <button role="menuitem" onclick={() => explain({ key: 'catalog.unavailable', params: {} })}>{@render menuLabel(t('catalog.demoCapability'))}</button>
    </div>
  {/if}
</div>
<dialog bind:this={notice} aria-labelledby="catalog-notice-title" onclose={() => menuOrigin?.focus()}>
  <div class="notice-heading"><b id="catalog-notice-title">{t('catalog.noticeTitle')}</b><button aria-label={t('catalog.closeNotice')} onclick={() => notice.close()}>×</button></div>
  <p>{renderMessage(noticeMessage)}</p>
</dialog>

<style>
  .catalog-browser { display: flex; flex-direction: column; flex: 1; min-height: 0; position: relative; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .panel-title { padding: 13px 16px; display: flex; align-items: center; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  .panel-title small { font-size: 10px; letter-spacing: 0; color: var(--muted); font-weight: 400; }
  .equipment-browser-heading { justify-content: flex-start; gap: 7px; flex-wrap: wrap; }
  #count { margin-left: auto; white-space: nowrap; }
  .equipment-browser-name { white-space: nowrap; }
  .equipment-browser-switch { display: flex; align-items: center; gap: 4px; width: auto; height: 24px; padding: 3px 5px; font-size: 10px; white-space: nowrap; letter-spacing: 0; border-color: transparent; color: var(--abyss-entry); flex-shrink: 0; }
  .equipment-browser-switch svg { width: 18px; height: 18px; }
  .equipment-browser-switch:hover { color: var(--accent); border-color: var(--line); }
  .search { padding: 12px; }
  .search input { width: 100%; padding: 9px 10px; background: var(--bg); border: 1px solid var(--line); color: var(--text); outline-color: var(--accent); }
  #filter:not(:empty) { padding: 0 12px 10px; }
  #filter button { font-size: 11px; border-color: var(--accent); color: var(--accent); text-align: left; }
  #tree { overflow: auto; flex: 1; padding: 0 7px 14px; scrollbar-width: thin; scrollbar-color: var(--line) transparent; }
  details details { margin-left: 12px; }
  summary { cursor: pointer; padding: 7px 6px; color: var(--muted); font-size: 12px; user-select: none; }
  summary:hover { color: var(--text); background: var(--row); }
  .tree-icon { width: 20px; height: 20px; object-fit: contain; vertical-align: middle; margin-right: 7px; }
  .item { display: flex; align-items: center; gap: 9px; padding: 5px 6px; border: 1px solid transparent; cursor: grab; min-height: 43px; }
  .item:hover { background: var(--row); border-color: var(--line); }
  .item.selected { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, var(--panel)); }
  .item img { height: 30px; width: 30px; background: var(--item-icon-bg); }
  .item span { font-size: 12px; flex: 1; min-width: 0; overflow-wrap: anywhere; }
  summary, .menu-title { overflow-wrap: anywhere; }
  .item em { font: 10px Rajdhani; color: var(--hot); }
  footer { padding: 11px; font-size: 10px; color: var(--muted); border-top: 1px solid var(--line); }
  .hint { color: var(--muted); font-size: 11px; padding: 16px 18px; line-height: 1.9; }
  .load-more { display: block; width: 100%; margin-top: 8px; font-size: 11px; }
  .catalog-menu { position: fixed; z-index: 100; width: 250px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; background: var(--panel); border: 1px solid var(--floating-border); box-shadow: 0 14px 50px var(--shadow); padding: 5px; animation: appear .1s ease-out; }
  .menu-title { padding: 7px 9px 10px; color: var(--muted); font-size: 11px; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
  .catalog-menu button { display: flex; align-items: center; gap: 10px; text-align: left; width: 100%; border: 0; padding: 9px; font-size: 12px; white-space: normal; overflow-wrap: anywhere; }
  .catalog-menu button:focus { background: var(--row); outline: 1px solid var(--accent); }
  .menu-action-icon { width: 16px; height: 16px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .menu-action-label { flex: 1; }
  @keyframes appear { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .catalog-menu { animation: none; } }
  dialog { max-width: 440px; background: var(--panel); color: var(--text); border: 1px solid var(--accent); padding: 0; }
  dialog::backdrop { background: var(--shadow); }
  .notice-heading { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; border-bottom: 1px solid var(--line); }
  dialog p { padding: 10px 16px; font-size: 12px; }
</style>
