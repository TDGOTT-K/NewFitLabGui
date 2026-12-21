<script lang="ts">
  import { untrack } from 'svelte'
  import { language, t } from '../../settings/language.svelte'
  import { workbench } from '../../workbench/store.svelte'
  import type { ModeChoice, TacticalModes } from '../../workbench/tactical-mode'

  interface Popup {
    origin: HTMLButtonElement
    modes: TacticalModes
    selected?: ModeChoice
    route: string
    node?: HTMLElement
  }

  let modes = $state.raw<TacticalModes | null>(null)
  const selected = $derived(modes?.selected())
  let popup = $state.raw<Popup | null>(null)
  let pending: AbortController | undefined
  let dismissClick = false

  $effect(() => {
    if (popup && popup.selected !== selected) close(popup)
  })

  $effect(() => {
    const lifetime = new AbortController()
    modes = null
    void workbench.tacticalModes(language.current, lifetime.signal).then(result => {
      if (!lifetime.signal.aborted) modes = result
    })
    return () => {
      lifetime.abort()
      untrack(retire)
    }
  })

  function retire() {
    pending?.abort()
    if (popup) close(popup)
  }
  function connected(view: Popup) {
    return view.origin.isConnected && view.modes === modes && view.route === location.hash
  }
  function close(view: Popup) {
    if (popup !== view) return
    popup = null
    if (view.node?.matches(':popover-open')) view.node.hidePopover()
  }
  function open(origin: HTMLButtonElement) {
    if (popup) { close(popup); return }
    if (!modes || !origin.isConnected) return
    pending?.abort()
    popup = { origin, modes, selected, route: location.hash }
  }
  function choose(view: Popup, option?: ModeChoice) {
    if (popup !== view || !view.node?.matches(':popover-open')) return
    close(view)
    if (!connected(view) || view.selected !== selected) return
    if (option !== selected) {
      pending = new AbortController()
      void view.modes.choose(option?.typeId ?? null, pending.signal, () => connected(view))
    }
    view.origin.focus({ preventScroll: true })
  }
  function navigate(event: KeyboardEvent, view: Popup) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(view)
      if (connected(view)) view.origin.focus({ preventScroll: true })
    }
    if (event.key === 'Tab') close(view)
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = [...view.node!.querySelectorAll('button')]
    const index = buttons.findIndex(button => document.activeElement === button)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }

  // The public control uses a body popover, outside the scrollable fitting pane.
  function show(node: HTMLElement, view: Popup) {
    view.node = node
    document.body.append(node)
    const dismiss = () => close(view)
    const scroll = (event: Event) => { if (!node.contains(event.target as Node)) dismiss() }
    const toggle = () => { if (!node.matches(':popover-open')) dismiss() }
    node.addEventListener('toggle', toggle)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', dismiss)
    node.showPopover()
    const r = view.origin.getBoundingClientRect()
    node.style.width = Math.max(170, r.width) + 'px'
    node.style.left = Math.max(8, Math.min(r.left, innerWidth - node.offsetWidth - 8)) + 'px'
    node.style.top = Math.max(8, r.bottom + node.offsetHeight + 5 < innerHeight ? r.bottom + 5 : r.top - node.offsetHeight - 5) + 'px'
    node.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
    return { destroy() {
      node.removeEventListener('toggle', toggle)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', dismiss)
      node.remove()
    } }
  }
</script>

<svelte:window onhashchange={retire} />

{#snippet icon(kind?: ModeChoice['icon'])}
  <svg viewBox="0 0 20 20" aria-hidden="true">
    {#if kind === 'defense'}
      <path d="m10 2 6 2.5v5c0 3.8-3 6.7-6 8.5-3-1.8-6-4.7-6-8.5v-5Z"/><path d="M10 5v9"/>
    {:else if kind === 'propulsion'}
      <path d="m7 3 9 7-9 7 3-7Z"/><path d="M3 6h2M2 10h4M3 14h2"/>
    {:else if kind === 'precision'}
      <circle cx="10" cy="10" r="5.5"/><circle cx="10" cy="10" r="1"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/>
    {:else}
      <path d="m10 2 7 4v8l-7 4-7-4V6Z"/>
    {/if}
  </svg>
{/snippet}

{#if modes}
  <div class="tactical-mode-row">
    <span class="tactical-mode-label">{@render icon()}{t('slots.modeLabel')}</span>
    <div class="tactical-mode-choice">
      <button type="button" id="tactical-mode-select" aria-label={t('slots.modeLabel')} aria-haspopup="listbox"
        aria-expanded={!!popup} aria-controls={popup ? 'tactical-mode-menu' : undefined}
        onpointerdown={() => { dismissClick = !!popup }}
        onclick={event => {
          // Native light-dismiss can run between pointerdown and click.
          if (event.detail && dismissClick) { if (popup) close(popup) }
          else open(event.currentTarget)
        }}
        onkeydown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); open(event.currentTarget) }
        }}>
        {@render icon(selected?.icon)}<span>{selected?.label ?? t('slots.modePlaceholder')}</span><span class="mode-arrow" aria-hidden="true">⌄</span>
      </button>
    </div>
    <small title={t('slots.modeHint')}>{t('slots.modeStatic')}</small>
  </div>
{/if}
{#if popup}
  {@const view = popup}
  {#key view}
    <div class="tactical-mode-menu" id="tactical-mode-menu" popover="auto" role="listbox" tabindex="-1"
      aria-label={t('slots.modeList')} use:show={view} onkeydown={event => navigate(event, view)}>
      {#each [undefined, ...view.modes.choices] as option}
        {@const checked = option === view.selected}
        {@const label = option?.label ?? t('slots.modePlaceholder')}
        <button type="button" role="option" aria-label={label} aria-selected={checked} onclick={() => choose(view, option)}>
          {@render icon(option?.icon)}<span>{label}</span><span class="mode-check" aria-hidden="true">{checked ? '✓' : ''}</span>
        </button>
      {/each}
    </div>
  {/key}
{/if}

<style>
  .tactical-mode-row {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0 0 14px;
    padding: 10px 12px;
    border: 1px solid var(--line);
    background: var(--row);
    min-width: 0;
  }
  .tactical-mode-label { display: flex; align-items: center; gap: 7px; white-space: nowrap; font-size: 12px; }
  .tactical-mode-choice { position: relative; flex: 1; min-width: 110px; max-width: 220px; margin-left: auto; }
  .tactical-mode-row > small { font-size: 10px; color: var(--muted); white-space: nowrap; }
  @media (max-width: 1100px) {
    .tactical-mode-row { gap: 8px; flex-wrap: wrap; }
    .tactical-mode-row > small { width: 100%; text-align: right; }
  }
  svg {
    width: 17px;
    height: 17px;
    flex-shrink: 0;
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.3;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .tactical-mode-choice > button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 10px;
    background: var(--panel);
    color: var(--accent);
    font-size: 12px;
    text-align: left;
  }
  .mode-arrow, .mode-check { margin-left: auto; }
  .tactical-mode-menu, .tactical-mode-menu * { box-sizing: border-box; }
  .tactical-mode-menu {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 4px;
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--text);
    box-shadow: 0 8px 24px var(--shadow);
    max-width: calc(100vw - 16px);
  }
  .tactical-mode-menu > button {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 9px 10px;
    border: 0;
    font-size: 12px;
    text-align: left;
  }
  .tactical-mode-menu > button[aria-selected="true"] {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--panel));
  }
  .tactical-mode-menu > button:hover, .tactical-mode-menu > button:focus-visible {
    background: var(--row);
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
</style>
