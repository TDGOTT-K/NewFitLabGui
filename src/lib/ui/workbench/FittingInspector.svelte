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
  import {
    resources, defenses, channels, readings, sensors, shipAttribute, type ShipAttribute,
    shieldPeak, passiveShield, stat, maximumSpeedUnit, resourceUnit, outputStatUnit,
    directStatAttributes, directStatUnit,
  } from '../../workbench/stats'
  import type { FitResult } from '../../engine/types'
  import CapacitorPanel from './CapacitorPanel.svelte'
  import ApplicationPanel from './ApplicationPanel.svelte'

  const input = $derived(workbench.input)
  const client = $derived(workbench.engineClient)
  const evaluation = $derived(workbench.displayEvaluation)
  const previous = $derived(workbench.computation.result)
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
  const status = $derived(!evaluation ? t('inspector.calculating') : evaluation.status === 'received'
    ? t('fit.available') : t('inspector.unavailable'))
  const result = $derived(evaluation?.result)
  type Reading = (typeof readings)[keyof typeof readings]
  const comparing = $derived(!!workbench.equipmentPreview.result)
  const changed = (key: string) => comparing && stat(previous, key) !== stat(result, key)
  const officialUnit = (names: HostNames | undefined) => language.official(names)
  const positive = (number: number | undefined) => number !== undefined && number > 0
  const hasDroneBay = $derived(positive(stat(result, readings.bay.key)))
  const activeSensors = $derived(sensors.filter(({ id }) => positive(shipAttribute(result, id))))
  const hasDefense = $derived(defenses.some(layer => stat(result, 'hp.' + layer.key) !== undefined
    || channels.some(channel => resistance(result, 'resist.' + layer.key + '.' + channel.key) !== undefined)))

  const unitFor = (key: string, fallback?: string) => key === 'speed.max' ? speedUnit
    : fallback ?? language.official(directStatUnit(officialHull, input.hullTypeId, key))
  function value(source: FitResult | null | undefined, key: string, fallback?: string) {
    const number = stat(source, key)
    if (number === undefined) return t('fit.unavailable')
    const formatted = language.number(number, { maximumFractionDigits: 2,
      ...(source?.statInfo?.[key]?.scale === 'fraction' ? { style: 'percent' } : {}) })
    // Resolve each side of a preview against its own whole-output metadata.
    const label = outputStatUnit(source, key, officialUnit, unitFor(key, fallback))
    if (label === undefined) return Object.hasOwn(directStatAttributes, key) ? formatted : t('fit.unavailable')
    return t('fit.value', { value: formatted, unit: label })
  }
  function resistance(source: FitResult | null | undefined, key: string) {
    const info = source?.statInfo?.[key]
    return info && info.scale !== 'fraction' ? undefined : stat(source, key)
  }
  const percent = (fraction: number | undefined) => fraction === undefined ? t('inspector.summary.dash')
    : language.number(fraction, { style: 'percent', maximumFractionDigits: 0 })

  function attributeText(id: ShipAttribute, number: number | undefined) {
    if (number === undefined) return t('inspector.summary.dash')
    if (id === 70) return language.number(number, { minimumFractionDigits: 5, maximumFractionDigits: 5 })
    // The old motion panel formats final mass in tonnes. Keep data-value in kg.
    const formatted = language.number(id === 4 ? number / 1000 : number, { maximumFractionDigits: 2 })
    return id === 4 || id === 600 ? t('fit.value', { value: formatted, unit: id === 4 ? 't' : 'AU/s' }) : formatted
  }
  const meterValue = (source: FitResult | null | undefined, key: string, unit: string | undefined) => {
    const used = stat(source, key + '.used'), total = stat(source, key + '.total')
    const label = outputStatUnit(source, key + '.used', officialUnit, unit)
    return used === undefined || total === undefined || label === undefined ? t('fit.unavailable')
      : t('fit.meter', { used: language.number(used, { maximumFractionDigits: 2 }), total: language.number(total, { maximumFractionDigits: 2 }), unit: label })
  }
  const meterBefore = (key: string, unit: string | undefined) => {
    const used = stat(previous, key + '.used'), total = stat(previous, key + '.total')
    const label = outputStatUnit(previous, key + '.used', officialUnit, unit)
    return used === undefined || total === undefined || label === undefined ? t('fit.unavailable')
      : language.number(used, { maximumFractionDigits: 2 })
  }
  $effect(() => { workbench.computation.inputVersion; imageFailed = false })

  // Pending removes current values, which can clamp the inspector to the top.
  // Restore only that clamp, never a subsequent user scroll or a different fit.
  let lastOwner: typeof workbench.viewOwner | undefined
  let resumeScroll: (() => void) | undefined
  $effect.pre(() => {
    const owner = workbench.viewOwner, current = evaluation
    if (owner !== lastOwner) resumeScroll = undefined
    if (!current) {
      const pane = shipElement?.closest<HTMLElement>('.inspector')
      if (owner === lastOwner && pane?.scrollTop && !resumeScroll) {
        const top = pane.scrollTop
        resumeScroll = () => {
          if (pane.scrollTop !== Math.min(top, pane.scrollHeight - pane.clientHeight)) return
          void tick().then(() => {
            if (pane.isConnected && owner === workbench.viewOwner && evaluation?.status === 'received') pane.scrollTop = top
          })
        }
      }
      return
    }
    if (current.status === 'received') resumeScroll?.()
    resumeScroll = undefined
    lastOwner = owner
  })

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

