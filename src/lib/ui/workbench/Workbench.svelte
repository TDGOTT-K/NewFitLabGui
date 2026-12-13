<script lang="ts">
  import { t } from "../../settings/language.svelte"
  import { personalLibrary } from '../../library/personal.svelte'
  import { onDestroy, onMount, untrack, type Snippet } from 'svelte'
  import { workbench } from '../../workbench/store.svelte'
  import WorkbenchTitle from './WorkbenchTitle.svelte'
  import WorkbenchStatus from './WorkbenchStatus.svelte'
  import EquipmentBrowser from './EquipmentBrowser.svelte'
  import FittingInspector from './FittingInspector.svelte'
  import FittingSlots from './FittingSlots.svelte'
  import ItemInfoWindow from '../ItemInfoWindow.svelte'
  import { itemInfo } from '../../item-info/state.svelte'
  import { pendingOffset, readOffset, restoreOffset, type WorkbenchScroll } from './pane-scroll'
  import { WorkbenchColumns } from './columns.svelte'

  // Future region components mount here without owning navigation, metadata or status.
  let { browser, slots, inspector, reentryScroll }: {
    browser?: Snippet; slots?: Snippet; inspector?: Snippet; reentryScroll?: WorkbenchScroll
  } = $props()
  const initialScroll = untrack(() => reentryScroll)
  const owner = untrack(() => workbench.viewOwner)
  const ownsScroll = () => workbench.viewOwner === owner
  const fittingScroll = pendingOffset(initialScroll?.fitting, ownsScroll)
  const columns = new WorkbenchColumns()
  const sides = ['left', 'right'] as const
  let workspace: HTMLElement
  let fitting: HTMLElement
  let inspectorPane: HTMLElement
  let equipmentBrowser = $state<EquipmentBrowser>()
  const slotsReady = () => fittingScroll.restore(fitting)
  export function readScroll(): WorkbenchScroll {
    return { fitting: fittingScroll.read(fitting), inspector: readOffset(inspectorPane), tree: equipmentBrowser?.readScroll() }
  }
  onMount(() => {
    const detach = columns.attach(workspace)
    if (!initialScroll && !workbench.personalStatus) workbench.retain()
    if (ownsScroll()) restoreOffset(inspectorPane, initialScroll?.inspector)
    if (slots) slotsReady()
    return detach
  })
  // Hiding this view does not discard its store-owned draft or queued edits.
  // Only an explicit guarded replacement/quit, undo or catalog switch cancels.
  onDestroy(() => { workbench.equipmentDrag = null; workbench.equipmentPreview.cancel(); itemInfo.close(false) })
  const infoInputVersion = $derived(workbench.computation.inputVersion)
  $effect(() => {
    // Old scheduleAnalysis retires details when the editable calculation is
    // invalidated, not when a reply arrives. Preview reads and view-only actions
    // do not advance this store-owned input lifetime.
    infoInputVersion
    untrack(() => itemInfo.close())
  })
</script>

<svelte:window onblur={() => workbench.equipmentPreview.cancel()} onhashchange={() => workbench.equipmentPreview.cancel()}
  ondragend={() => workbench.equipmentPreview.cancel()}
  onkeydown={event => { if (event.key === 'Escape') workbench.equipmentPreview.cancel() }}
  ondragover={event => {
    if (workbench.equipmentPreview.current?.source === 'drag' && !(event.target instanceof Element && event.target.closest('#slots .slot'))) workbench.equipmentPreview.cancel()
  }}
  ondragleave={event => { if (!event.relatedTarget && !event.clientX && !event.clientY) workbench.equipmentPreview.cancel() }} />

