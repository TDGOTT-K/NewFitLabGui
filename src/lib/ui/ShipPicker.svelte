<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import { t, language } from '../settings/language.svelte'
  import { libraryTree, SHIP_ROOT, FACTION_LOGOS, type LibraryBranch, type LibraryFilter } from '../library/model'
  import type { HullContext } from '../library/hull-context'

  let { hidden, filter, hullName, oncreate, onreveal }: {
    hidden: boolean; filter: LibraryFilter; hullName: (id: number) => string
    oncreate: (context: HullContext) => void; onreveal: (ids: number[]) => void
  } = $props()
  let dialog: HTMLDialogElement
  let opened = $state(false), selection = $state<LibraryFilter>(null)
  let expanded = $state<Set<string>>(new Set())
  let origin: HTMLElement
  let scroll: HTMLDivElement
  const selectedHull = $derived(selection && 'hullId' in selection ? selection.hullId : null)
  const selectedKey = $derived(selection && 'path' in selection ? JSON.stringify(selection.path) : '')

  $effect(() => { if (hidden) close(false) })
  $effect(() => {
    const ids: number[] = []
    const visit = (branch: LibraryBranch) => {
      if (branch.key && !expanded.has(branch.key)) return
      ids.push(...branch.hulls.map(hull => hull.id)); branch.children.forEach(visit)
    }
    if (opened) visit(libraryTree)
    onreveal(ids)
  })
  onDestroy(() => onreveal([]))

  function request(typeId: number) { oncreate({ typeId, origin, x: 0, y: 0 }) }
  export async function open(trigger: HTMLElement) {
    if (hidden || opened) return
    origin = trigger
    // Same explicit-hull distinction as the active old Library creation action.
    if (filter && 'hullId' in filter) { request(filter.hullId); return }
    const path = filter && 'path' in filter ? [...filter.path] : []
    selection = path.length ? { path } : null
    expanded = new Set(path.length ? path.map((_, index) => JSON.stringify(path.slice(0, index + 1))) : [JSON.stringify([SHIP_ROOT])])
    opened = true; dialog.showModal()
    await tick()
    if (!opened || !dialog.open) return
    const selected = scroll.querySelector<HTMLButtonElement>('button.active')
    if (selected) scroll.scrollTop += selected.getBoundingClientRect().top - scroll.getBoundingClientRect().top
  }
  function close(restore = true) {
    opened = false
    if (dialog?.open) dialog.close()
    if (restore && origin?.isConnected && origin.checkVisibility()) origin.focus({ preventScroll: true })
  }
  function toggle(key: string, value: boolean) {
    const next = new Set(expanded)
    if (value) next.add(key); else next.delete(key)
    expanded = next // Picker expansion is local: never write Library preferences.
  }
  function next() {
    if (selectedHull === null || !opened) return
    const id = selectedHull
    close(false); request(id)
  }
</script>

<svelte:window onhashchange={() => close(false)} />

{#snippet branches(branch: LibraryBranch)}
  {#each branch.children as child (child.key)}
    <details data-branch={child.key} open={expanded.has(child.key)} ontoggle={event => toggle(child.key, event.currentTarget.open)}>
      <summary>
        <button type="button" data-library-filter={'g:' + child.key} class:active={selectedKey === child.key}
          aria-pressed={selectedKey === child.key} aria-expanded={expanded.has(child.key)}
          onclick={event => { event.preventDefault(); selection = { path: [...child.path] }; toggle(child.key, !expanded.has(child.key)) }}>
          {#if FACTION_LOGOS[child.name]}
            <img src="https://images.evetech.net/corporations/{FACTION_LOGOS[child.name]}/logo?size=64" alt="" loading="lazy" />
          {/if}
          <span>{language.branch(child)}</span>
        </button>
      </summary>
      <div class="library-tree-children">{@render branches(child)}</div>
    </details>
  {/each}
  {#each branch.hulls as hull (hull.id)}
    <button type="button" data-library-filter={'h:' + hull.id} data-ship-id={hull.id} class:active={selectedHull === hull.id}
      aria-pressed={selectedHull === hull.id} onclick={() => { selection = { hullId: hull.id } }}>
      <img src="https://images.evetech.net/types/{hull.id}/icon?size=32" alt="" loading="lazy" />
      <span>{hullName(hull.id)}</span>
    </button>
  {/each}
{/snippet}

<button id="new-personal-fit" onclick={event => open(event.currentTarget)}>{t('personal.new')}</button>
<dialog id="hull-picker-dialog" bind:this={dialog} aria-label={t('personal.pick')}
  oncancel={event => { event.preventDefault(); close() }} onclose={() => { if (opened && !dialog.open) close() }}>
  <div class="flow-head"><b>{t('libraryHull.title', { hull: t('personal.pick') })}</b>
    <button type="button" aria-label={t('personal.cancel')} onclick={() => close()}>×</button></div>
  <div class="flow-body">
    <div id="new-fit-hull-picker" class="library-hull-picker">
      <div class="library-nav-heading">{language.branch({ name: SHIP_ROOT })}</div>
      <div class="library-tree-scroll" bind:this={scroll}>{#if opened}{@render branches(libraryTree)}{/if}</div>
    </div>
    <div class="new-fit-hull-actions"><span id="new-fit-hull-name">{selectedHull === null ? t('libraryHull.select') : hullName(selectedHull)}</span>
      <button type="button" id="new-fit-hull-next" disabled={selectedHull === null} onclick={next}>{t('libraryHull.next')}</button></div>
  </div>
  <p></p>
</dialog>

<style>
  dialog, dialog :global(*) { box-sizing: border-box; }
  dialog { width: 620px; max-width: calc(100vw - 30px); max-height: 85vh; padding: 0; border: 1px solid var(--accent); background: var(--panel); color: var(--text); box-shadow: 0 20px 90px var(--dialog-shadow); }
  dialog::backdrop { background: var(--shadow); }
  .flow-head { display: flex; justify-content: space-between; align-items: center; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  .flow-body { padding: 16px; max-height: 65vh; overflow: auto; scrollbar-width: thin; }
  .library-nav-heading { padding: 12px; color: var(--text); font-size: 12px; border-bottom: 1px solid var(--line); }
  .library-tree-scroll { height: 340px; max-height: 42vh; overflow: auto; scrollbar-width: thin; padding: 8px; }
  .library-tree-scroll button { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; padding: 8px; text-align: left; min-height: 34px; font-size: 12px; background: transparent; color: var(--text); }
  .library-tree-scroll button.active { background: color-mix(in srgb, var(--accent) 15%, transparent); color: var(--accent); }
  .library-tree-scroll button:hover { background: color-mix(in srgb, var(--accent) 8%, transparent); }
  .library-tree-scroll button > span { flex: 1; overflow-wrap: anywhere; }
  .library-tree-scroll button > img { width: 24px; height: 24px; object-fit: contain; }
  summary { cursor: pointer; display: flex; align-items: center; list-style: none; padding: 7px 6px; color: var(--muted); font-size: 12px; user-select: none; }
  summary:hover { color: var(--text); background: var(--row); }
  summary::before { content: '▸'; color: var(--muted); width: 12px; flex-shrink: 0; font-size: 11px; }
  details[open] > summary::before { content: '▾'; }
  summary > button { flex: 1; min-width: 0; }
  details details { margin-left: 12px; }
  .library-tree-children { padding-left: 14px; }
  .new-fit-hull-actions { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 12px; }
  #new-fit-hull-name { min-width: 0; overflow-wrap: anywhere; }
</style>
