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

  // Future region components mount here without owning navigation, metadata or status.
  let { browser, slots, inspector, reentryScroll }: {
    browser?: Snippet; slots?: Snippet; inspector?: Snippet; reentryScroll?: WorkbenchScroll
  } = $props()
  const initialScroll = untrack(() => reentryScroll)
  const owner = untrack(() => workbench.viewOwner)
  const ownsScroll = () => workbench.viewOwner === owner
  const fittingScroll = pendingOffset(initialScroll?.fitting, ownsScroll)
  let fitting: HTMLElement
  let inspectorPane: HTMLElement
  let equipmentBrowser = $state<EquipmentBrowser>()
  const slotsReady = () => fittingScroll.restore(fitting)
  export function readScroll(): WorkbenchScroll {
    return { fitting: fittingScroll.read(fitting), inspector: readOffset(inspectorPane), tree: equipmentBrowser?.readScroll() }
  }
  onMount(() => {
    if (!initialScroll && !workbench.personalStatus) workbench.retain()
    if (ownsScroll()) restoreOffset(inspectorPane, initialScroll?.inspector)
    if (slots) slotsReady()
  })
  // Hiding this view does not discard its store-owned draft or queued edits.
  // Only an explicit guarded replacement/quit, undo or catalog switch cancels.
  onDestroy(() => { workbench.endEquipmentDrag(); itemInfo.close(false) })
  const infoInputVersion = $derived(workbench.computation.inputVersion)
  $effect(() => {
    // Old scheduleAnalysis retires details when the editable calculation is
    // invalidated, not when a reply arrives. Preview reads and view-only actions
    // do not advance this store-owned input lifetime.
    infoInputVersion
    untrack(() => itemInfo.close())
  })
</script>

<svelte:window onblur={() => workbench.endEquipmentDrag()} onhashchange={() => workbench.endEquipmentDrag()}
  ondragend={() => workbench.endEquipmentDrag()} ondrop={() => workbench.endEquipmentDrag()}
  onkeydown={event => { if (event.key === 'Escape') workbench.endEquipmentDrag() }}
  ondragover={event => {
    if (workbench.equipmentPreview.current?.source === 'drag' && !(event.target instanceof Element && event.target.closest('#slots .slot'))) workbench.equipmentPreview.cancel()
  }}
  ondragleave={event => { if (!event.relatedTarget && !event.clientX && !event.clientY) workbench.equipmentPreview.cancel() }} />

<main id="editor-page" aria-label={personalLibrary.bridge ? t('personal.workbench') : t('workbench.fixtureLabel')}>
  <WorkbenchTitle />
  <div class="workspace">
    <aside class="browser" aria-label={t('catalog.browserTitle')} class:unload-drop-target={!!workbench.activeDrag?.source}
      ondragover={event => {
        workbench.equipmentPreview.cancel()
        workbench.activeDrag?.over(event, 'browser')
      }} ondrop={event => workbench.dropEquipment(event, 'browser')}>
      {#if browser}{@render browser()}{:else}<EquipmentBrowser bind:this={equipmentBrowser} reentryOffset={initialScroll?.tree} {ownsScroll} />{/if}
    </aside>
    <section class="fitting" bind:this={fitting} aria-label={t('slots.title')}
      onscroll={fittingScroll.cancel} onwheel={fittingScroll.cancel} ondrop={event => workbench.dropEquipment(event)}
      ondragover={event => {
        workbench.equipmentPreview.cancel()
        workbench.activeDrag?.over(event, null)
      }}>
      {#if slots}{@render slots()}{:else}<FittingSlots onLayoutReady={slotsReady} />{/if}
    </section>
    <aside class="inspector" bind:this={inspectorPane} class:install-preview-active={!!workbench.equipmentPreview.result} aria-label={t('workbench.inspectorLabel')}>
      {#if inspector}{@render inspector()}{:else}<FittingInspector />{/if}
    </aside>
  </div>
  <WorkbenchStatus />
</main>
<ItemInfoWindow />

<style>
  main, main :global(*) { box-sizing: border-box; }
  main { height: calc(100vh - 68px); display: flex; flex-direction: column; padding: 12px 14px 10px; min-height: 0; width: 100%; margin: 0; }
  .workspace { display: grid; grid-template-columns: 300px minmax(330px, 1fr) 260px; min-height: 0; flex: 1; border: 1px solid var(--line); background: var(--panel); }
  .browser, .fitting, .inspector { min-width: 0; min-height: 0; overflow: auto; }
  .fitting { scrollbar-width: thin; scrollbar-gutter: stable; overflow-anchor: none; }
  .browser { display: flex; flex-direction: column; overflow: hidden; border-right: 1px solid var(--line); }
  .browser.unload-drop-target { outline: 1px dashed var(--hot); outline-offset: -3px; }
  .inspector { border-left: 1px solid var(--line); scrollbar-width: thin; scrollbar-color: var(--line) transparent; scrollbar-gutter: stable; overflow-anchor: none; }
  @media (max-width: 1100px) { .workspace { grid-template-columns: 260px minmax(300px, 1fr) 220px; } }
  @media (max-width: 820px) { .workspace { grid-template-columns: 240px minmax(0, 1fr); } .inspector { grid-column: 1 / -1; border-left: 0; border-top: 1px solid var(--line); display: grid; grid-template-columns: 220px minmax(0, 1fr); grid-template-rows: auto auto auto auto; align-content: start; } }
</style>
