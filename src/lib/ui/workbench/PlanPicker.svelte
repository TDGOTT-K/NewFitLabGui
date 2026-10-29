<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { t } from '../../settings/language.svelte'
  import { workbench } from '../../workbench/store.svelte'
  import { loadoutDrafts } from '../../loadouts/draft.svelte'
  import { readPlans, type LoadoutLibrary, type LoadoutPlan } from '../../loadouts/model'
  import { matchesPickerName, pickerButtonIndex, PlanPickerRead } from '../../loadouts/picker'

  let { anchor, open = $bindable(false), busy = $bindable(false), onmanage }: {
    anchor?: HTMLButtonElement; open?: boolean; busy?: boolean; onmanage: () => void
  } = $props()
  let panel: HTMLDivElement
  let input = $state<HTMLInputElement>()
  let search = $state('')
  let loaded = $state<LoadoutLibrary | null>(null)
  let problem = $state<'corrupt' | 'unavailable' | null>(null)
  let left = $state(8), top = $state(8)
  let owner: (() => boolean) | null = null
  let action: AbortController | null = null
  const reads = new PlanPickerRead()
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }
  const blocked = $derived(!!workbench.transition || workbench.transitionBusy || workbench.saving || !!workbench.deletingId || workbench.editorDeleted || loadoutDrafts.fitting.busy)
  const emptyInput = $derived(workbench.input.implants.length === 0 && workbench.input.boosters.length === 0)
  const pixels = (value: number) => value + 'px'
  function position() {
    if (!open || !anchor?.isConnected || !panel?.isConnected) return
    const rect = anchor.getBoundingClientRect()
    left = Math.max(8, Math.min(rect.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8))
    top = Math.max(8, Math.min(rect.bottom + 5, innerHeight - panel.offsetHeight - 8))
  }
  function close(focus = false) {
    open = false; owner = null; reads.cancel()
    if (panel?.matches(':popover-open')) panel.hidePopover()
    if (focus && anchor?.isConnected) anchor.focus({ preventScroll: true })
  }
  export async function toggle() {
    if (open) { close(true); return }
    if (busy || blocked || !anchor?.isConnected || document.querySelector('dialog[open]')) return
    const id = workbench.fit.id, revision = workbench.revision, catalog = workbench.catalogClient, engine = workbench.engineClient
    const fitting = JSON.stringify(workbench.fitting), route = location.hash
    const current = (): boolean => owner === current && open && !!anchor?.isConnected && !!panel?.isConnected && panel.matches(':popover-open') &&
      workbench.fit.id === id && workbench.revision === revision && workbench.catalogClient === catalog &&
      workbench.engineClient === engine && JSON.stringify(workbench.fitting) === fitting && location.hash === route && !blocked
    owner = current; search = ''; loaded = null; problem = null; open = true
    panel.showPopover(); position()
    // Render the loading state before the independent GUI library read.
    await tick()
    const result = await reads.load(() => readPlans(storage), current)
    if (!result) return
    if (result.status === 'ok') loaded = result.data
    else problem = result.status
    await tick()
    if (current()) { position(); if (loaded) input?.focus({ preventScroll: true }) }
  }
  $effect(() => { if (open && owner && !owner()) close() })
  async function choose(plan: LoadoutPlan | null) {
    if (busy || blocked || workbench.fitting.share || !loaded || !owner?.()) return
    const selected = plan ? structuredClone($state.snapshot(plan)) : { id: 'no-plan', name: t('workbenchTitle.noPlan'), items: [] }
    const revision = loaded.revision
    // Dismiss before invoking any owner. The editor draft is neither selected nor cleared.
    close(true)
    const latest = readPlans(storage)
    if (latest.status !== 'ok') {
      workbench.message = { key: latest.status === 'corrupt' ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable', params: {} }; return
    }
    if (latest.data.revision !== revision || (plan && !latest.data.plans.some(p => p.id === selected.id && JSON.stringify(p) === JSON.stringify(selected)))) {
      workbench.message = { key: 'loadouts.conflict', params: {} }; return
    }
    busy = true
    const controller = new AbortController(); action = controller
    try { await workbench.applyLoadout(selected, { signal: controller.signal }) }
    finally { if (action === controller) action = null; busy = false }
  }
  function manage() {
    if (busy || blocked || !owner?.()) return
    close(true); onmanage()
  }
  function key(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true) }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const buttons = [...panel.querySelectorAll<HTMLButtonElement>('button')].filter(button => !button.hidden && !button.disabled)
      buttons[pickerButtonIndex(buttons.length, buttons.indexOf(document.activeElement as HTMLButtonElement), event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }
  onMount(() => {
    const route = () => { action?.abort(); close() }
    window.addEventListener('hashchange', route)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      action?.abort(); reads.cancel(); window.removeEventListener('hashchange', route)
      window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true)
    }
  })