{#snippet statOutput(key: string, label: string, fallback?: string)}
  {@const unit = outputStatUnit(result, key, officialUnit, unitFor(key, fallback))}
  <output data-stat={key} data-value={stat(result, key)} data-unit={unit} aria-label={label}>
    {#if changed(key)}<small class="preview-old">{value(previous, key, fallback)}{' → '}</small>{/if}{value(result, key, fallback)}
  </output>
{/snippet}

{#snippet statRow(entry: Reading)}
  <div class="stat-row" class:preview-changed={changed(entry.key)}>
    <span>{renderMessage(entry.label)}</span>
    {@render statOutput(entry.key, renderMessage(entry.label), entry.unit)}
  </div>
{/snippet}

{#snippet heading(label: string, entry: Reading)}
  <div class="panel-title">
    <span>{label}</span>
    <div class="section-summary" class:preview-changed={changed(entry.key)}>
      {#if entry === readings.bandwidth}<span title={t('inspector.summary.missing')}>{t('inspector.summary.dash')} / </span>{/if}{@render statOutput(entry.key, renderMessage(entry.label), entry.unit)}
    </div>
  </div>
{/snippet}

{#snippet attributeRow(label: string, id: ShipAttribute)}
  {@const current = shipAttribute(result, id)}
  {@const baseline = shipAttribute(previous, id)}
  {@const different = comparing && current !== baseline}
  <div class="stat-row" class:preview-changed={different}>
    <span>{label}</span>
    <output data-ship-attribute={id} data-value={current}>
      {#if different}<small class="preview-old">{attributeText(id, baseline)}{' → '}</small>{/if}{attributeText(id, current)}
    </output>
  </div>
{/snippet}

{#snippet missingRow(label: string, reason = t('inspector.summary.missing'))}
  <div class="stat-row" title={reason}><span>{label}</span><b>{t('inspector.summary.dash')}</b></div>
{/snippet}

{#snippet damageBars(layer?: string)}
  <div class="damage-bars">
    {#each channels as channel}
      {@const key = layer ? 'resist.' + layer + '.' + channel.key : undefined}
      {@const current = key ? resistance(result, key) : undefined}
      {@const baseline = key ? resistance(previous, key) : undefined}
      {@const different = comparing && current !== baseline}
      <div class="damage-cell" class:preview-changed={different} title={current === undefined ? t('inspector.summary.missing') : undefined}>
        <span class="damage-label">{renderMessage(channel.label)}</span>
        <div class={'mini-bar damage-' + channel.key}>
          {#if current !== undefined}
            <i style:width={Math.min(100, Math.max(0, current * 100)) + '%'}></i>
          {/if}
          <output data-stat={layer ? key : undefined} data-value={current} aria-label={renderMessage(channel.label)}>
            {#if different}<small class="preview-old">{percent(baseline)}{' → '}</small>{/if}{percent(current)}
          </output>
        </div>
        {#if !layer}
          <span class="damage-component"><b>{t('inspector.summary.dash')}</b><small>{t('inspector.summary.dps')}</small></span>
        {/if}
      </div>
    {/each}
  </div>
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
      {@const used = stat(result, resource.key + '.used')}
      {@const total = stat(result, resource.key + '.total')}
      {@const unit = resource.key === 'calibration' ? resource.unit
        : outputStatUnit(result, resource.key + '.used', officialUnit, language.official(resourceUnit(officialHull, input.hullTypeId, resource.key)))}
      <div class="resource" class:preview-changed={changed(resource.key + '.used') || changed(resource.key + '.total')}><span>{renderMessage(resource.label)}</span>
        <output data-stat={resource.key + '.used'} data-value={used}>{#if changed(resource.key + '.used') || changed(resource.key + '.total')}<small class="preview-old">{meterBefore(resource.key, unit)}{' → '}</small>{/if}{meterValue(result, resource.key, unit)}</output>
        {#if used !== undefined && total !== undefined && total > 0}
          <meter min="0" max={total} value={used} aria-label={renderMessage(resource.label)}></meter>
        {/if}
      </div>
    {/each}
  {/if}
</div>
  <div class="notice">{unavailable ? renderMessage(unavailable) : evaluation?.error ? renderMessage(evaluation.error) : (evaluation?.status === 'received' ? t('fit.available') : client === defaultEngineClient && import.meta.env.DEV && !desktopHost()
  ? t('inspector.fixtureNotice')
  : t('inspector.disconnectedNotice'))}</div>
<div id="ship-stats" class:live={!!desktopHost()}>
  {#if desktopHost() && evaluation?.status === 'received'}<CapacitorPanel />{/if}
  {#if evaluation?.status === 'received'}
    {@const peak = passiveShield(result)}
    {@const oldPeak = passiveShield(previous)}
    <div class="stat-block">
      {@render statRow(readings.capacity)}
      {@render statRow(readings.recharge)}
      {@render statRow(readings.stability)}
      {#if !hasDroneBay}
        <!-- Keep the basic capacity readings (including real zeros) without
             presenting a drone control group for a missing or empty bay. -->
        {@render statRow(readings.bandwidth)}
        {@render statRow(readings.bay)}
      {/if}
    </div>

    <!-- fit-eval-v1 supplies a basic total, not selected contributions or a
         scenario target. A selected module's application is never a subtotal. -->
    <section aria-label={t('inspector.summary.offense')} class="offense">
      <div class="panel-title">
        <span>{t('inspector.summary.offense')}</span>
        <span class="attack-total" class:preview-changed={changed(readings.dps.key)}>
          {@render statOutput(readings.dps.key, renderMessage(readings.dps.label), readings.dps.unit)}
        </span>
      </div>
      <div class="stat-block">
        {@render missingRow(t('inspector.summary.weaponDps'))}
        {@render missingRow(t('inspector.summary.droneDps'))}
        {@render missingRow(t('inspector.summary.dpsIncludingReloads'), t('inspector.summary.reloadMissing'))}
        {@render missingRow(t('inspector.summary.volleyDamageDph'), t('inspector.summary.volleyMissing'))}
        {@render damageBars()}
      </div>
    </section>

    <section aria-label={t('inspector.summary.defense')} class="defense">
      <div class="panel-title"><span>{t('inspector.summary.defense')}</span></div>
      <div class="stat-block">
        {#if hasDefense}<div class="profile-note">{t('inspector.summary.skillsAndEquipmentApplied')}</div>{/if}
        {#each defenses as defense}
          {@const hitpoints = 'hp.' + defense.key}
          <div class="defense-layer">
            <div class="stat-row" class:preview-changed={changed(hitpoints)}>
              <span>{renderMessage(defense.label)}</span>
              {@render statOutput(hitpoints, renderMessage(defense.label))}
            </div>
            {@render damageBars(defense.key)}
          </div>
        {/each}
        {@render missingRow(t('inspector.summary.totalHp'))}
        {@render missingRow(t('inspector.summary.activeShieldRepair'))}
        {@render missingRow(t('inspector.summary.armorRepair'))}
        {@render missingRow(t('inspector.summary.hullRepair'))}
        <div class="stat-row" class:preview-changed={comparing && peak !== oldPeak}>
          <span>{t('inspector.summary.passiveShieldRechargePeak')}</span>
          <output data-stat={shieldPeak} data-value={peak} title={peak === undefined ? t('inspector.summary.missing') : undefined}>
            {#if comparing && peak !== oldPeak}<small class="preview-old">{oldPeak === undefined ? t('inspector.summary.dash') : value(previous, shieldPeak)}{' → '}</small>{/if}{peak === undefined ? t('inspector.summary.dash') : value(result, shieldPeak)}
          </output>
        </div>
      </div>
    </section>

    {@render heading(t('inspector.summary.mobility'), readings.speed)}
    <div class="stat-block">
      {@render attributeRow(t('inspector.summary.mass'), 4)}
      {@render attributeRow(t('inspector.summary.inertiaModifier'), 70)}
      {@render statRow(readings.align)}
      {@render attributeRow(t('inspector.summary.warpSpeed'), 600)}
      {@render statRow(readings.signature)}
    </div>
    {@render heading(t('inspector.summary.lock'), readings.range)}
    <div class="stat-block">
      {@render missingRow(t('inspector.summary.maximumLockedTargets'))}
      {@render statRow(readings.scan)}
    </div>
    {#if hasDroneBay}
      <section class="drone-stats" aria-label={t('inspector.summary.drones')}>
        {@render heading(t('inspector.summary.drones'), readings.bandwidth)}
        <div class="stat-block">
          {@render missingRow(t('inspector.summary.controlRange'))}
          {@render missingRow(t('inspector.summary.maximumControlled'))}
          {@render statRow(readings.bay)}
        </div>
      </section>
    {/if}
    {#if activeSensors.length}
      <section class="sensor-stats" aria-label={t('inspector.summary.sensorSystems')}>
        <div class="panel-title"><span>{t('inspector.summary.sensorSystems')}</span>{#if result?.schemaVersion === 'fit-eval-v1'}<small translate="no">N</small>{/if}</div>
        <div class="stat-block">
          {#each activeSensors as sensor (sensor.id)}
            {@render attributeRow(t(sensor.label), sensor.id)}
          {/each}
        </div>
      </section>
    {/if}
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
  .resource { display: grid; grid-template-columns: auto 1fr; gap: 4px 8px; margin-bottom: 10px; font-size: 11px; }
  .resource output { text-align: right; }
  .resource meter { width: 100%; grid-column: 1 / -1; accent-color: var(--accent); }
  #ship-stats .panel-title { gap: 10px; overflow-wrap: anywhere; }
  #ship-stats .panel-title small { min-height: 0; }
  .section-summary, .attack-total { min-width: 0; margin-left: auto; text-align: right; font-variant-numeric: tabular-nums; }
  .section-summary { font-size: 12px; font-weight: 600; line-height: 1.5; color: var(--accent); }
  .attack-total { font-size: 14px; font-weight: 700; }
  .stat-row { display: flex; justify-content: space-between; align-items: center; padding: 7px 0; gap: 10px; font-size: 11px; }
  .stat-row > span { min-width: 0; overflow-wrap: anywhere; color: var(--muted); }
  .stat-row > b, .stat-row > output { flex-shrink: 0; max-width: 65%; overflow-wrap: anywhere; font-weight: 500; font-variant-numeric: tabular-nums; text-align: right; }
  .defense-layer + .defense-layer { border-top: 1px solid var(--line); margin-top: 9px; padding-top: 4px; }
  .damage-bars { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; margin: 8px 0 12px; }
  .damage-cell { display: flex; flex-direction: column; overflow-wrap: anywhere; }
  .damage-label { flex: 1; font-size: 10px; color: var(--muted); text-align: center; margin-bottom: 4px; }
  .mini-bar { position: relative; display: grid; place-items: center; min-height: 23px; border: 1px solid var(--line); background: var(--bg); }
  .mini-bar i { position: absolute; left: 0; top: 0; bottom: 0; opacity: .55; }
  .damage-cell:nth-child(1) i { background: var(--damage-em); }
  .damage-cell:nth-child(2) i { background: var(--damage-thermal); }
  .damage-cell:nth-child(3) i { background: var(--damage-kinetic); }
  .damage-cell:nth-child(4) i { background: var(--damage-explosive); }
  .mini-bar output { position: relative; min-width: 0; text-align: center; font: 11px/1 'Segoe UI', sans-serif; color: var(--text); text-shadow: 0 1px 3px var(--bg); }
  .damage-component { text-align: center; margin-top: 5px; font-variant-numeric: tabular-nums; line-height: 1.35; }
  .damage-component b { display: block; font-size: 10px; font-weight: 500; }
  .damage-component small { display: block; font-size: 9px; color: var(--muted); }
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
