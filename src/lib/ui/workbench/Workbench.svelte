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

  // Future region components mount here without owning navigation, metadata or status.
  let { browser, slots, inspector }: { browser?: Snippet; slots?: Snippet; inspector?: Snippet } = $props()
  onMount(() => { if (!workbench.personalStatus) workbench.retain() })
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
  <div class="workspace">
    <aside class="browser" aria-label={t('catalog.browserTitle')}>
      {#if browser}{@render browser()}{:else}<EquipmentBrowser />{/if}
    </aside>
    <section class="fitting" aria-label={t('slots.title')} ondrop={event => workbench.dropEquipment(event)}
      ondragover={event => { if (workbench.equipmentDrag !== null) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy' } }}>
      {#if slots}{@render slots()}{:else}<FittingSlots />{/if}
    </section>
    <aside class="inspector" class:install-preview-active={!!workbench.equipmentPreview.result} aria-label={t('workbench.inspectorLabel')}>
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
  .inspector { border-left: 1px solid var(--line); scrollbar-width: thin; scrollbar-color: var(--line) transparent; scrollbar-gutter: stable; overflow-anchor: none; }
  @media (max-width: 1100px) { .workspace { grid-template-columns: 260px minmax(300px, 1fr) 220px; } }
  @media (max-width: 820px) { .workspace { grid-template-columns: 240px minmax(0, 1fr); } .inspector { grid-column: 1 / -1; border-left: 0; border-top: 1px solid var(--line); display: grid; grid-template-columns: 220px minmax(0, 1fr); grid-template-rows: auto auto auto auto; align-content: start; } }
</style>
