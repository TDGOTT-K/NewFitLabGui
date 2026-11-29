<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { t } from '../../settings/language.svelte'
  import { benefitResizeEdges, clampBenefitOrb, defaultBenefitFloat, defaultBenefitPanelSize,
    placeBenefitPanel, readBenefitFloat, resizeBenefitPanel, writeBenefitFloat,
    type BenefitFloatPreferences, type BenefitResizeEdge } from '../../loadouts/benefit-float'

  let { visible = false }: { visible?: boolean } = $props()
  const id = $props.id()
  const panelId = `${id}-panel`
  let root = $state<HTMLDivElement>(), orb = $state<HTMLButtonElement>()
  let panel = $state<HTMLElement>()
  let mounted = $state(false)
  let viewport = $state({ width: 0, height: 0 })
  let preferences = $state(defaultBenefitFloat({ width: 0, height: 0 }))
  const placement = $derived(placeBenefitPanel(preferences, viewport))
  const expanded = $derived(preferences.expanded)
  const positionStyle = $derived({
    x: `${preferences.x}px`, y: `${preferences.y}px`,
    panelX: `${placement.x}px`, panelY: `${placement.y}px`,
    width: `${placement.width}px`, maxHeight: `${placement.maxHeight}px`,
    height: placement.height === null ? undefined : `${placement.height}px`,
  })

  type ResizeGeometry = Pick<BenefitFloatPreferences, 'width' | 'height' | 'offsetX' | 'offsetY'>
  type PointerStart = { id: number; target: HTMLElement; startX: number; startY: number }
  type Gesture = PointerStart & (
    { kind: 'orb'; x: number; y: number; moved: boolean } |
    { kind: 'resize'; edge: BenefitResizeEdge; rect: DOMRect; before: ResizeGeometry }
  )
  let gesture = $state<Gesture>()
  let suppressPointerClick = false

  onMount(() => {
    viewport = { width: innerWidth, height: innerHeight }
    mounted = true
    return () => cancelGesture()
  })

  // Only the visible owner restores the shared committed record. A hidden
  // editor's in-progress pointer state is local and is never persisted.
  $effect(() => {
    if (!mounted) return
    if (visible) untrack(() => { preferences = readBenefitFloat(viewport) })
    else untrack(cancelGesture)
  })

  function windowResize() {
    if (gesture?.kind === 'resize') cancelGesture()
    viewport = { width: innerWidth, height: innerHeight }
    Object.assign(preferences, clampBenefitOrb(preferences, viewport))
  }

  function ownsInteraction() {
    const node = root
    return visible && !!node?.isConnected && !node.closest('dialog:not([open]), [hidden], [inert]') && node.getClientRects().length > 0 &&
      !Array.from(document.querySelectorAll('dialog:modal')).some(dialog => !dialog.contains(node))
  }
  function begin(event: PointerEvent, edge?: BenefitResizeEdge) {
    if (event.button !== 0 || !event.isPrimary || gesture || !ownsInteraction()) return
    const target = event.currentTarget as HTMLElement
    try { target.setPointerCapture(event.pointerId) }
    catch { return }
    const start = { id: event.pointerId, target, startX: event.clientX, startY: event.clientY }
    if (edge && panel) {
      event.preventDefault()
      event.stopPropagation()
      if (edge === 'se') target.focus()
      const { width, height, offsetX, offsetY } = preferences
      gesture = { ...start, kind: 'resize', edge, rect: panel.getBoundingClientRect(), before: { width, height, offsetX, offsetY } }
    } else {
      suppressPointerClick = false
      gesture = { ...start, kind: 'orb', x: preferences.x, y: preferences.y, moved: false }
    }
  }

  function move(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return
    if (!ownsInteraction()) { cancelGesture(); return }
    const dx = event.clientX - gesture.startX, dy = event.clientY - gesture.startY
    if (gesture.kind === 'resize') {
      Object.assign(preferences, resizeBenefitPanel(gesture.edge, gesture.rect, dx, dy, preferences, viewport))
      return
    }
    if (!gesture.moved && Math.hypot(dx, dy) < 6) return
    gesture.moved = true
    Object.assign(preferences, clampBenefitOrb({ x: gesture.x + dx, y: gesture.y + dy }, viewport))
  }

  function finish(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return
    if (!ownsInteraction()) { cancelGesture(); return }
    if (gesture.kind === 'orb') suppressPointerClick = gesture.moved
    gesture = undefined
    writeBenefitFloat(preferences)
  }

  function cancelGesture() {
    const previous = gesture
    if (!previous) return
    gesture = undefined
    if (previous.kind === 'resize') Object.assign(preferences, previous.before)
    else {
      Object.assign(preferences, clampBenefitOrb(previous, viewport))
      suppressPointerClick = true
    }
    if (previous.target.hasPointerCapture(previous.id)) previous.target.releasePointerCapture(previous.id)
  }

  function cancelPointer(event: PointerEvent) {
    if (gesture?.id === event.pointerId) cancelGesture()
  }

  function contextMenu(event: MouseEvent) {
    if (!gesture || !ownsInteraction()) return
    event.preventDefault()
    event.stopPropagation()
    cancelGesture()
  }

  function toggle(event: MouseEvent) {
    if (!ownsInteraction() || gesture) return
    if (event.detail !== 0 && suppressPointerClick) {
      suppressPointerClick = false
      return
    }
    preferences.expanded = !expanded
    writeBenefitFloat(preferences)
  }

  function reset() {
    if (!ownsInteraction() || gesture) return
    Object.assign(preferences, defaultBenefitPanelSize)
    writeBenefitFloat(preferences)
  }

  function resizeKeys(event: KeyboardEvent) {
    if (!panel || gesture || event.defaultPrevented || event.isComposing || !ownsInteraction()) return
    const dx = event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0
    const dy = event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0
    if (!dx && !dy) return
    event.preventDefault()
    event.stopPropagation()
    Object.assign(preferences, resizeBenefitPanel('se', panel.getBoundingClientRect(), dx, dy, preferences, viewport))
    writeBenefitFloat(preferences)
  }

  function gestureKeys(event: KeyboardEvent) {
    if (!gesture || event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !ownsInteraction()) return
    event.preventDefault()
    event.stopPropagation()
    cancelGesture()
  }

  function keys(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !ownsInteraction()) return
    // This Escape belongs to the float, including inside the fitting dialog.
    event.preventDefault()
    event.stopPropagation()
    preferences.expanded = false
    writeBenefitFloat(preferences)
    orb?.focus()
  }
