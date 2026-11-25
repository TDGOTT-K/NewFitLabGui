<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from '../../settings/language.svelte'

  // View state belongs to this mounted editor, never to its plan, fitting or
  // another workspace. No geometry/preferences contract is introduced here.
  let { visible = false }: { visible?: boolean } = $props()
  const id = $props.id()
  const panelId = `${id}-panel`
  let root = $state<HTMLDivElement>(), orb = $state<HTMLButtonElement>()
  let expanded = $state(false)
  let mounted = $state(false)
  let placement = $state({ x: 8, y: 8, panelX: 8, panelY: 8, width: 330, maxHeight: 360 })
  const positionStyle = $derived({ x: `${placement.x}px`, y: `${placement.y}px`, panelX: `${placement.panelX}px`,
    panelY: `${placement.panelY}px`, width: `${placement.width}px`, maxHeight: `${placement.maxHeight}px` })

  function position() {
    // Only the absent-preference baseline in active plan-affix-float.js:6-17.
    // Drag, resize, reset, shared preferences and persistence belong to issue 258.
    const x = Math.max(8, innerWidth - 76)
    const y = Math.max(8, Math.min(Math.round(innerHeight * .55), innerHeight - 60))
    const width = Math.min(330, innerWidth - 16), maxHeight = Math.min(360, innerHeight - 16)
    const left = x - width - 12 >= 8 ? x - width - 12 : Math.min(innerWidth - width - 8, x + 64)
    placement = { x, y, width, maxHeight, panelX: Math.max(8, Math.min(left, innerWidth - width - 8)),
      panelY: Math.max(8, Math.min(y, innerHeight - maxHeight - 8)) }
  }
  onMount(() => { position(); mounted = true })

  function ownsInteraction() {
    const node = root
    return visible && !!node?.isConnected && !node.closest('dialog:not([open]), [hidden], [inert]') && node.getClientRects().length > 0 &&
      !Array.from(document.querySelectorAll('dialog:modal')).some(dialog => !dialog.contains(node))
  }
  function toggle() { if (ownsInteraction()) expanded = !expanded }
  function keys(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !ownsInteraction()) return
    // No drag/resize gesture is implemented in this slice. Do not let this
    // Escape close the fitting dialog or cancel a different owner's consent.
    event.preventDefault(); event.stopPropagation(); expanded = false; orb?.focus()
  }
</script>

<svelte:window onresize={position} />
<div class="plan-affix-float" bind:this={root} hidden={!mounted || !visible} role="presentation" onkeydown={keys}
  style:left={positionStyle.x} style:top={positionStyle.y}>
  <button type="button" class="plan-affix-orb" bind:this={orb} onclick={toggle}
    aria-expanded={expanded} aria-controls={panelId}
    aria-label={expanded ? t('loadouts.collapseBenefits') : t('loadouts.expandBenefits')}
    title={expanded ? t('loadouts.collapseBenefits') : t('loadouts.expandBenefits')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h8M5 12h14M5 17h10" /><circle cx="17" cy="7" r="2" /></svg>
    <span>{t('loadouts.benefitsShort')}</span>
  </button>
  <section id={panelId} class="plan-affixes" aria-label={t('loadouts.benefitsSummary')} tabindex="-1" hidden={!expanded}
    style:left={positionStyle.panelX} style:top={positionStyle.panelY}
    style:width={positionStyle.width} style:max-height={positionStyle.maxHeight}>
    <div class="plan-affix-float-head"><span>{t('loadouts.benefitsTitle')}</span></div>
    <div data-plan-affixes>{t('loadouts.benefitsUnavailable')}</div>
  </section>
</div>

<style>
  /* Active public style.css:681,696-707,710. Header SIZE RESET is issue 258, not a close action. */
  .plan-affix-float { position: fixed; width: 52px; height: 52px; z-index: 120; }
  .plan-affix-float[hidden], .plan-affix-float .plan-affixes[hidden] { display: none; }
  .plan-affix-orb { width: 52px; height: 52px; box-sizing: border-box; border-radius: 50%; padding: 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; border: 1px solid color-mix(in srgb, var(--accent) 65%, var(--line)); background: radial-gradient(circle at 30% 20%, color-mix(in srgb, var(--accent) 22%, var(--panel)), var(--bg)); color: var(--accent); box-shadow: 0 4px 18px var(--plan-float-shadow), inset 0 0 12px color-mix(in srgb, var(--accent) 8%, transparent); cursor: pointer; user-select: none; transition: box-shadow .15s, border-color .15s; }
  .plan-affix-orb svg { width: 22px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.4; }
  .plan-affix-orb span { font-size: 10px; line-height: 12px; }
  .plan-affix-orb:hover { background: var(--row); }
  .plan-affix-orb:hover, .plan-affix-orb[aria-expanded=true] { border-color: var(--accent); box-shadow: 0 4px 22px var(--plan-float-open-shadow), 0 0 14px color-mix(in srgb, var(--accent) 20%, transparent); }
  .plan-affix-orb:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .plan-affix-float .plan-affixes { position: fixed; box-sizing: border-box; display: flex; flex-direction: column; padding: 12px 14px; border: 1px solid var(--line); background: var(--panel); color: var(--text); box-shadow: 0 10px 30px var(--plan-float-open-shadow); border-radius: 6px; }
  .plan-affix-float-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; margin-bottom: 7px; flex-shrink: 0; overflow-wrap: anywhere; }
  [data-plan-affixes] { flex: 1; max-height: none; overflow: auto; min-height: 0; font-size: 11px; color: var(--muted); scrollbar-width: thin; overflow-wrap: anywhere; }
  @media (prefers-reduced-motion: reduce) { .plan-affix-orb { transition: none; } }
</style>
