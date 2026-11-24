<script lang="ts">
  import { tick } from 'svelte'
  import { language, t, renderMessage } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import type { CatalogItem } from '../../catalog/types'
  import { workbench, fittingFailure } from '../../workbench/store.svelte'
  import type { PlanBrowserNavigation } from '../../loadouts/browser.svelte'
  import { BrowserCatalogUnavailable, loadBrowserPage, type PlanBrowserDragSource, type PlanBrowserItem } from '../../loadouts/browser-page'
  let { navigation, active, busy = false, oninstall, onnames, onitemdrag }: {
    navigation: PlanBrowserNavigation; active: boolean; busy?: boolean
    oninstall?: (id: number) => void; onnames?: (items: CatalogItem[]) => void
    onitemdrag?: (event: DragEvent, source: PlanBrowserDragSource) => void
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
      await tick()
      if (current() && browserList) browserList.scrollTop = view.scroll
    } catch (error) {
      if (current()) searchError = error instanceof BrowserCatalogUnavailable
        ? { key: 'characters.plansCatalogUnavailable', params: {} } : fittingFailure(error)
    } finally { if (current()) searching = false }
  }
</script>
  <section class="plan-browser" aria-label={t('workbenchTitle.implants')}>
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
    <div class="catalog-list" bind:this={browserList} onscroll={() => {
      if (!searching && items.length && browserList.clientHeight) browserView.scroll = browserList.scrollTop
    }}>{#each items as item (item.typeId)}
      <button disabled={busy || !oninstall} draggable={active && !busy && !!onitemdrag} data-type-id={item.typeId}
        ondragstart={event => dragItem(event, item)} onclick={() => oninstall?.(item.typeId)}><span>{language.official(item.names, item.englishName)}</span><small>{language.number(item.typeId, { useGrouping: false })}</small></button>
    {/each}</div>
    {#if searching}<p role="status">{t('catalog.loading')}</p>
    {:else if nextOffset !== undefined}<button onclick={() => controller && page(browserView.query, nextOffset, controller)}>{t('catalog.loadMore')}</button>
    {:else if completed && !items.length && workbench.catalogClient.loadout && !searchError && !metadataUnavailable}<p>{t('catalog.noMatches')}</p>{/if}
  </section>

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
  small { display: block; font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
  p { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
  button:focus-visible { outline: 1px solid var(--accent); outline-offset: 1px; }
  @media (max-width: 650px) { .plan-browser { padding: 8px 4px; } }
  @media (max-width: 500px) { .plan-browser { border-right: 0; border-bottom: 1px solid var(--line); } }
</style>