</script>

<svelte:window onresize={windowResize} onkeydowncapture={gestureKeys} />
<div class="plan-affix-float" bind:this={root} hidden={!mounted || !visible} role="presentation" onkeydown={keys}
  class:dragging={gesture?.kind === 'orb' && gesture.moved} oncontextmenu={contextMenu}
  style:left={positionStyle.x} style:top={positionStyle.y}>
  <button type="button" class="plan-affix-orb" bind:this={orb} onclick={toggle} onpointerdown={(event) => begin(event)}
    onpointermove={move} onpointerup={finish} onpointercancel={cancelPointer} onlostpointercapture={cancelPointer}
    aria-expanded={expanded} aria-controls={panelId}
    aria-label={expanded ? t('loadouts.collapseBenefits') : t('loadouts.expandBenefits')}
    title={expanded ? t('loadouts.collapseBenefits') : t('loadouts.expandBenefits')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h8M5 12h14M5 17h10" /><circle cx="17" cy="7" r="2" /></svg>
    <span>{t('loadouts.benefitsShort')}</span>
  </button>
  <section id={panelId} class="plan-affixes" class:resizing={gesture?.kind === 'resize'} bind:this={panel}
    aria-label={t('loadouts.benefitsSummary')} tabindex="-1" hidden={!expanded}
    style:left={positionStyle.panelX} style:top={positionStyle.panelY}
    style:width={positionStyle.width} style:max-height={positionStyle.maxHeight} style:height={positionStyle.height}>
    <div class="plan-affix-float-head">
      <span>{t('loadouts.benefitsTitle')}</span>
      <button type="button" onclick={reset} aria-label={t('loadouts.resetBenefitPanelSize')} title={t('loadouts.resetBenefitPanelSize')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/><rect x="8" y="8" width="8" height="8" rx="1"/></svg>
      </button>
    </div>
    <div data-plan-affixes>{t('loadouts.benefitsUnavailable')}</div>
    {#each benefitResizeEdges as edge (edge)}
      {#if edge === 'se'}
        <button type="button" class="plan-affix-resize se" data-edge={edge} aria-label={t('loadouts.resizeBenefitPanel')}
          onpointerdown={(event) => begin(event, edge)} onpointermove={move} onpointerup={finish}
          onpointercancel={cancelPointer} onlostpointercapture={cancelPointer} onkeydown={resizeKeys}></button>
      {:else}
        <span class={['plan-affix-resize', edge]} data-edge={edge} aria-hidden="true"
          onpointerdown={(event) => begin(event, edge)} onpointermove={move} onpointerup={finish}
          onpointercancel={cancelPointer} onlostpointercapture={cancelPointer}></span>
      {/if}
    {/each}
  </section>
</div>

<style>
  /* Active public style.css:696–723. */
  .plan-affix-float { position: fixed; width: 52px; height: 52px; z-index: 120; }
  .plan-affix-float[hidden], .plan-affix-float .plan-affixes[hidden] { display: none; }
  .plan-affix-orb { width: 52px; height: 52px; box-sizing: border-box; border-radius: 50%; padding: 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; border: 1px solid color-mix(in srgb, var(--accent) 65%, var(--line)); background: radial-gradient(circle at 30% 20%, color-mix(in srgb, var(--accent) 22%, var(--panel)), var(--bg)); color: var(--accent); box-shadow: 0 4px 18px var(--plan-float-shadow), inset 0 0 12px color-mix(in srgb, var(--accent) 8%, transparent); cursor: grab; touch-action: none; user-select: none; transition: box-shadow .15s, border-color .15s; }
  .plan-affix-orb svg { width: 22px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.4; }
  .plan-affix-orb span { font-size: 10px; line-height: 12px; }
  .plan-affix-orb:hover { background: var(--row); }
  .plan-affix-orb:hover, .plan-affix-orb[aria-expanded=true] { border-color: var(--accent); box-shadow: 0 4px 22px var(--plan-float-open-shadow), 0 0 14px color-mix(in srgb, var(--accent) 20%, transparent); }
  .plan-affix-orb:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .dragging .plan-affix-orb { cursor: grabbing; }
  .plan-affix-float .plan-affixes { position: fixed; box-sizing: border-box; display: flex; flex-direction: column; padding: 12px 14px; border: 1px solid var(--line); background: var(--panel); color: var(--text); box-shadow: 0 10px 30px var(--plan-float-open-shadow); border-radius: 6px; }
  .plan-affix-float-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; margin-bottom: 7px; flex-shrink: 0; overflow-wrap: anywhere; }
  .plan-affix-float-head button { border: 0; border-radius: 3px; background: transparent; color: var(--muted); font-size: 21px; padding: 5px; }
  .plan-affix-float-head button:hover { color: var(--accent); background: var(--row); }
  .plan-affix-float-head button svg { display: block; width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.4; }
  [data-plan-affixes] { flex: 1; max-height: none; overflow: auto; min-height: 0; font-size: 11px; color: var(--muted); scrollbar-width: thin; overflow-wrap: anywhere; }
  .plan-affix-resize { position: absolute; touch-action: none; user-select: none; }
  .n, .s { left: 10px; right: 10px; height: 8px; cursor: ns-resize; }
  .n { top: -4px; }
  .s { bottom: -4px; }
  .e, .w { top: 10px; bottom: 10px; width: 8px; cursor: ew-resize; }
  .e { right: -4px; }
  .w { left: -4px; }
  .ne, .nw, .se, .sw { width: 14px; height: 14px; }
  .ne { top: -4px; right: -4px; cursor: nesw-resize; }
  .nw { top: -4px; left: -4px; cursor: nwse-resize; }
  .se { bottom: -4px; right: -4px; cursor: nwse-resize; padding: 0; border: 0; background: transparent; }
  .sw { bottom: -4px; left: -4px; cursor: nesw-resize; }
  .se::after { content: ""; position: absolute; right: 5px; bottom: 5px; width: 7px; height: 7px; border-right: 1px solid var(--muted); border-bottom: 1px solid var(--muted); }
  .plan-affix-float-head button:focus-visible, .se:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .plan-affixes.resizing { user-select: none; }
  @media (prefers-reduced-motion: reduce) { .plan-affix-orb { transition: none; } }
</style>
