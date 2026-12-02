<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { t } from '../../settings/language.svelte'
  import { workbench } from '../../workbench/store.svelte'
  import { loadoutDrafts } from '../../loadouts/draft.svelte'
  import { appliedPlanStatus, hasSelectedSideEffects, planVersion, readPlans, type LoadoutLibrary, type LoadoutPlan } from '../../loadouts/model'
  import { readPlanLayout, type PlanLayoutRead } from '../../loadouts/layout'
  import { matchesPickerPlan, pickerButtonIndex, PlanPickerRead } from '../../loadouts/picker'
  import { PlanExplanation, type PlanExplanationView } from '../../loadouts/plan-explanation'

  let { anchor, open = $bindable(false), busy = $bindable(false), onmanage }: {
    anchor?: HTMLButtonElement; open?: boolean; busy?: boolean; onmanage: () => void
  } = $props()
  let panel: HTMLDivElement
  let input = $state<HTMLInputElement>()
  let manageButton = $state<HTMLButtonElement>()
  let search = $state('')
  let loaded = $state<LoadoutLibrary | null>(null)
  let layout = $state<PlanLayoutRead>({ status: 'ok', data: null })
  const folderPaths = $derived(new Map(layout.status === 'ok' ? layout.data?.assignments.map(a => [a.planId, a.path]) : undefined))
  let problem = $state<'corrupt' | 'unavailable' | null>(null)
  let left = $state(8), top = $state(8)
  let owner: (() => boolean) | null = null
  let action: AbortController | null = null
  const reads = new PlanPickerRead()
  type ExplanationOwner = { button: HTMLButtonElement; plan: LoadoutPlan; inputVersion: number }
  let description = $state.raw<PlanExplanationView<ExplanationOwner> | null>(null)
  let explanationPanel = $state<HTMLDivElement>()
  let explanationLeft = $state(8), explanationTop = $state(8)
  const explanation = new PlanExplanation<ExplanationOwner>(value => { description = value })
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }
  const blocked = $derived(!!workbench.transition || workbench.transitionBusy || workbench.saving || !!workbench.deletingId || workbench.editorDeleted || loadoutDrafts.fitting.busy)
  const emptyInput = $derived(!workbench.fitting.appliedPlan && !workbench.fitting.share?.plan &&
    workbench.input.implants.length === 0 && workbench.input.boosters.length === 0)
  const pixels = (value: number) => value + 'px'
  function position() {
    if (!open || !anchor?.isConnected || !panel?.isConnected) return
    const rect = anchor.getBoundingClientRect()
    left = Math.max(8, Math.min(rect.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8))
    top = Math.max(8, Math.min(rect.bottom + 8, innerHeight - panel.offsetHeight - 8))
  }
  function positionExplanation(button: HTMLButtonElement, tooltip: HTMLDivElement) {
    const rect = button.getBoundingClientRect()
    const width = tooltip.offsetWidth, height = tooltip.offsetHeight
    explanationLeft = Math.max(8, Math.min(rect.right + 8 + width <= innerWidth - 8
      ? rect.right + 8 : rect.left - width - 8, innerWidth - width - 8))
    explanationTop = Math.max(8, Math.min(rect.top, innerHeight - height - 8))
  }
  function close(focus = false) {
    open = false; owner = null; reads.cancel(); explanation.dismiss()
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
    owner = current; search = ''; loaded = null; layout = { status: 'ok', data: null }; problem = null; open = true
    panel.showPopover(); position()
    // Render the loading state before the independent GUI library read.
    await tick()
    const result = await reads.load(() => readPlans(storage), current)
    if (!result || !current()) return
    if (result.status === 'ok') {
      layout = readPlanLayout(storage)
      loaded = result.data
    } else problem = result.status
    await tick()
    if (current()) {
      position()
      const firstControl = loaded ? input : manageButton
      firstControl?.focus({ preventScroll: true })
    }
  }
  $effect(() => { if (open && owner && !owner()) close() })
  $effect(() => {
    const target = description?.owner
    if (!target) return
    if (!open || !target.button.isConnected || !loaded?.plans.includes(target.plan)
      || !matchesPickerPlan(target.plan.name, folderPaths.get(target.plan.id) ?? '', search)
      || target.inputVersion !== workbench.computation.inputVersion) {
      explanation.dismiss()
      return
    }
    if (explanationPanel) positionExplanation(target.button, explanationPanel)
  })
  function explain(plan: LoadoutPlan, button: HTMLButtonElement, focus: boolean) {
    if (!owner?.()) return
    const current = description?.owner
    const target = current?.button === button && current.plan === plan ? current
      : { button, plan, inputVersion: workbench.computation.inputVersion }
    if (focus) explanation.focus(target)
    else explanation.enter(target)
  }
  function exitOption(button: HTMLButtonElement) {
    const target = description?.owner
    if (target?.button === button) explanation.leave(target)
  }
  async function choose(plan: LoadoutPlan | null) {
    if (busy || blocked || workbench.fitting.share || !loaded || !owner?.()) return
    const selected = plan ? structuredClone($state.snapshot(plan)) : null
    const revision = loaded.revision
    // Dismiss before invoking any owner. The editor draft is neither selected nor cleared.
    close(true)
    const latest = readPlans(storage)
    if (latest.status !== 'ok') {
      workbench.message = { key: latest.status === 'corrupt' ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable', params: {} }; return
    }
    if (latest.data.revision !== revision || (selected && !latest.data.plans.some(p => p.id === selected.id && JSON.stringify(p) === JSON.stringify(selected)))) {
      workbench.message = { key: 'loadouts.conflict', params: {} }; return
    }
    busy = true
    const controller = new AbortController(); action = controller
    try {
      await workbench.applyLoadout(selected, { signal: controller.signal,
        source: selected ? planVersion(latest.data, selected.id) : undefined })
    }
    finally { if (action === controller) action = null; busy = false }
  }
  function manage() {
    if (busy || blocked || !owner?.()) return
    close(true); onmanage()
  }
  function key(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation()
      if (!explanation.dismiss()) close(true)
    }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const buttons = [...panel.querySelectorAll<HTMLButtonElement>('button')].filter(button => !button.hidden && !button.disabled)
      buttons[pickerButtonIndex(buttons.length, buttons.indexOf(document.activeElement as HTMLButtonElement), event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }
  onMount(() => {
    const route = () => { action?.abort(); close() }
    const resize = () => { explanation.dismiss(); position() }
    const scroll = (event: Event) => {
      if (event.target instanceof Node && explanationPanel?.contains(event.target)) return
      const target = description?.owner.button
      // Arrow keys and Tab can scroll the picker as the next option receives focus.
      if (event.target === panel && description?.mode === 'focus' && target === document.activeElement) {
        const row = target.getBoundingClientRect()
        const viewportTop = panel.getBoundingClientRect().top + panel.clientTop
        if (row.bottom > viewportTop && row.top < viewportTop + panel.clientHeight) {
          if (explanationPanel) positionExplanation(target, explanationPanel)
          return
        }
      }
      resize()
    }
    const pointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || description?.owner.button.contains(event.target) || explanationPanel?.contains(event.target)) return
      explanation.dismiss()
    }
    window.addEventListener('hashchange', route)
    window.addEventListener('resize', resize)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('pointerdown', pointer, true)
    return () => {
      action?.abort(); reads.cancel(); explanation.dismiss(); window.removeEventListener('hashchange', route)
      window.removeEventListener('resize', resize); window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('pointerdown', pointer, true)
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
    {#if layout.status !== 'ok'}
      <div class="plan-picker-error" role="alert">{layout.status === 'corrupt' ? t('loadouts.layoutCorrupt') : t('loadouts.layoutUnavailable')}</div>
    {/if}
    <button class="loadout-clear" role="menuitemradio" aria-checked={emptyInput} disabled={busy || blocked || !!workbench.fitting.share} onclick={() => choose(null)}>
      {t('planPicker.clear')}
    </button>
    <div class="loadout-list-label">{t('planPicker.saved')}</div>
    {#each loaded.plans as plan (plan.id)}
      {@const status = appliedPlanStatus(workbench.fitting.appliedPlan, plan, planVersion(loaded, plan.id))}
      {@const selectedEffects = hasSelectedSideEffects(plan)}
      <button class="loadout-plan-option" data-plan-id={plan.id} hidden={!matchesPickerPlan(plan.name, folderPaths.get(plan.id) ?? '', search)} role="menuitemradio" aria-checked={status !== undefined}
        aria-describedby={description?.owner.plan === plan ? 'plan-affix-explanation' : undefined}
        onpointerenter={event => explain(plan, event.currentTarget, false)}
        onpointerleave={event => exitOption(event.currentTarget)}
        onfocus={event => explain(plan, event.currentTarget, true)}
        onblur={event => { if (description?.mode === 'focus' && description.owner.button === event.currentTarget) explanation.dismiss() }}
        disabled={busy || blocked || !!workbench.fitting.share || selectedEffects} onclick={() => choose(plan)}>
        <span translate="no">{plan.name}</span>
        {#if selectedEffects}<span class="plan-status"> · {t('loadouts.effectsFittingUnsupported')}</span>
        {:else if status === 'customized'}<span class="plan-status"> · {t('planPicker.customized')}</span>
        {:else if status === 'updated'}<span class="plan-status"> · {t('planPicker.updated')}</span>{/if}
      </button>
    {/each}
  {/if}
  {#if loaded || problem}
    <button class="loadout-manage" role="menuitem" bind:this={manageButton} disabled={busy || blocked} onclick={manage}>
      {t('planPicker.manage')}
    </button>
  {/if}
  {#if description}
    <div id="plan-affix-explanation" role="tooltip" data-mode={description.mode} bind:this={explanationPanel}
      style:left={pixels(explanationLeft)} style:top={pixels(explanationTop)}
      onpointerenter={() => explanation.cross()}
      onpointerleave={() => { if (description) explanation.leave(description.owner) }}>
      <strong translate="no">{description.owner.plan.name}</strong>
      <div>{t('loadouts.benefitsUnavailable')}</div>
    </div>
  {/if}
</div>

<style>
  .loadout-quick { position: fixed; inset: auto; margin: 0; padding: 10px; width: 280px; max-width: calc(100vw - 16px); max-height: min(380px, calc(100vh - 16px)); overflow: auto; background: var(--panel); color: var(--text); border: 1px solid var(--line); box-shadow: 0 14px 38px var(--shadow); font-size: 12px; }
  .plan-picker-title { padding: 8px; color: var(--muted); }
  .plan-picker-error { color: var(--danger); padding: 8px; overflow-wrap: anywhere; }
  .loadout-search { background: var(--bg); border: 1px solid var(--line); color: var(--text); padding: 7px; width: 100%; margin-bottom: 8px; }
  .loadout-quick > button { display: block; width: 100%; padding: 8px; border: 0; background: transparent; text-align: left; font-size: 12px; color: var(--text); white-space: normal; overflow-wrap: anywhere; }
  .loadout-quick > button[hidden] { display: none; }
  .loadout-quick > button:hover, .loadout-quick > button:focus-visible { background: var(--row); outline: 1px solid var(--accent); outline-offset: -1px; }
  .loadout-quick > button[aria-checked=true] { color: var(--accent); background: var(--row); }
  .loadout-list-label { padding: 8px 8px 4px; font-weight: 600; color: var(--muted); }
  .loadout-quick > button.loadout-manage { margin-top: 6px; border: 1px solid var(--line); color: var(--accent); text-align: center; }
  #plan-affix-explanation { position: fixed; z-index: 1; box-sizing: border-box; width: 320px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; overflow-wrap: anywhere; padding: 10px; background: var(--panel); color: var(--text); border: 1px solid var(--line); box-shadow: 0 14px 38px var(--shadow); }
  #plan-affix-explanation[data-mode=preview] { pointer-events: none; }
  #plan-affix-explanation strong { display: block; margin-bottom: 5px; }
</style>
