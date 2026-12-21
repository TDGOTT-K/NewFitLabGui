<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte'
  import { language, t } from '../../settings/language.svelte'
  import type { FitDrone } from '../../engine/types'
  import { droneGroupSize } from '../../workbench/fitting'
  import { workbench } from '../../workbench/store.svelte'

  let { row, position, name }: { row: FitDrone; position: number; name: string } = $props()
  const owner = untrack(() => workbench.viewOwner)
  const client = untrack(() => workbench.catalogClient)
  const engine = untrack(() => workbench.engineClient)
  let alive = true
  let editing = $state(false)
  let composing = false
  let button: HTMLButtonElement | undefined = $state()
  const locked = $derived(!!workbench.fitting.share)
  const current = () => alive && !locked && owner === workbench.viewOwner && client === workbench.catalogClient &&
    engine === workbench.engineClient && workbench.fitting.drones[position] === row
  onDestroy(() => { alive = false })

  function selectQuantity(input: HTMLInputElement) {
    input.focus({ preventScroll: true })
    input.select()
  }
  function finish(input: HTMLInputElement, commit: boolean, restore: boolean) {
    if (!editing) return
    editing = false
    if (!current() || !input.isConnected || !input.checkVisibility()) return
    const count = input.valueAsNumber
    const container = input.closest('details')
    const index = position
    if (commit && !composing && Number.isSafeInteger(count) && count >= 1 && count <= 100000 && count !== row.count)
      workbench.editInventory('drone', { index: position }, count)
    if (restore) {
      const fitting = workbench.fitting
      void tick().then(() => {
        if (!container?.isConnected || !container.open || owner !== workbench.viewOwner ||
          client !== workbench.catalogClient || fitting !== workbench.fitting) return
        const target = button ?? container.querySelector<HTMLButtonElement>(`[data-position="${index}"] .drone-count`)
        if (target?.isConnected && target.checkVisibility()) target.focus({ preventScroll: true })
      })
    }
  }
  // Restored native rows can exceed the presentation group size. Never
  // materialize an unbounded number of buttons from a persisted quantity.
  const levels = $derived.by(() => {
    const size = Math.min(row.count, droneGroupSize)
    const start = row.active > size && row.active <= row.count ? row.active - size : 0
    return Array.from({ length: size }, (_, i) => start + i + 1)
  })
</script>

<span class="drone-quantity">
  {t('slots.quantity')}
  {#if editing}
    <input type="number" min="1" max="100000" step="1" value={row.count} use:selectQuantity
      aria-label={t('slots.carriedLabel', { name })}
      oncompositionstart={() => composing = true} oncompositionend={() => composing = false}
      onkeydown={event => {
        if (event.isComposing || composing || event.keyCode === 229 || !['Enter', 'Escape'].includes(event.key)) return
        event.preventDefault(); event.stopPropagation()
        finish(event.currentTarget, event.key === 'Enter', true)
      }}
      onblur={event => finish(event.currentTarget, true, false)} />
  {:else}
    <button class="drone-count" bind:this={button} aria-label={t('slots.carriedLabel', { name })}
      disabled={locked} onclick={() => { if (current()) { composing = false; editing = true } }}>{language.number(row.count)}</button>
  {/if}
</span>
{#if row.count > droneGroupSize}
  <label>{t('slots.deployed')}<input type="number" min="0" max={row.count} value={row.active} disabled={locked}
    aria-label={t('slots.deployedLabel', { name })} title={t('slots.deployedHint')}
    onchange={event => {
      if (current()) workbench.setDroneActive(position, event.currentTarget.valueAsNumber)
      event.currentTarget.value = String(row.active)
    }} /></label>
{/if}
<span class="drone-launch-boxes" role="group" aria-label={t('slots.deployedLabel', { name })} title={t('slots.deployedHint')}>
  {#each levels as level}
    <button class="drone-launch-box" class:lit={level <= row.active} aria-pressed={level <= row.active}
      aria-label={level === row.active ? t('slots.recallDrones', { name }) : t('slots.launchDrones', { name, count: level })}
      disabled={locked} onclick={() => {
        if (current()) workbench.setDroneActive(position, level === row.active ? 0 : level)
      }}></button>
  {/each}
</span>

<style>
  .drone-quantity { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); flex: none; }
  .drone-quantity button { border: 0; padding: 2px 4px; color: var(--text); font-variant-numeric: tabular-nums; }
  label { font-size: 10px; color: var(--muted); }
  .drone-quantity input { width: 48px; }
  input { width: 58px; display: block; padding: 4px; border: 1px solid var(--line); background: var(--bg); color: var(--text); margin-top: 3px; }
  .drone-launch-boxes { display: flex; gap: 5px; flex: none; margin-left: auto; }
  .drone-launch-box { width: 13px; height: 13px; padding: 0; border: 1px solid var(--muted); background: var(--bg); }
  .drone-launch-box.lit { background: var(--accent); border-color: var(--accent); box-shadow: 0 0 4px color-mix(in srgb, var(--accent) 35%, transparent); }
  .drone-launch-box:disabled { opacity: .2; }
</style>
