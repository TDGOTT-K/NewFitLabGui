<script lang="ts">
  import { language, renderMessage, t } from "../../settings/language.svelte"
  import type { CatalogClient, CatalogItem } from '../../catalog/types'
  import type { Message } from '../../i18n/keyed/messages'
  import { tick } from 'svelte'
  import { defaultEngineClient } from '../../engine/client'
  import { desktopHost } from '../../engine/host-contract'
  import { hullIndex } from '../../library/model'
  import companion from '../../library/hull-names.dev.json'
  import type { HostNames } from '../../catalog/metadata'
  import { workbench } from '../../workbench/store.svelte'
  import { formatFitIssue } from '../../workbench/inspector'
  import { itemInfo } from '../../item-info/state.svelte'
  import { resources, defenses, channels, shipStats, stat, maximumSpeedUnit, resourceUnit, resourceReading, type CapacityState, outputStatUnit, directStatAttributes, directStatUnit } from '../../workbench/stats'
  import type { FitResult } from '../../engine/types'
  import CapacitorPanel from './CapacitorPanel.svelte'
  import ApplicationPanel from './ApplicationPanel.svelte'

  const input = $derived(workbench.input)
  const client = $derived(workbench.engineClient)
  const evaluation = $derived(workbench.displayEvaluation)
  const committed = $derived(workbench.computation.evaluation)
  const previous = $derived(committed?.result)
  const unavailable = $derived(workbench.computation.unavailable)
  let dialog: HTMLDialogElement
  let origin: HTMLElement | null = null
  let feature = $state<Message>({ key: 'inspector.scenarioDialog', params: {} } satisfies Message)
  let imageFailed = $state(false)
  let shipElement: HTMLDivElement
  let menu = $state<HTMLElement>()
  let menuOpen = $state(false), menuLeft = $state(8), menuTop = $state(8)
  const menuPosition = $derived({ left: `${menuLeft}px`, top: `${menuTop}px` })
  const hull = $derived(hullIndex.get(input.hullTypeId))
  // Ancillary display only: canonical records and Host metadata stay untouched.
  const inspectorNames: Readonly<Record<string, HostNames>> = import.meta.env.DEV ? companion.namesByTypeId : {}
  const names = $derived(inspectorNames[input.hullTypeId])
  let hullMetadata = $state.raw<{ catalog: CatalogClient; item: CatalogItem } | null>(null)
  // Guard render-time identity as well as late promises: an old unit cannot label a new draft.
  const officialHull = $derived(hullMetadata?.catalog === workbench.catalogClient
    && hullMetadata.item.typeId === input.hullTypeId ? hullMetadata.item : null)
  const speedUnit = $derived(language.official(maximumSpeedUnit(officialHull, input.hullTypeId)))
  const hullName = $derived(officialHull ? language.item(officialHull) : workbench.catalogClient.source === 'engine'
    ? t('catalog.itemUnavailable', { typeId: input.hullTypeId }) : hull
      ? language.item({ name: hull.name, englishName: hull.en, ...(names ? { names } : {}) }) : t('inspector.ship'))
  $effect(() => {
    const catalog = workbench.catalogClient, id = input.hullTypeId
    let active = true
    hullMetadata = null
    if (catalog.source === 'engine') void catalog.type(id).then(result => {
      if (active && result.status === 'available') hullMetadata = { catalog, item: result.value }
    }).catch(() => {})
    return () => { active = false }
  })
  const status = $derived(!committed ? t('inspector.calculating') : committed.status === 'received'
    ? t('fit.available') : t('inspector.unavailable'))
  const result = $derived(evaluation?.result)
  const changed = (key: string) => !!workbench.equipmentPreview.result && stat(previous, key) !== stat(result, key)
  const officialUnit = (names: HostNames | undefined) => language.official(names)
  const value = (key: string, unit: string | undefined, percent = false, source: FitResult | null | undefined = result) => {
    const number = stat(source, key)
    if (number === undefined) return t('fit.unavailable')
    const percentage = source?.statInfo?.[key] ? source.statInfo[key].scale === 'fraction' : percent
    const formatted = language.number(number, { maximumFractionDigits: percentage ? 1 : 2, ...(percentage ? { style: 'percent' } : {}) })
    // Missing display metadata must not erase a real direct-stat number or invent a label.
    // data-unit distinguishes absent metadata from an explicitly empty official unit.
    const label = outputStatUnit(source, key, officialUnit, unit)
    if (label === undefined) return Object.hasOwn(directStatAttributes, key) ? formatted : t('fit.unavailable')
    return t('fit.value', { value: formatted, unit: label })
  }
  const capacityLabel = (state: CapacityState) => state === 'over' ? t('fit.capacityOver')
    : state === 'full' ? t('fit.capacityFull') : state === 'below' ? t('fit.capacityBelow') : t('fit.capacityUnknown')
  const amount = (number: number, unit?: string) => {
    const formatted = language.number(number, { maximumFractionDigits: 2 })
    return unit ? t('fit.value', { value: formatted, unit }) : formatted
  }
  const meterValue = ({ used, total, unit }: ReturnType<typeof resourceReading>, before = false) => {
    if (used === undefined || total === undefined || unit === undefined) return t('fit.unavailable')
    return before ? amount(used) : t('fit.meter', { used: amount(used), total: amount(total), unit })
  }
  $effect(() => { workbench.computation.inputVersion; imageFailed = false })

  function explain(message: Message) {
    origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    feature = message
    dialog.showModal()
    void tick().then(() => { if (dialog.open) dialog.querySelector<HTMLButtonElement>('button')?.focus() })
  }
  function shipAction() {
    if (desktopHost()) itemInfo.open(input.hullTypeId, workbench.catalogClient, shipElement, true)
    else explain({ key: 'inspector.equipmentDialog', params: {} } satisfies Message)
  }
  function scenarioAction(calculation = false) {
    explain(calculation ? { key: 'inspector.calculationDialog', params: {} } satisfies Message
      : { key: 'inspector.scenarioDialog', params: {} } satisfies Message)
  }
  async function openShipMenu(event: MouseEvent | KeyboardEvent) {
    event.preventDefault(); event.stopPropagation()
    const bounds = shipElement.getBoundingClientRect()
    menuOpen = true
    await tick()
    if (!menu) return
    menuLeft = Math.max(8, Math.min(event instanceof MouseEvent ? event.clientX : bounds.left, innerWidth - menu.offsetWidth - 8))
    menuTop = Math.max(8, Math.min(event instanceof MouseEvent ? event.clientY : bounds.bottom, innerHeight - menu.offsetHeight - 8))
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }
  function closeShipMenu(restore = true) {
    if (!menuOpen) return
    menuOpen = false
    if (restore) shipElement.focus({ preventScroll: true })
  }
  function menuKeys(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') event.preventDefault(); closeShipMenu(); return }
    if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); menu?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    }
  }