</script>

<div id="plan-picker" class="loadout-quick" bind:this={panel} popover="auto" role="menu" tabindex="-1" aria-label={t('workbenchTitle.implantPlan')}
  style:left={pixels(left)} style:top={pixels(top)} onkeydown={key}
  ontoggle={event => { if (event.newState === 'closed' && !panel.matches(':popover-open')) close() }}
  onfocusout={event => { if (event.relatedTarget instanceof Node && !panel.contains(event.relatedTarget) && event.relatedTarget !== anchor) close() }}>
  {#if problem}<div class="plan-picker-error" role="alert">{problem === 'corrupt' ? t('loadouts.libraryCorrupt') : t('loadouts.libraryUnavailable')}</div>
  {:else if !loaded}<div class="plan-picker-title" role="status">{t('planPicker.loading')}</div>
  {:else}
    <input class="loadout-search" bind:this={input} bind:value={search} aria-label={t('planPicker.searchLabel')} placeholder={t('planPicker.search')} oninput={() => { void tick().then(position) }} />
    <button class="loadout-clear" role="menuitemradio" aria-checked={emptyInput} disabled={busy || blocked || !!workbench.fitting.share} onclick={() => choose(null)}>
      <span class="loadout-action-icon" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="10" cy="10" r="7"/><path d="m5 5 10 10"/></svg></span>{t('planPicker.clear')}
    </button>
    <div class="loadout-list-label">{t('planPicker.saved')}</div>
    {#each loaded.plans as plan (plan.id)}
      <button class="loadout-plan-option" data-plan-id={plan.id} hidden={!matchesPickerName(plan.name, search)} role="menuitemradio" aria-checked="false"
        disabled={busy || blocked || !!workbench.fitting.share} onclick={() => choose(plan)}><span translate="no">{plan.name}</span></button>
    {/each}
    <button class="loadout-manage" role="menuitem" disabled={busy || blocked} onclick={manage}>
      <span class="loadout-action-icon" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 5h14M3 10h14M3 15h14"/><path d="M7 3v4m6 1v4m-7 1v4" stroke-width="3"/></svg></span>{t('planPicker.manage')}
    </button>
  {/if}
</div>

<style>
  .loadout-quick { position: fixed; inset: auto; margin: 0; padding: 5px; width: 240px; max-width: min(340px, calc(100vw - 16px)); max-height: min(450px, 80vh, calc(100vh - 16px)); overflow: auto; background: var(--panel); color: var(--text); border: 1px solid var(--line); box-shadow: 0 8px 28px var(--shadow); font-size: 12px; }
  .plan-picker-title { padding: 6px 9px; font-size: 10px; color: var(--muted); }
  .plan-picker-error { color: var(--plan-picker-error); font-size: 11px; padding: 6px 9px; overflow-wrap: anywhere; }
  .loadout-search { background: var(--bg); border: 1px solid var(--line); color: var(--text); padding: 8px; border-radius: 3px; width: 100%; margin-bottom: 7px; }
  .loadout-quick > button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 9px; border: 0; background: transparent; text-align: left; font-size: 12px; color: var(--text); white-space: normal; overflow-wrap: anywhere; }
  .loadout-quick > button[hidden] { display: none; }
  .loadout-quick > button:hover, .loadout-quick > button:focus-visible { background: var(--row); outline: 1px solid var(--accent); outline-offset: -1px; }
  .loadout-quick > button[aria-checked=true] { color: var(--accent); background: var(--row); }
  .loadout-quick > button.loadout-clear { color: var(--muted); font-size: 11px; }
  .loadout-list-label { margin-top: 5px; padding: 10px 9px 5px; border-top: 1px solid var(--line); font-size: 10px; letter-spacing: 1px; color: var(--muted); }
  .loadout-quick > button.loadout-manage { margin-top: 7px; padding-top: 12px; border-top: 1px solid var(--line); color: var(--accent); font-size: 11px; }
  .loadout-action-icon { width: 16px; height: 16px; display: inline-flex; flex: 0 0 16px; }
  .loadout-action-icon svg { width: 16px; height: 16px; }
  .loadout-quick > button.loadout-plan-option { min-height: 38px; padding-left: 14px; }
  .loadout-plan-option span { min-width: 0; overflow-wrap: anywhere; }
</style>
