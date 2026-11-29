<script lang="ts">
  import { language, t } from '../../settings/language.svelte'
  import type { PlanBoosterEffects } from '../../engine/plan-analysis-types'

  let { offer, querying, selected, disabled, ontoggleeffect }: {
    offer: PlanBoosterEffects | undefined; querying: boolean; selected: number[]
    disabled: boolean; ontoggleeffect: (id: number) => void
  } = $props()
  let menu = $state<HTMLDivElement>()
  let context = $state.raw<{ id: number; name: string; origin: HTMLButtonElement } | null>(null)
  let left = $state(0), top = $state(0)
  const pixels = (value: number) => value + 'px'

  function openMenu(event: MouseEvent | KeyboardEvent, origin: HTMLButtonElement, id: number, name: string) {
    event.preventDefault()
    event.stopPropagation()
    if (disabled || !menu) return
    if (menu.matches(':popover-open')) menu.hidePopover()
    context = { id, name, origin }
    const bounds = origin.getBoundingClientRect()
    const pointer = event instanceof MouseEvent && event.button === 2
    left = pointer ? event.clientX : bounds.left
    top = pointer ? event.clientY : bounds.bottom
    menu.showPopover()
    left = Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8))
    top = Math.max(8, Math.min(top, innerHeight - menu.offsetHeight - 8))
    menu.querySelector('button')?.focus()
  }

  function closeMenu(toggle: boolean) {
    const current = context
    if (!current || !menu) return
    menu.hidePopover()
    context = null
    if (toggle && !disabled) ontoggleeffect(current.id)
    if (current.origin.isConnected) current.origin.focus({ preventScroll: true })
  }
</script>

<div class="plan-side-effects">
  {#if offer?.status === 'available'}
    {#if offer.effects.length}
      <span aria-live="polite" class:has-effects={selected.length > 0}>{t('loadouts.effectsCount', {
        selected: language.number(selected.length), total: language.number(offer.effects.length),
      })}</span>
      {#each offer.effects as effect (effect.effectId)}
        <button type="button" class="effect-chip" aria-pressed={selected.includes(effect.effectId)}
          aria-haspopup="menu" {disabled}
          onclick={() => ontoggleeffect(effect.effectId)}
          oncontextmenu={event => openMenu(event, event.currentTarget, effect.effectId, effect.displayName)}
          onkeydown={event => {
            if (!event.isComposing && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10'))
              openMenu(event, event.currentTarget, effect.effectId, effect.displayName)
          }}>
          <span translate="no">{effect.displayName}</span> <small aria-hidden="true">—</small>
        </button>
      {/each}
      <div class="effect-menu" bind:this={menu} popover="auto" role="menu" tabindex="-1"
        aria-label={context?.name ?? t('loadouts.effectActions')}
        style:left={pixels(left)} style:top={pixels(top)}
        onkeydown={event => {
          if (event.key !== 'Escape' || event.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          closeMenu(false)
        }}
        onkeyup={event => {
          if (event.key !== 'ContextMenu' || event.isComposing) return
          event.preventDefault()
          event.stopPropagation()
        }}
        ontoggle={event => { if (event.newState === 'closed' && !event.currentTarget.matches(':popover-open')) context = null }}>
        <button type="button" role="menuitem" onclick={() => closeMenu(true)} disabled={disabled}>
          {context && selected.includes(context.id) ? t('loadouts.effectDisable') : t('loadouts.effectEnable')}
        </button>
      </div>
    {:else}
      <span>{t('loadouts.effectsEmpty')}</span>
    {/if}
  {:else}
    <span>{offer?.unavailableReason === 'slotNotAdmitted' ? t('loadouts.effectsSlotUnavailable')
      : querying ? t('loadouts.effectsQuerying') : t('loadouts.effectsUnavailable')}</span>
    {#if selected.length}
      <span class="has-effects">{t('loadouts.effectsSelected', { count: language.number(selected.length) })}</span>
    {/if}
  {/if}
</div>

<style>
  .plan-side-effects {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    margin: 6px 8px 10px;
    font-size: 10px;
    color: var(--muted);
  }
  .plan-side-effects > span { align-self: center; }
  .effect-chip {
    padding: 3px 6px;
    max-width: 100%;
    border: 1px solid var(--line);
    background: var(--row);
    color: var(--muted);
    font-size: inherit;
    overflow-wrap: anywhere;
  }
  .effect-chip[aria-pressed=true] {
    color: var(--danger);
    border-color: var(--danger);
    background: color-mix(in srgb, var(--danger) 10%, var(--bg));
  }
  .effect-chip small { opacity: .7; font-size: 9px; }
  .effect-chip:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
  .has-effects { color: var(--danger); }
  .effect-menu {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 4px;
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--text);
    box-shadow: 0 8px 24px var(--shadow);
  }
  .effect-menu button { display: block; padding: 5px 8px; text-align: start; }
</style>