</script>

{#snippet previewValue(key: string, unit: string | undefined, percent = false)}
  {#if changed(key)}<small class="preview-old">{value(key, unit, percent, previous)}{' → '}</small>{/if}{value(key, unit, percent)}
{/snippet}

<svelte:window onpointerdown={event => {
  if (event.target instanceof Element && !event.target.closest('.ship-menu')) closeShipMenu(false)
}} onblur={() => closeShipMenu(false)} />

<div id="ship" bind:this={shipElement} tabindex="0" role="button" aria-label={t('catalog.shipAction', { name: hullName })}
  onclick={shipAction}
  oncontextmenu={openShipMenu}
  onkeydown={event => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { void openShipMenu(event); return }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); shipAction()
    }
  }}>
  <div class="ship-label" translate="no">{officialHull?.englishName ?? (workbench.catalogClient.source === 'engine' ? '' : hull?.en ?? t('inspector.shipLabel'))}</div>
  {#if input.hullTypeId === 587 && !imageFailed}
    <img src="./rifter-render.png" alt={hullName} onerror={() => { imageFailed = true }} />
  {:else}
    <div class="image-unavailable">{t('inspector.imageUnavailable')}</div>
  {/if}
  <div class="ship-caption">{hullName}<small>{desktopHost() ? t('fit.equipmentHint') : t('inspector.equipmentUnavailable')}</small></div>
</div>
{#if menuOpen}
  <div class="ship-menu" role="menu" aria-label={t('inspector.shipActions')} tabindex="-1" bind:this={menu}
    style:left={menuPosition.left} style:top={menuPosition.top} onkeydown={menuKeys}>
    <div class="menu-title">{hullName}</div>
    <button role="menuitem" disabled title={t('inspector.ammoUnavailable')}>{t('inspector.unloadAmmo')}</button>
    <button role="menuitem" onclick={() => {
      closeShipMenu(); itemInfo.open(input.hullTypeId, workbench.catalogClient, shipElement, true)
    }}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7v.5" /></svg><span>{t('inspector.showInfo')}</span></button>
  </div>
{/if}
<div class="panel-title"><span>{t('inspector.resources')}</span><small id="engine-status" role="status">{status}</small></div>
<!-- Preserve the empty resource area in the frozen unavailable-engine state.
     No meters, zero values, or speculative engine stat keys are rendered. -->
<div id="resources" class:has-results={evaluation?.status === 'received'} aria-label={evaluation?.status === 'received' ? t('inspector.resources') : t('inspector.resourcesUnavailable')}>
  {#if evaluation?.status === 'received'}
    {#each resources as resource}
      {@const key = resource.key}
      {@const hullUnit = key === 'calibration' ? undefined : officialUnit(resourceUnit(officialHull, input.hullTypeId, key))}
      {@const reading = resourceReading(result, key, officialUnit, hullUnit)}
      {@const { used, total, state, unit } = reading}
      {@const preview = changed(key + '.used') || changed(key + '.total')}
      {@const label = 'resource-' + key}
      {@const pair = meterValue(reading)}
      <div class="resource" class:over={state === 'over'} class:preview-changed={preview} data-capacity={state}>
        <span class="resource-label" id={label}>{renderMessage(resource.label)} <small>{capacityLabel(state)}</small></span>
        <output aria-labelledby={label} data-stat={key + '.used'} data-value={used} data-unit={unit}>
          {#if preview}<small class="preview-old">{meterValue(resourceReading(previous, key, officialUnit, hullUnit), true)}{' → '}</small>{/if}{pair}
        </output>
        {#if state !== 'unknown' && used !== undefined && total !== undefined}
          <meter min="0" max={total} value={Math.min(used, total)} aria-labelledby={label} aria-valuetext={pair}></meter>
        {:else if (used !== undefined || total !== undefined) && (unit === undefined || used === undefined || total === undefined)}
          <div class="partial">
            {#if used !== undefined}<span>{t('fit.resourceUsed', { value: amount(used, reading.usedUnit) })}</span>{/if}
            {#if total !== undefined}<span>{t('fit.resourceTotal', { value: amount(total, reading.totalUnit) })}</span>{/if}
          </div>
        {/if}
      </div>
    {/each}
  {/if}
</div>
<div class="notice">
  {#if unavailable}{renderMessage(unavailable)}
  {:else if committed?.error}{renderMessage(committed.error)}
  {:else if previous}
    <!-- fit-eval-v1 supplies diagnostics but neither whole-fit classification. -->
    <div class="fit-summary" role="status">
      <span>{t('fit.legalityUnknown')}</span>
      <span>{t('fit.completenessUnknown')}</span>
    </div>
  {:else if committed}
    {client === defaultEngineClient && import.meta.env.DEV && !desktopHost()
      ? t('inspector.fixtureNotice') : t('inspector.disconnectedNotice')}
  {/if}
</div>
<div id="ship-stats" class:live={!!desktopHost()}>
  {#if desktopHost() && evaluation?.status === 'received'}<CapacitorPanel />{/if}
  {#if evaluation?.status === 'received'}
    {#each defenses as defense}
      {@const hitpoints = 'hp.' + defense.key}
      {@const hitpointUnit = outputStatUnit(result, hitpoints, officialUnit, language.official(directStatUnit(officialHull, input.hullTypeId, hitpoints)))}
      <section class="stat-block defense"><div class="stat-line" class:preview-changed={changed(hitpoints)}><span>{renderMessage(defense.label)}</span>
        <output data-stat={hitpoints} data-value={stat(result, hitpoints)} data-unit={hitpointUnit}>{@render previewValue(hitpoints, hitpointUnit)}</output></div>
        <div class="resists">{#each channels as channel}
          {@const resistance = `resist.${defense.key}.${channel.key}`}
          <span class:preview-changed={changed(resistance)}>{renderMessage(channel.label)}<output data-stat={resistance}>{@render previewValue(resistance, '', true)}</output></span>
        {/each}</div>
      </section>
    {/each}
    <section class="stat-block">
      {#each shipStats as entry}
        {@const unit = outputStatUnit(result, entry.key, officialUnit, entry.key === 'speed.max' ? speedUnit : entry.unit ?? language.official(directStatUnit(officialHull, input.hullTypeId, entry.key)))}
        <div class="stat-line" class:preview-changed={changed(entry.key)}><span>{renderMessage(entry.label)}</span>
          <output data-stat={entry.key} data-value={stat(result, entry.key)} data-unit={unit}>{@render previewValue(entry.key, unit)}</output></div>{/each}
    </section>
    {#if desktopHost()}<ApplicationPanel />{/if}
  {:else}<div class="stat-block profile-note" role="status">{t('inspector.statsUnavailable')}</div>{/if}
  {#each result?.issues.filter(issue => issue.path === null || !/^(high|med|low|rig|sub|drone):/.test(issue.path)) ?? [] as issue}
    <p class="notice" role="status">{formatFitIssue(language.current, issue)}</p>
  {/each}
  <section id="scenario-controls">
    <div class="panel-title scenario-heading"><span>{t('inspector.scenario')}</span><button id="edit-scenario" onclick={() => scenarioAction()}>{t('inspector.settings')}</button></div>
    <div class="scenario-inline">
      <select id="active-scenario" aria-label={t('inspector.applyScenario')} title={t('inspector.scenarioUnavailable')} onchange={() => scenarioAction(true)}>
        <option value="">{t('inspector.noScenario')}</option>
      </select>
      <small>{import.meta.env.DEV ? t('inspector.localFixture') : t('inspector.localUnavailable')}</small>
    </div>
  </section>
</div>

<dialog bind:this={dialog} aria-labelledby="inspector-dialog-title" onclose={() => {
  // Native dialog focus restoration happens before the queued close event. Do not
  // steal focus back if the user has already moved to another workbench control.
  if (!dialog.open && (document.activeElement === document.body || dialog.contains(document.activeElement))) origin?.focus()
}}>
  <div class="dialog-title"><b id="inspector-dialog-title">{t('inspector.featureUnavailable')}</b><button aria-label={t('inspector.close')} onclick={() => dialog.close()}>×</button></div>
  <p>{desktopHost() ? t('fit.scenarioUnavailable') : renderMessage(feature)}</p>
</dialog>

<style>
  :global(.inspector.install-preview-active) #resources, :global(.inspector.install-preview-active) #ship-stats { border-left: 2px solid var(--hot); }
  .preview-old { font-size: 10px; font-weight: normal; color: var(--muted); white-space: normal; }
  .preview-changed { color: var(--hot); background: color-mix(in srgb, var(--hot) 7%, transparent); }
  .ship-menu { position: fixed; z-index: 100; width: 250px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; padding: 5px; background: var(--panel); border: 1px solid var(--floating-border); box-shadow: 0 14px 50px var(--shadow); }
  .menu-title { padding: 7px 9px 10px; color: var(--muted); font-size: 11px; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
  .ship-menu button { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; padding: 9px; font-size: 12px; text-align: left; }
  .ship-menu button:focus { background: var(--row); outline: 1px solid var(--accent); }
  .ship-menu svg { width: 16px; height: 16px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  #ship { position: relative; background: radial-gradient(ellipse, var(--ship-glow), var(--ship-bg) 70%); border-bottom: 1px solid var(--line); cursor: default; }
  #ship img { width: 100%; display: block; aspect-ratio: 1; object-fit: contain; }
  .image-unavailable { aspect-ratio: 1; display: grid; place-items: center; color: var(--muted); font-size: 11px; }
  .ship-label { position: absolute; top: 15px; left: 16px; font: 10px var(--font-brand); letter-spacing: 3px; color: var(--ship-label); }
  .ship-caption { position: absolute; bottom: 0; width: 100%; text-align: center; color: var(--ship-caption); font-size: 16px; padding: 25px 5px 13px; background: linear-gradient(transparent, var(--ship-caption-bg)); }
  .ship-caption small { display: block; font-size: 10px; color: var(--ship-hint); margin-top: 3px; }
  .panel-title { padding: 13px 16px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  .panel-title small { font-size: 10px; letter-spacing: 0; color: var(--muted); font-weight: 400; min-height: 2.8em; }
  #resources { padding: 16px; height: 79px; }
  #resources.has-results { height: auto; }
  .resource { --fill: var(--accent); display: grid; grid-template-columns: minmax(0, 1fr) fit-content(65%); align-items: baseline; gap: 4px 8px; margin-bottom: 12px; font-size: 11px; overflow-wrap: anywhere; }
  .resource-label, .partial, .fit-summary { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 6px; }
  .resource-label small, .partial { font-size: 10px; color: var(--muted); }
  .partial { grid-column: 1 / -1; justify-content: space-between; }
  .resource output { text-align: right; font: 14px var(--font-brand); }
  .resource.over { --fill: var(--danger); color: var(--danger); }
  .resource.over small:not(.preview-old) { color: inherit; }
  .resource meter { grid-column: 1 / -1; appearance: none; width: 100%; height: 4px; accent-color: var(--fill); }
  .resource meter::-webkit-meter-bar { height: 100%; background: var(--line); border: 0; border-radius: 0; }
  .resource meter::-webkit-meter-optimum-value { background: var(--fill); }
  .stat-line { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; margin: 7px 0; }
  .stat-line span { min-width: 0; overflow-wrap: anywhere; }
  .stat-line output { text-align: right; flex-shrink: 0; }
  .defense { border-bottom: 1px solid var(--line); }
  .resists { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); font-size: 10px; color: var(--muted); gap: 4px; }
  .resists output { display: block; color: var(--text); overflow-wrap: anywhere; }
  .notice { font-size: 10px; color: var(--muted); padding: 0 16px 10px; line-height: 1.8; overflow-wrap: anywhere; }
  .stat-block { padding: 8px 16px 12px; }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
  .scenario-heading { gap: 8px; flex-wrap: wrap; }
  .scenario-inline { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px; }
  .scenario-inline select { min-width: 0; flex: 1; background: var(--bg); color: var(--text); border: 1px solid var(--line); padding: 8px; font: 13.3333px Arial, sans-serif; }
  .scenario-inline small { width: 100%; color: var(--muted); }
  dialog { width: 430px; max-width: calc(100vw - 30px); padding: 0; border: 1px solid var(--accent); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--shadow); }
  .dialog-title { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  dialog p { padding: 0 16px; color: var(--muted); }
  @media (max-width: 820px) {
    #ship { grid-column: 1; grid-row: 1 / 4; align-self: start; }
    .panel-title:not(.scenario-heading) { grid-column: 2; grid-row: 1; }
    #resources { grid-column: 2; grid-row: 2; }
    .notice { grid-column: 2; grid-row: 3; }
    #ship-stats { grid-column: 1 / -1; grid-row: 4; }
  }
</style>
