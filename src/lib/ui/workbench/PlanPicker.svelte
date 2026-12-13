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
  type ExplanationOwner = { button: HTMLButtonElement; plan: LoadoutPlan; calculationVersion: number }
  let description = $state.raw<PlanExplanationView<ExplanationOwner> | null>(null)
  let explanationPanel = $state<HTMLDivElement>()
  let explanationLeft = $state(8), explanationTop = $state(8)
  let bridge = $state.raw<{ left: number; top: number; width: number; height: number } | null>(null)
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
  function positionExplanation(tooltip: HTMLDivElement) {
    const rect = panel.getBoundingClientRect()
    const width = tooltip.offsetWidth, height = tooltip.offsetHeight
    const x = rect.left - width - 10
    const left = Math.max(8, Math.min(x >= 8 ? x : rect.right + 10, innerWidth - width - 8))
    const top = Math.max(8, Math.min(rect.top, innerHeight - height - 8))
    explanationLeft = left
    explanationTop = top
    // Keep the gap traversable on either side, without covering rows in narrow windows.
    const start = Math.max(top, rect.top)
    const end = Math.min(top + height, rect.bottom)
    const gap = left < rect.left ? rect.left - left - width : left - rect.right
    bridge = gap > 0 && end > start
      ? { left: left < rect.left ? left + width : rect.right, top: start, width: gap, height: end - start }
      : null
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
    const { button, plan } = target
    if (!open || !loaded?.plans.includes(plan) || target.calculationVersion !== workbench.computation.calculationVersion) {
      explanation.dismiss()
      return
    }
    const tooltip = explanationPanel
    if (!tooltip) return
    const place = () => {
      if (description?.owner !== target || explanationPanel !== tooltip) return
      if (!button.isConnected || !tooltip.isConnected || button.closest('[hidden]')) {
        explanation.dismiss()
        return
      }
      positionExplanation(tooltip)
    }
    // Watch only this option and its ancestry while its explanation is mounted.
    const visibility = new MutationObserver(place)
    for (let node: Element | null = button; node; node = node.parentElement) {
      visibility.observe(node, { childList: true, attributeFilter: ['hidden'] })
    }
    const sizes = new ResizeObserver(place)
    sizes.observe(panel)
    sizes.observe(tooltip)
    place()
    return () => { visibility.disconnect(); sizes.disconnect() }
  })
  let focusScroll: ExplanationOwner | null = null
  function explain(plan: LoadoutPlan, button: HTMLButtonElement, focus: boolean) {
    if (!owner?.() || !button.isConnected || button.closest('[hidden]')) return
    const current = description?.owner
    const target = current?.button === button && current.plan === plan ? current
      : { button, plan, calculationVersion: workbench.computation.calculationVersion }
    if (focus) {
      explanation.focus(target)
      // The browser may scroll the newly focused option into view before the next paint.
      focusScroll = target
      requestAnimationFrame(() => { if (focusScroll === target) focusScroll = null })
    } else explanation.enter(target)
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
  function inExplanation(node: EventTarget | null) {
    return node instanceof Node && (description?.owner.button.contains(node) || explanationPanel?.contains(node))
  }
  function trackPointer(node: EventTarget | null) {
    if (!description) return
    if (inExplanation(node)) explanation.cross()
    else explanation.leave(description.owner)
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
      if (event.target === panel && description?.mode === 'focus' && description.owner === focusScroll &&
          description.owner.button === document.activeElement) {
        const row = description.owner.button.getBoundingClientRect()
        const viewportTop = panel.getBoundingClientRect().top + panel.clientTop
        if (row.bottom > viewportTop && row.top < viewportTop + panel.clientHeight) return
      }
      resize()
    }
    const pointer = (event: PointerEvent) => {
      if (description && !inExplanation(event.target)) explanation.dismiss()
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
  onpointerover={event => trackPointer(event.target)}
  onpointerout={event => trackPointer(event.relatedTarget)}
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
        onfocus={event => explain(plan, event.currentTarget, true)}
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
    {@const locked = description.mode !== 'preview'}
    <div id="plan-affix-explanation" class="plan-affix-preview" class:locked role="tooltip"
      data-mode={description.mode} bind:this={explanationPanel}
      style:left={pixels(explanationLeft)} style:top={pixels(explanationTop)}>
      {#if locked && bridge}
        <div class="explain-bridge" aria-hidden="true" style:left={pixels(bridge.left)}
          style:width={pixels(bridge.width)} style:top={pixels(bridge.top)} style:height={pixels(bridge.height)}></div>
      {/if}
      <strong class="explain-heading" translate="no">{description.owner.plan.name}</strong>
      <div class="explain-lock">{locked ? t('planPicker.locked') : t('planPicker.hoverToLock')}</div>
      <!-- pilot-plan-v1/v2 have no affix summary, including for a plan with no items. -->
      <div class="plan-affix-preview-content">{t('loadouts.benefitsUnavailable')}</div>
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
  .plan-affix-preview {
    position: fixed; z-index: 1; box-sizing: border-box; margin: 0; width: 320px;
    max-width: calc(100vw - 16px); max-height: min(440px, calc(100vh - 16px));
    display: flex; flex-direction: column; overflow: hidden; overflow-wrap: anywhere;
    font-size: 12px; line-height: 1.85; color: var(--text); background: var(--panel);
    border: 1px solid var(--plan-preview-border); box-shadow: 0 8px 32px var(--shadow);
    pointer-events: none;
  }
  .plan-affix-preview.locked { pointer-events: auto; border-color: var(--plan-preview-locked); }
  .explain-bridge { position: fixed; background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .explain-heading {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    flex-shrink: 0; padding: 11px 14px; font-weight: 600; background: var(--row);
    border-bottom: 1px solid var(--line); max-height: 40vh; overflow: auto;
  }
  .explain-lock {
    flex-shrink: 0; padding: 3px 14px 5px; color: var(--muted); font-size: 10px;
    border-bottom: 1px solid var(--line);
  }
  .locked .explain-lock { color: var(--plan-preview-gold); }
  .plan-affix-preview-content {
    min-height: 0; overflow: auto; padding: 10px 14px; overscroll-behavior: contain; scrollbar-width: thin;
  }
  .plan-affix-preview::after {
    content: ''; position: absolute; inset: 0; pointer-events: none;
    box-shadow: inset 0 0 0 1px var(--plan-preview-gold), inset 0 0 4px var(--plan-preview-glow);
  }
  .plan-affix-preview:not(.locked)::after { animation: dwell 800ms linear both; }
  @keyframes dwell {
    from { clip-path: inset(0 100% 0 0); }
    to { clip-path: inset(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .plan-affix-preview:not(.locked)::after { animation: none; opacity: .35; }
  }
</style>
