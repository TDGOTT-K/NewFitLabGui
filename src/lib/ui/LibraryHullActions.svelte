<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte'
  import { t } from '../settings/language.svelte'
  import { defaultCatalogClient } from '../catalog/adapter'
  import type { HullContext } from '../library/hull-context'
  import { workbench } from '../workbench/store.svelte'
  import { itemInfo, type ItemInfoRequest } from '../item-info/state.svelte'
  import ItemInfoWindow from './ItemInfoWindow.svelte'
  import EftDialog from './EftDialog.svelte'
  import type { PersonalFit } from '../library/personal.svelte'

  let { context = $bindable(null), request = $bindable(null), hidden, hullName, onimport, onsaved, oncreationchange = () => {} }: {
    context: HullContext | null; request?: HullContext | null; hidden: boolean; hullName: (id: number) => string; onimport: () => void
    onsaved: (record: PersonalFit) => void
    oncreationchange?: (typeId: number | null) => void
  } = $props()
  let menu = $state<HTMLDivElement>()
  let position = $state({ x: 8, y: 8 })
  let creation = $state.raw<HullContext | null>(null)
  let dialog: HTMLDialogElement
  let nameInput: HTMLInputElement
  let addTag: HTMLButtonElement
  let tagInput = $state<HTMLInputElement>()
  let name = $state(''), tags = $state<string[]>([])
  let tagIndex = $state<number | null>(null), tag = $state('')
  let invalid = $state(false), busy = $state(false)
  let pending: AbortController | null = null
  let ownedInfo: ItemInfoRequest | null = null
  const pixels = (value: number) => `${value}px`

  $effect(() => {
    const current = context, element = menu
    if (!current || hidden || !element) return
    let active = true
    const place = () => {
      if (!active || context !== current) return
      position = { x: Math.max(8, Math.min(current.x, innerWidth - element.offsetWidth - 8)),
        y: Math.max(8, Math.min(current.y, innerHeight - element.offsetHeight - 8)) }
    }
    // Official/translated names can resize an open menu without another click.
    const observer = new ResizeObserver(place); observer.observe(element)
    void tick().then(() => {
      if (!active || context !== current) return
      place(); element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    })
    return () => { active = false; observer.disconnect() }
  })
  $effect(() => { if (hidden) { textImport = false; closeMenu(false); closeCreation(false); closeInfo() } })
  $effect(() => oncreationchange(creation?.typeId ?? null))
  $effect(() => {
    const current = request
    if (!current) return
    request = null
    untrack(() => { if (!hidden) void create(current) })
  })
  onDestroy(() => { pending?.abort(); closeInfo() })

  function focus(origin: HTMLElement | undefined) {
    if (origin?.isConnected && origin.checkVisibility()) origin.focus({ preventScroll: true })
  }
  function closeMenu(restore = true) {
    const origin = context?.origin
    context = null
    if (restore) focus(origin)
  }
  function outside(event: PointerEvent | WheelEvent) {
    if (context && event.target instanceof Node && !menu?.contains(event.target)) closeMenu(false)
  }
  function keyboard(event: KeyboardEvent) {
    if (!context || hidden || event.isComposing || event.defaultPrevented) return
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      closeMenu(); return
    }
    if (!(event.target instanceof Node) || !menu?.contains(event.target) || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const choices = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], index = choices.indexOf(event.target as HTMLButtonElement)
    choices[event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length]?.focus()
  }
  function closeInfo() { if (ownedInfo && itemInfo.request === ownedInfo) itemInfo.close(false); ownedInfo = null }
  function info() {
    const current = context
    if (!current) return
    closeMenu()
    itemInfo.open(current.typeId, defaultCatalogClient, current.origin, true)
    ownedInfo = itemInfo.request
  }
  async function create(current = context) {
    if (!current) return
    closeMenu(); closeInfo()
    creation = current; name = `${hullName(current.typeId)} · ${t('personal.defaultName')}`.slice(0, 120)
    tags = []; tagIndex = null; invalid = false; busy = false
    dialog.showModal()
    await tick()
    if (creation === current && dialog.open) { nameInput.focus(); nameInput.select() }
  }
  function closeCreation(restore = true) {
    const origin = creation?.origin
    creation = null; pending?.abort(); pending = null; busy = false
    if (dialog?.open) dialog.close()
    if (restore) focus(origin)
  }
  async function editTag(index: number) {
    if (busy || tagIndex !== null) return
    tagIndex = index; tag = tags[index] ?? ''
    await tick(); tagInput?.focus()
  }
  function finishTag(commit: boolean) {
    if (tagIndex === null) return
    const index = tagIndex, value = tag.trim(), next = [...tags]
    tagIndex = null
    if (!commit) return
    if (value) next[index] = value
    else if (index < next.length) next.splice(index, 1)
    tags = [...new Set(next)]
  }
  function tagKey(event: KeyboardEvent) {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    finishTag(event.key === 'Enter'); void tick().then(() => addTag.focus())
  }
  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (!creation || busy) return
    if (!name.trim()) { invalid = true; nameInput.focus(); return }
    finishTag(true)
    const current = creation, controller = new AbortController()
    pending = controller; busy = true; invalid = false
    const approved = await workbench.newPersonal(current.typeId, name.trim(), { tags: [...tags], signal: controller.signal })
    if (creation !== current || controller.signal.aborted) return
    pending = null; busy = false
    if (approved) { closeCreation(false); location.hash = '#fitting' }
  }
  let textImport = $state(false)
  function importFit() { closeCreation(); onimport() }
  function importText() {
    if (!creation || busy || hidden) return
    closeCreation()
    textImport = true
  }