<main id="editor-page" aria-label={personalLibrary.bridge ? t('personal.workbench') : t('workbench.fixtureLabel')}>
  <WorkbenchTitle />
  <div class="workspace" bind:this={workspace}>
    <aside class="browser" aria-label={t('catalog.browserTitle')}>
      {#if browser}{@render browser()}{:else}<EquipmentBrowser bind:this={equipmentBrowser} reentryOffset={initialScroll?.tree} {ownsScroll} />{/if}
    </aside>
    <section class="fitting" bind:this={fitting} aria-label={t('slots.title')}
      onscroll={fittingScroll.cancel} onwheel={fittingScroll.cancel} ondrop={event => workbench.dropEquipment(event)}
      ondragover={event => { if (workbench.equipmentDrag !== null) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy' } }}>
      {#if slots}{@render slots()}{:else}<FittingSlots onLayoutReady={slotsReady} />{/if}
    </section>
    <aside class="inspector" bind:this={inspectorPane} class:install-preview-active={!!workbench.equipmentPreview.result} aria-label={t('workbench.inspectorLabel')}>
      {#if inspector}{@render inspector()}{:else}<FittingInspector />{/if}
    </aside>
    {#each sides as side}
      {@const width = columns.widths?.[side]}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (Focusable ARIA window splitter.) -->
      <div class="workspace-splitter" class:dragging={columns.drag?.side === side} hidden={width === undefined}
        role="separator" tabindex="0" aria-orientation="vertical" title={t('workbench.resizeHint')}
        aria-label={side === 'left' ? t('workbench.resizeBrowser') : t('workbench.resizeInspector')}
        aria-valuemin="200" aria-valuemax={width === undefined ? undefined : Math.floor(columns.maximum(side))}
        aria-valuenow={width === undefined ? undefined : Math.round(width)}
        style:left={columns.position(side)}
        onpointerdown={event => columns.start(side, event)} onpointermove={event => columns.move(event)}
        onpointerup={event => columns.finish(event)} onlostpointercapture={event => columns.finish(event)}
        onkeydown={event => columns.key(side, event)} ondblclick={() => columns.reset()}></div>
    {/each}
  </div>
  <WorkbenchStatus />
</main>
<ItemInfoWindow />

<style>
  main, main :global(*) { box-sizing: border-box; }
  main { height: calc(100vh - 68px); display: flex; flex-direction: column; padding: 12px 14px 10px; min-height: 0; width: 100%; margin: 0; }
  .workspace { position: relative; display: grid; grid-template-columns: 300px minmax(330px, 1fr) 260px; min-height: 0; flex: 1; border: 1px solid var(--line); background: var(--panel); }
  .workspace-splitter { position: absolute; top: 0; bottom: 0; width: 9px; transform: translateX(-50%); z-index: 10; cursor: col-resize; touch-action: none; }
  .workspace-splitter[hidden] { display: none; }
  .workspace-splitter::before { content: ''; position: absolute; left: 4px; inset-block: 0; width: 1px; background: transparent; }
  .workspace-splitter:is(:hover, .dragging, :focus-visible)::before { background: var(--accent); box-shadow: 0 0 5px color-mix(in srgb, var(--accent) 40%, transparent); }
  :global(body:has(.workspace-splitter.dragging)) { cursor: col-resize; user-select: none; }
  :global(body:has(.workspace-splitter.dragging) *) { cursor: col-resize !important; }
  .browser, .fitting, .inspector { min-width: 0; min-height: 0; overflow: auto; }
  .fitting { scrollbar-width: thin; scrollbar-gutter: stable; overflow-anchor: none; }
  .browser { display: flex; flex-direction: column; overflow: hidden; border-right: 1px solid var(--line); }
  .inspector { border-left: 1px solid var(--line); scrollbar-width: thin; scrollbar-color: var(--line) transparent; scrollbar-gutter: stable; overflow-anchor: none; }
  @media (max-width: 1100px) { .workspace { grid-template-columns: 260px minmax(300px, 1fr) 220px; } }
  @media (max-width: 820px) {
    .workspace { grid-template-columns: 240px minmax(0, 1fr); grid-template-rows: repeat(2, minmax(240px, 1fr)); }
    .inspector { grid-column: 1 / -1; border-left: 0; border-top: 1px solid var(--line); display: grid; grid-template-columns: 220px minmax(0, 1fr); grid-template-rows: auto auto auto auto; align-content: start; }
  }
</style>
