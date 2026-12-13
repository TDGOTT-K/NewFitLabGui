<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { CatalogItem } from '../../catalog/types'
  import type { FitModule, FitResult } from '../../engine/types'
  import { modulePath } from '../../engine/types'
  import { language, renderMessage } from '../../settings/language.svelte'
  import { slotMetrics } from '../../workbench/slot-metrics'

  let { module, item, result, before, children }: {
    module: FitModule
    item?: CatalogItem
    result: FitResult | null
    before?: FitResult
    children: Snippet
  } = $props()

  type Field = ReturnType<typeof slotMetrics>[number]
  const path = $derived(modulePath(module))
  const fields: Field[] = $derived(slotMetrics(module, item, result, before))
  const number = (value?: number) => value === undefined ? '—' : language.number(value, { maximumFractionDigits: 2 })

  // Keep only baseline cell geometry across invalidations, including wrapped lines.
  const sizes = $state<Record<string, DOMRectReadOnly>>({})
  let positions = $state.raw<string[]>([])
  $effect(() => {
    if (result && !before) positions = fields.map(field => field.name)
  })
  const hidden = $derived(!result && positions.length > 0)
</script>

{#snippet metric(field: Field)}
  {@const label = renderMessage(field.label)}
  <span class="slot-metric" class:preview-changed={field.changed} data-metric={field.name}
    bind:contentRect={null, (rect: DOMRectReadOnly) => { if (!before && rect.height) sizes[field.name] = rect }}
    title={language.official(field.title) ?? label}>
    <span class="slot-metric-label">{label}</span>
    <b>{#if field.changed}<span class="preview-old">{number(field.previous)} → </span>{/if}{number(field.value)}</b>
    {#if field.unit}<span class="slot-metric-unit">{language.official(field.unit)}</span>{/if}
  </span>
{/snippet}

{#snippet group(resources: boolean)}
  {#if hidden}
    {@const cells = positions.filter(name => (name === 'cpu' || name === 'power') === resources)}
    {#if cells.length}
      <span class="metric-layout-placeholder" aria-hidden="true">
        {#each cells as name}
          {@const size = sizes[name]}
          <span class="slot-metric" data-metric={name}
            style:height={size && `${size.height}px`}
            style:width={module.rack === 'rig' && size ? `${size.width}px` : undefined}></span>
        {/each}
      </span>
    {/if}
  {:else}
    {#each fields.filter(field => (field.group === 'resources') === resources) as field (field.name)}
      {@render metric(field)}
    {/each}
  {/if}
{/snippet}

<span class="module-heading">
  <span class="module-identity">{@render children()}</span>
  {#if module.rack !== 'rig'}
    <span class="slot-resources" id={'resources-' + path}>{@render group(true)}</span>
  {/if}
</span>
{#if module.rack === 'rig'}
  <span class="rig-details" id={'details-' + path}>{@render group(false)}</span>
{:else}
  <span class="slot-metrics" id={'details-' + path}>{@render group(false)}</span>
{/if}

<style>
  .module-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .module-identity { min-width: 0; overflow-wrap: anywhere; }
  .slot-resources { display: grid; grid-template-columns: 82px 110px; gap: 8px; flex-shrink: 0; margin-left: auto; }
  .slot-resources .slot-metric { flex-wrap: nowrap; font-size: 11px; gap: 4px; }
  .slot-resources [data-metric=cpu] { grid-column: 1; }
  .slot-resources [data-metric=power] { grid-column: 2; }
  .slot-metrics { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 8px 12px; margin-top: 5px; padding-top: 5px; border-top: 1px solid var(--line); }
  .slot-metrics:empty, .slot-resources:empty { display: none; }
  .slot-metric { display: flex; align-items: baseline; gap: 3px; font-size: 10px; min-width: 0; }
  .slot-metrics .slot-metric { white-space: nowrap; flex-wrap: nowrap; }
  .slot-metric-label, .slot-metric-unit { color: var(--muted); }
  .slot-metric b { font-weight: 500; font-variant-numeric: tabular-nums; color: var(--text); }
  .slot-metric-unit { font-size: 9px; }
  .slot-metric-label { margin-right: 2px; }
  .rig-details { display: flex; flex-wrap: wrap; gap: 4px 12px; }
  .metric-layout-placeholder { display: contents; visibility: hidden; pointer-events: none; }
  .preview-changed { color: var(--hot); background: color-mix(in srgb, var(--hot) 7%, transparent); }
  .preview-old { font-size: 10px; font-weight: normal; color: var(--muted); }
  .slot-metric > * { min-width: 0; overflow-wrap: anywhere; white-space: normal; }
  @media (max-width: 900px) {
    .slot-resources { grid-template-columns: 68px 86px; gap: 5px; }
    .module-heading { gap: 6px; }
    .slot-resources .slot-metric { font-size: 10px; }
  }
  @container module-details (max-width: 379px) {
    .slot-metrics { grid-template-columns: repeat(2,minmax(0,1fr)); }
  }
  @container module-details (max-width: 239px) {
    .module-heading { flex-wrap: wrap; gap: 4px; }
    .slot-resources { grid-template-columns: minmax(0,1fr) minmax(0,1fr); width: 100%; }
  }
  @container module-details (max-width: 189px) {
    .slot-metrics { grid-template-columns: minmax(0,1fr); }
  }
</style>
