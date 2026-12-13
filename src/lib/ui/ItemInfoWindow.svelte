<script lang="ts">
  import { language, renderMessage, t } from "../settings/language.svelte"
  import { tick } from 'svelte'
  import { itemInfo } from '../item-info/state.svelte'
  import { readItemInformation, type ItemInformation } from '../item-info/model'
  import { readItemRequirements, type ItemRequirements } from '../item-info/requirements'
  import type { ItemInfoRequest } from '../item-info/state.svelte'
  import type { CatalogItem } from '../catalog/types'
  import { fittedSnapshot, type CatalogBuild } from '../item-info/fitted'
  import { infoSourceMessage, quoteLabel, quoteSourceMessage, requiredLevelLabel } from '../item-info/presentation'
  import { providerClient, unavailableQuote } from '../providers/client'
  import { readDeclaration, type DeclarationReading } from '../item-info/declarations'
  import type { TypeDescription, TypeTraits, TypeEffects } from '../engine/catalog-contract'
  import type { HostNames } from '../catalog/metadata'
  import TraitBonuses from './TraitBonuses.svelte'
  import EffectDeclarations from './EffectDeclarations.svelte'

  let { planWorkspace }: { planWorkspace?: string } = $props()
  let panel = $state<HTMLElement>()
  let closeButton = $state<HTMLButtonElement>()
  let information = $state<ItemInformation | null>(null)
  let description = $state<DeclarationReading<TypeDescription> | null>(null)
  let traits = $state<DeclarationReading<TypeTraits> | null>(null)
  let effects = $state<DeclarationReading<TypeEffects> | null>(null)
  let traitRequest: ItemInfoRequest | null = null, effectRequest: ItemInfoRequest | null = null
  let requirements = $state<ItemRequirements | null>(null)
  let requirementsRequest: ItemInfoRequest | null = null
  let quote = $state(unavailableQuote(0))
  let chosen = $state<string | null>(null)
  let subsystem = $state(false)
  let skillNames = $state.raw<Record<number, CatalogItem>>({})
  let build = $state.raw<CatalogBuild | null | undefined>(undefined)
  let checkingBuild = $state(false)
  let left = $state<number | null>(null), top = $state(100)
  let drag: { id: number; dx: number; dy: number } | null = null
  let imageFailed = $state(false)
  // Plan Details must live inside its own dialog when the fitting editor is modal.
  const request = $derived.by(() => {
    const current = itemInfo.request
    const owner = current?.context?.kind === 'plan' ? current.context.workspace : undefined
    return owner === planWorkspace ? current : null
  })
  const item = $derived(information?.item)
  const plan = $derived(request?.context?.kind === 'plan' ? request.context : null)
  const fitted = $derived(request?.context?.kind === 'fitted' ? request.context : null)
  const evaluation = $derived(fitted?.read())
  const snapshot = $derived(item && fitted && evaluation && build !== null && information?.source === 'engine'
    ? fittedSnapshot(item, fitted.path, evaluation, build) : null)
  const hasTraits = $derived(request?.ship || subsystem)
  const tabs = $derived([
    ...(hasTraits ? ['traits', 'requirements'] : []),
    ...(snapshot ? ['computed'] : []), 'base', ...(!hasTraits ? ['requirements'] : []), 'effects',
  ])
  // Even a click on the already selected tab is an explicit choice.
  const tab = $derived(chosen && tabs.includes(chosen) ? chosen : hasTraits ? 'traits' : snapshot ? 'computed' : 'base')
  const quoteTitle = $derived(quoteSourceMessage(quote, quote.source.fetchedAt ? new Date(quote.source.fetchedAt).toLocaleString(language.current) : ''))
  const sourceMessage = $derived(infoSourceMessage(quote, information?.source ?? 'unavailable', Boolean(item?.attributeInfo)))

  $effect(() => {
    const current = request
    if (!current) return
    let active = true
    information = null; requirements = null; requirementsRequest = null
    description = null; traits = null; effects = null; traitRequest = null; effectRequest = null
    imageFailed = false; chosen = null; subsystem = false; skillNames = {}
    build = undefined; checkingBuild = false
    if (current.context?.kind === 'fitted' && current.client.info) {
      build = null; checkingBuild = true
      void current.client.info().catch(() => null).then(value => {
        if (active) { build = value; checkingBuild = false }
      })
    }
    if (!current.ship && current.context?.kind !== 'plan' && typeof current.client.rack === 'function') {
      void current.client.rack(current.typeId).then(result => {
        if (active) subsystem = result.status === 'available' && result.value === 'sub'
      }).catch(() => {})
    }
    quote = unavailableQuote(current.typeId)
    void providerClient.quote(current.typeId).then(result => { if (active) quote = result })
    void tick().then(() => {
      if (!active || !panel || !closeButton) return
      if (left === null) left = Math.max(8, (innerWidth - panel.offsetWidth) / 2)
      clamp(); panel.scrollTop = 0; closeButton.focus({ preventScroll: true })
    })
    void readItemInformation(current.client, current.typeId).then(async result => {
      if (!active) return
      information = result
      await tick()
      if (active) clamp()
    })
    void readDeclaration(current.client, current.typeId, 'description').then(result => { if (active) description = result })
    return () => { active = false; drag = null }
  })
  $effect(() => {
    const current = request, pane = tab
    if (!current) return
    if (pane === 'traits' && traitRequest !== current) {
      traitRequest = current
      void readDeclaration(current.client, current.typeId, 'traits').then(result => {
        if (itemInfo.request !== current) return
        traits = result
        const ids = new Set(result.value?.traits?.types?.map(skill => skill.skillTypeId))
        for (const id of ids) {
          void readItemInformation(current.client, id).then(({ item }) => {
            if (itemInfo.request === current && item) skillNames = { ...skillNames, [id]: item }
          })
        }
      })
    }
    if (pane === 'effects' && effectRequest !== current) {
      effectRequest = current
      void readDeclaration(current.client, current.typeId, 'effects').then(result => { if (itemInfo.request === current) effects = result })
    }
  })
  $effect(() => {
    const current = request
    if (!current || tab !== 'requirements' || requirementsRequest === current) return
    requirementsRequest = current
    void readItemRequirements(current.client, current.typeId).then(result => {
      // Changing tabs does not cancel the one read, but replacing/closing an item does.
      if (itemInfo.request === current) requirements = result
    })
  })
  $effect(() => {
    // Long official metadata and locale changes can resize an already open pane.
    tab; tabs; information; requirements; description; traits; skillNames; effects; evaluation; checkingBuild; language.current
    void tick().then(clamp)
  })

  function clamp() {
    if (!panel || !request) return
    left = Math.max(8, Math.min(left ?? 8, innerWidth - panel.offsetWidth - 8))
    top = Math.max(8, Math.min(top, innerHeight - panel.offsetHeight - 8))
  }
  function startDrag(event: PointerEvent) {
    if (event.button !== 0 || event.target instanceof Element && event.target.closest('button, a')) return
    event.preventDefault()
    if (!panel) return
    const bounds = panel.getBoundingClientRect()
    drag = { id: event.pointerId, dx: event.clientX - bounds.left, dy: event.clientY - bounds.top }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  function moveDrag(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return
    left = event.clientX - drag.dx; top = event.clientY - drag.dy; clamp()
  }
  function escape(event: KeyboardEvent) {
    if (!request || event.key !== 'Escape' || event.defaultPrevented) return
    // A foreground menu/modal owns its Escape; this is a non-modal window.
    if (event.target instanceof Element && (event.target.closest('[role="menu"]') ||
      event.target.closest('dialog[open]') !== panel?.closest('dialog[open]'))) return
    event.preventDefault(); itemInfo.close()
  }

  function tabLabel(value: string) {
    if (value === 'traits') return t('itemInfo.tabTraits')
    if (value === 'requirements') return t('itemInfo.tabRequirements')
    if (value === 'computed') return t('itemInfo.tabFitted')
    if (value === 'base') return t('itemInfo.tabBase')
    return t('itemInfo.tabEffects')
  }
  const pixels = (value: number) => `${value}px`
  const iconUrl = (typeId: number) => typeId === 587 ? './rifter.png' : `https://images.evetech.net/types/${typeId}/icon?size=64`

</script>

<svelte:window onresize={clamp} onkeydown={escape} onblur={() => { drag = null }} />

{#if request}
  <div id="info-window" role="dialog" lang={language.current} tabindex="-1" aria-labelledby="info-title" aria-describedby="info-source"
    bind:this={panel} style:left={pixels(left ?? 8)} style:top={pixels(top)} data-source={information?.source ?? 'unavailable'}>
    <div class="info-titlebar" role="presentation" onpointerdown={startDrag} onpointermove={moveDrag}
      onpointerup={() => { drag = null }} onpointercancel={() => { drag = null }} onlostpointercapture={() => { drag = null }}>
      {#if item && !request.ship && !plan}
        <a id="info-title" href="#tree" title={t('catalog.locateItem')} onclick={event => { event.preventDefault(); itemInfo.locate() }}>{language.path(item).join(' › ')}</a>
      {:else}<span id="info-title">{item ? language.path(item).join(' › ') : t('catalog.itemIdentity', { typeId: request.typeId })}</span>{/if}
      <button id="info-close" bind:this={closeButton} aria-label={t('itemInfo.close')} onclick={() => itemInfo.close()}>×</button>
    </div>
    <span id="info-source" class="sr-only">{renderMessage(sourceMessage)}</span>
    <div id="info-content" aria-busy={!information}>
      {#if !information}<p class="profile-note" role="status">{t('itemInfo.loading')}</p>
      {:else if item}
        <div class="info-identity">
          {#if !imageFailed}<img src={iconUrl(item.typeId)} alt="" onerror={() => { imageFailed = true }} />
          {:else}<div class="icon-unavailable" aria-label={t('itemInfo.imageUnavailable')}></div>{/if}
          <div><h2>{language.item(item)}</h2><small translate="no">{item.englishName}</small><p class="profile-note" aria-label={t('itemInfo.valuationLabel')} data-cache-state={quote.source.cacheState}
            title={renderMessage(quoteTitle)} aria-describedby="info-price-source">
            {renderMessage(quoteLabel(quote, quote.status === 'available' ? language.number(quote.value!, { maximumFractionDigits: 2 }) : '', language.number(0.01)))}
          </p></div>
        </div>
        <span id="info-price-source" class="sr-only">{renderMessage(quoteTitle)}</span>
        {#if description?.status === 'received'}
          {#if description.value.description !== null}<p class="info-description" data-description-state="present">{language.official(description.value.description as HostNames) ?? t('catalog.metadataUnavailable')}</p>{/if}
        {:else if item.description}<p class="info-description">{item.description}</p>{/if}
        {#if plan}
          <p class="profile-note" data-info-plan-id={plan.planId} data-plan-slot={plan.item.kind + ':' + plan.item.slot}>
            {plan.item.kind === 'implant' ? t('loadouts.implant') : t('loadouts.booster')} · {t('loadouts.slot', { slot: plan.item.slot })}<br />
            {t('itemInfo.snapshotPlanUnavailable')} {t('loadouts.analysisSimulation')}
          </p>
        {:else if fitted && !snapshot}
          <p class="profile-note" role="status">{evaluation === undefined || checkingBuild ? t('inspector.calculating') : t('itemInfo.snapshotUnavailable')}</p>
        {/if}
        <nav class="info-tabs" aria-label={t('itemInfo.tabs')}>
          {#each tabs as value (value)}<button data-info-tab={value} aria-pressed={tab === value} onclick={() => { chosen = value }}>{tabLabel(value)}</button>{/each}
        </nav>
        <div data-info-pane={tab}>
          {#if tab === 'traits'}
            {#if traits?.status === 'received'}
              {#if traits.value.traits === null}<p class="profile-note">{t('catalog.noDeclarations')}</p>
              {:else}
                <section class="ship-info-group">
                  <h3>{t('catalog.roleBonuses')}</h3><TraitBonuses bonuses={traits.value.traits.roleBonuses} />
                </section>
                {#each traits.value.traits.types ?? [] as skill}
                  {@const name = skillNames[skill.skillTypeId]}
                  <section class="ship-info-group" data-skill-id={skill.skillTypeId}>
                    <h3>{t('itemInfo.skillPerLevel', { skill: name ? language.item(name) : t('catalog.itemIdentity', { typeId: String(skill.skillTypeId) }) })}</h3>
                    <TraitBonuses bonuses={skill.bonuses} />
                  </section>
                {/each}
                <section class="ship-info-group">
                  <h3>{t('catalog.miscBonuses')}</h3><TraitBonuses bonuses={traits.value.traits.miscBonuses} />
                </section>
              {/if}
            {:else}<p class="profile-note">{traits === null && request.client.traits ? t('itemInfo.loading') : t('itemInfo.traitsUnavailable')}</p>{/if}
            <p class="profile-note">{t('itemInfo.traitsCalculationNote')}</p>
          {:else if tab === 'requirements'}
            <section class="info-requirements" aria-label={t('itemInfo.tabRequirements')} aria-busy={!requirements}
              data-requirements-state={requirements?.status ?? 'loading'}>
              <h3>{t('itemInfo.tabRequirements')}</h3>
              {#if !requirements}<p class="profile-note" role="status">{t('itemInfo.requirementsLoading')}</p>
              {:else if requirements.status === 'unavailable'}<p class="profile-note" role="status">{t('itemInfo.requirementsUnavailable')}</p>
              {:else if requirements.status === 'error'}<p class="profile-note" role="status">{renderMessage(requirements.diagnostic)}</p>
              {:else}
                {#if requirements.rows.length}
                  {#each requirements.rows as skill (skill.typeId)}
                    <div class="ship-required-skill" role="group" aria-label={t('itemInfo.requiredSkill')}
                      data-skill-id={skill.typeId} data-required-level={skill.level}>
                      <span title={t('catalog.itemIdentity', { typeId: skill.typeId })}>
                        {skill.information.item ? language.item(skill.information.item) : t('catalog.itemIdentity', { typeId: skill.typeId })}
                        {#if !skill.information.item}<p class="profile-note">{renderMessage(skill.information.diagnostic)}</p>{/if}
                      </span>
                      <b title={t('itemInfo.requiredLevel')}>{requiredLevelLabel(skill.level) ?? t('catalog.metadataUnavailable')}</b>
                    </div>
                  {/each}
                {:else}<p class="profile-note" role="status">{t('itemInfo.requirementsEmpty')}</p>{/if}
                <p class="profile-note">{t('itemInfo.requirementsCatalogNote')}</p>
              {/if}
            </section>
          {:else if tab === 'computed' && snapshot && fitted?.path}
            <section data-item-path={fitted.path} data-input-version={fitted.inputVersion}>
              <p class="profile-note">{t('itemInfo.snapshotFitted', { path: fitted.path })}</p>
              {#if snapshot.diagnostic}<p class="profile-note" role="status">{t('itemInfo.snapshotDiagnostic')}</p>{/if}
              <dl>
                {#each snapshot.rows as row (row.id)}
                  <div class="item-attribute" data-attribute-id={row.id}>
                    <dt>{language.official(row.attribute.displayName) ?? t('catalog.attributeIdentity', { id: row.id })}</dt>
                    <dd>
                      {#if row.value === undefined}{t('fit.unavailable')}
                      {:else}
                        {@const value = language.number(row.value, { maximumSignificantDigits: 21 })}
                        {@const unit = language.official(row.attribute.unit?.displayName)}
                        {unit ? t('fit.value', { value, unit }) : value}
                      {/if}
                    </dd>
                  </div>
                {/each}
              </dl>
            </section>
          {:else if tab === 'base'}
            {#if item.attributeInfo}
              <p class="profile-note">{t('catalog.attributeMetadata')}</p>
              <table class="attribute-metadata">
                <thead><tr><th>{t('catalog.attributeLabel')}</th><th>{t('catalog.valueLabel')}</th><th>{t('catalog.unitLabel')}</th></tr></thead>
                <tbody>{#each Object.entries(item.attributeInfo) as [id, attribute] (id)}
                  <tr data-attribute-id={id}>
                    <td>{language.official(attribute.displayName) ?? t('catalog.metadataUnavailable')}</td>
                    <td>{item.attributes?.[Number(id)] === undefined ? t('catalog.metadataUnavailable') : language.number(item.attributes[Number(id)]!, { maximumSignificantDigits: 21 })}</td>
                    <td>{language.official(attribute.unit?.displayName) ?? t('catalog.metadataUnavailable')}</td>
                  </tr>
                {/each}</tbody>
              </table>
            {:else}<p class="profile-note">{t('itemInfo.attributesUnavailable')}</p>{/if}
          {:else if effects?.status === 'received'}<EffectDeclarations effects={effects.value.effects} />
          {:else}<p class="profile-note">{effects === null && request.client.effects ? t('itemInfo.loading') : t('itemInfo.effectsUnavailable')}</p>{/if}
        </div>
        <p class="profile-note" role="status">{item.attributeInfo ? t('catalog.metadataReady') : renderMessage(information.diagnostic)}</p>
      {:else}<p class="notice" role="status">{renderMessage(information.diagnostic)}</p>{/if}
    </div>
  </div>
{/if}

<style>
  #info-window, #info-window * { box-sizing: border-box; }
  #info-window { position: fixed; z-index: 90; width: 510px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; overflow-anchor: none; background: var(--panel); border: 1px solid var(--floating-border); box-shadow: 0 20px 80px var(--dialog-backdrop); color: var(--text); }
  .info-titlebar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 8px 10px 8px 16px; background: var(--row); border-bottom: 1px solid var(--line); cursor: move; touch-action: none; user-select: none; }
  #info-title { font-size: 11px; line-height: 1.7; color: var(--accent); flex: 1; min-width: 0; overflow-wrap: anywhere; }
  a#info-title { text-decoration: none; cursor: pointer; }
  a#info-title:hover { color: var(--text); }
  a#info-title:focus-visible { outline: 1px solid var(--accent); }
  .info-titlebar button { font-size: 23px; line-height: 1; padding: 4px 8px; border-color: transparent; flex-shrink: 0; }
  .info-titlebar button:hover { color: var(--danger); border-color: var(--danger); }
  #info-content { padding: 20px; }
  .info-identity { display: flex; align-items: center; gap: 16px; }
  .info-identity img, .icon-unavailable { width: 64px; height: 64px; flex-shrink: 0; }
  .info-identity h2 { font-size: 17px; font-weight: 500; margin: 0 0 5px; }
  .info-identity > div { min-width: 0; overflow-wrap: anywhere; }
  .attribute-metadata { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 11px; }
  .attribute-metadata th, .attribute-metadata td { text-align: left; padding: 6px; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; vertical-align: top; }
  .item-attribute { display: flex; justify-content: space-between; gap: 18px; padding: 9px 0; border-bottom: 1px solid var(--line); font-size: 12px; }
  .item-attribute dt { color: var(--muted); }
  .item-attribute dt, .item-attribute dd, .ship-info-group h3 { min-width: 0; overflow-wrap: anywhere; }
  .item-attribute dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
  .ship-info-group h3, .info-requirements h3 { font-size: 12px; font-weight: 500; color: var(--accent); margin: 16px 0 8px; }
  .ship-required-skill { display: flex; justify-content: space-between; gap: 18px; padding: 10px 4px; border-bottom: 1px solid var(--line); font-size: 12px; }
  .ship-required-skill > span { min-width: 0; overflow-wrap: anywhere; }
  .ship-required-skill b { color: var(--accent); flex-shrink: 0; }
  .info-identity small { color: var(--muted); font-size: 11px; }
  .info-description { margin: 18px 0 0; font-size: 12px; line-height: 1.9; color: var(--text); white-space: pre-line; overflow-wrap: anywhere; }
  .info-tabs { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 18px; border-bottom: 1px solid var(--line); padding-bottom: 7px; }
  .info-tabs button { font-size: 12px; padding: 5px 12px; }
  .info-tabs button[aria-pressed=true] { color: var(--accent); border-color: var(--accent); background: var(--row); }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
  .notice { font-size: 10px; color: var(--muted); padding: 0 16px 19px; line-height: 1.8; overflow-wrap: anywhere; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