</script>

<svelte:window onkeydown={keyboard} onpointerdown={outside} onwheel={outside} onresize={() => closeMenu(false)}
  onhashchange={() => { closeMenu(false); closeCreation(false); closeInfo() }} />

{#if context && !hidden}
  <div id="library-hull-menu" role="menu" aria-label={hullName(context.typeId)} bind:this={menu}
    style:left={pixels(position.x)} style:top={pixels(position.y)}>
    <div class="menu-title">{hullName(context.typeId)}</div>
    <button role="menuitem" onclick={() => create()}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v5h16v-5M12 3v12m-4-4 4 4 4-4" /></svg>
      <span>{t('libraryHull.new')}</span>
    </button>
    <button role="menuitem" onclick={info}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v5h16v-5M12 3v12m-4-4 4 4 4-4" /></svg>
      <span>{t('libraryHull.info')}</span>
    </button>
  </div>
{/if}

<dialog id="create-fit-dialog" bind:this={dialog} aria-labelledby="create-fit-title" aria-busy={busy}
  oncancel={event => { event.preventDefault(); closeCreation() }} onclose={() => { if (!dialog.open && creation) closeCreation() }}>
  <div class="flow-head"><b id="create-fit-title">{t('libraryHull.title', { hull: creation ? hullName(creation.typeId) : '' })}</b>
    <button type="button" aria-label={t('personal.cancel')} onclick={() => closeCreation()}>×</button></div>
  <div class="flow-body">
    <form id="create-fit-form" onsubmit={submit}>
      <label>{t('libraryHull.nameLabel')}<input id="create-fit-name" aria-label={t('workbenchTitle.name')} maxlength="120" required
        bind:this={nameInput} bind:value={name} disabled={busy} aria-invalid={invalid} /></label>
      <div class="create-tags-label">{t('libraryHull.tags')}</div>
      <div id="create-fit-tags">
        {#each tags as value, index (index)}
          {#if tagIndex === index}
            <input class="fit-tag-input" aria-label={t('workbenchTitle.tags')} maxlength="40" bind:this={tagInput} bind:value={tag}
              onblur={() => finishTag(true)} onkeydown={tagKey} />
          {:else}
            <button type="button" class="fit-tag" disabled={busy} title={t('workbenchTitle.editTag')}
              onclick={() => editTag(index)} translate="no">{value}</button>
          {/if}
        {/each}
        {#if tagIndex === tags.length}
          <input class="fit-tag-input" aria-label={t('workbenchTitle.tags')} maxlength="40" bind:this={tagInput} bind:value={tag}
            onblur={() => finishTag(true)} onkeydown={tagKey} />
        {/if}
        <button type="button" class="add-fit-tag" bind:this={addTag} aria-label={t('workbenchTitle.addTag')}
          hidden={tagIndex === tags.length} disabled={busy || tags.length >= 30} onclick={() => editTag(tags.length)}>＋</button>
      </div>
      <div class="create-fit-actions"><button type="submit" disabled={busy}>{t('libraryHull.create')}</button>
        <div class="create-fit-imports">
          <button type="button" disabled={busy} onclick={importText}>{t('eft.fromText')}</button>
          <button type="button" disabled={busy} onclick={importFit}>{t('share.importTitle')}</button>
          <button type="button" disabled={busy} onclick={importFit}>{t('library.importImage')}</button>
        </div>
      </div>
    </form>
  </div>
  <p id="create-fit-error" role={invalid ? 'alert' : undefined}>{invalid ? t('libraryHull.required') : ''}</p>
</dialog>

{#if textImport && !hidden}<EftDialog dismiss={() => { textImport = false }} saved={onsaved} />{/if}
{#if !hidden}<ItemInfoWindow />{/if}

<style>
  #library-hull-menu, dialog, dialog :global(*) { box-sizing: border-box; }
  #library-hull-menu { position: fixed; z-index: 100; width: 250px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; background: var(--panel); border: 1px solid var(--floating-border); box-shadow: 0 14px 50px var(--shadow); padding: 5px; animation: appear .1s ease-out; }
  .menu-title { padding: 7px 9px 10px; color: var(--muted); font-size: 11px; border-bottom: 1px solid var(--line); margin-bottom: 4px; overflow-wrap: anywhere; }
  #library-hull-menu button { display: flex; align-items: center; gap: 10px; text-align: left; width: 100%; border: 0; padding: 9px; font-size: 12px; white-space: normal; overflow-wrap: anywhere; }
  #library-hull-menu button:focus { background: var(--row); outline: 1px solid var(--accent); }
  #library-hull-menu svg { width: 16px; height: 16px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  #library-hull-menu button span { flex: 1; }
  @keyframes appear { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { #library-hull-menu { animation: none; } }
  dialog { width: 620px; max-width: calc(100vw - 30px); max-height: 85vh; padding: 0; border: 1px solid var(--accent); background: var(--panel); color: var(--text); box-shadow: 0 20px 90px var(--dialog-shadow); }
  dialog::backdrop { background: var(--shadow); }
  .flow-head { display: flex; justify-content: space-between; align-items: center; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  .flow-head b { min-width: 0; overflow-wrap: anywhere; }
  .flow-body { padding: 16px; max-height: 65vh; overflow: auto; scrollbar-width: thin; }
  label { display: block; color: var(--muted); font-size: 12px; }
  input { width: 100%; padding: 10px; margin: 6px 0 12px; background: var(--bg); color: var(--text); border: 1px solid var(--line); }
  .create-tags-label { font-size: 12px; color: var(--muted); margin-bottom: 8px; }
  #create-fit-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-height: 34px; margin-top: 2px; }
  .fit-tag { font-size: 13px; line-height: 22px; padding: 5px 10px; color: var(--muted); background: color-mix(in srgb, var(--accent) 5%, transparent); overflow-wrap: anywhere; max-width: 100%; }
  .fit-tag:hover { background: var(--row); }
  .add-fit-tag { min-width: 34px; min-height: 34px; font-size: 22px; line-height: 24px; padding: 4px 8px; border-color: transparent; color: var(--muted); }
  .add-fit-tag:hover { color: var(--accent); border-color: var(--line); }
  .fit-tag-input { width: 210px; max-width: 100%; min-height: 34px; margin: 6px 0 0; font-size: 13px; padding: 5px 8px; }
  [hidden] { display: none; }
  .create-fit-actions { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 16px; flex-wrap: wrap; }
  .create-fit-imports { display: flex; gap: 6px; margin-left: auto; flex-wrap: wrap; }
  #create-fit-error { color: var(--danger); padding: 0 16px; }
</style>
