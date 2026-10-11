<script lang="ts">
  import { language, renderMessage, t } from "../../settings/language.svelte"
  import type { CatalogItem } from '../../catalog/types'
  import type { Message } from '../../i18n/keyed/messages'
  import { tick } from 'svelte'
  import { defaultEngineClient, type EngineClient } from '../../engine/client'
  import { desktopHost } from '../../engine/host-contract'
  import type { FitInput } from '../../engine/types'
  import { hullIndex } from '../../library/model'
  import { evaluateInspector, type InspectorEvaluation } from '../../workbench/inspector'
  import { workbench } from '../../workbench/store.svelte'
  import { itemInfo } from '../../item-info/state.svelte'
  import { resources, defenses, channels, shipStats, stat } from '../../workbench/stats'

  let { input, client = defaultEngineClient, unavailable }: { input: FitInput; client?: EngineClient; unavailable?: Message } = $props()
  let evaluation = $state<InspectorEvaluation | null>(null)
  let dialog: HTMLDialogElement
  let origin: HTMLElement | null = null
  let feature = $state('')
  let imageFailed = $state(false)
  let shipElement: HTMLDivElement
  let menu = $state<HTMLElement>()
  let menuOpen = $state(false), menuLeft = $state(8), menuTop = $state(8)
  const hull = $derived(hullIndex.get(input.hullTypeId))
  let officialHull = $state<CatalogItem | null>(null)
  const hullName = $derived(officialHull ? language.item(officialHull) : workbench.catalogClient.source === 'engine'
    ? t('catalog.itemUnavailable', { typeId: input.hullTypeId }) : language.name(hull?.name ?? '舰船', hull?.en))
  $effect(() => {
    const catalog = workbench.catalogClient, id = input.hullTypeId
    let active = true
    officialHull = null
    if (catalog.source === 'engine') void catalog.type(id).then(result => {
      if (active && result.status === 'available') officialHull = result.value
    }).catch(() => {})
    return () => { active = false }
  })
  const status = $derived(!evaluation ? '计算中 · 当前数据不可用' : evaluation.status === 'received'
    ? t('fit.available') : '计算不可用 · 当前数据不可用')
  const result = $derived(evaluation?.result)
  const value = (key: string, unit: string, percent = false) => {
    const number = stat(result, key)
    return number === undefined ? t('fit.unavailable') : t('fit.value', {
      value: language.number(number, { maximumFractionDigits: percent ? 1 : 2, ...(percent ? { style: 'percent' } : {}) }), unit,
    })
  }
  $effect(() => { workbench.evaluation = evaluation?.result ?? null })

  $effect(() => {
    const currentInput = structuredClone($state.snapshot(input))
    const currentClient = client
    let active = true
    evaluation = null
    imageFailed = false
    if (unavailable) { evaluation = { status: 'unavailable', result: null }; return }
    void evaluateInspector(currentClient, currentInput).then(value => { if (active) evaluation = value })
    return () => { active = false }
  })

  function explain(name: string) {
    origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    feature = name
    dialog.showModal()
    void tick().then(() => { if (dialog.open) dialog.querySelector<HTMLButtonElement>('button')?.focus() })
  }
  function shipAction() {
    if (desktopHost()) itemInfo.open(input.hullTypeId, workbench.catalogClient, shipElement, true)
    else explain('装备安装与弹药装填')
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
  <div class="ship-label" translate="no">{officialHull?.englishName ?? (workbench.catalogClient.source === 'engine' ? '' : hull?.en ?? 'Ship')}</div>
  {#if input.hullTypeId === 587 && !imageFailed}
    <img src="./rifter-render.png" alt={hullName} onerror={() => { imageFailed = true }} />
  {:else}
    <div class="image-unavailable">{language.text("舰船图像不可用")}</div>
  {/if}
  <div class="ship-caption">{hullName}<small>{desktopHost() ? t('fit.equipmentHint') : language.text("装备安装与弹药装填暂不可用")}</small></div>
</div>
{#if menuOpen}
  <div class="ship-menu" role="menu" aria-label={language.text("舰船操作")} tabindex="-1" bind:this={menu}
    style:left={`${menuLeft}px`} style:top={`${menuTop}px`} onkeydown={menuKeys}>
    <div class="menu-title">{hullName}</div>
    <button role="menuitem" disabled title={language.text("弹药操作未接入")}>{language.text("卸载所有弹药")}</button>
    <button role="menuitem" onclick={() => {
      closeShipMenu(); itemInfo.open(input.hullTypeId, workbench.catalogClient, shipElement, true)
    }}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7v.5" /></svg><span>{language.text("查看信息")}</span></button>
  </div>
{/if}
<div class="panel-title"><span>{language.text("装配资源")}</span><small id="engine-status" role="status">{language.text(status)}</small></div>
<!-- Preserve the empty resource area in the frozen unavailable-engine state.
     No meters, zero values, or speculative engine stat keys are rendered. -->
<div id="resources" class:has-results={evaluation?.status === 'received'} aria-label={evaluation?.status === 'received' ? language.text("装配资源") : language.text("CPU、能量栅格与其他资源数值不可用")}>
  {#if evaluation?.status === 'received'}
    {#each resources as resource}
      {@const used = stat(result, resource.key + '.used')}
      {@const total = stat(result, resource.key + '.total')}
      <div class="resource"><span>{renderMessage(resource.label)}</span>
        <output data-stat={resource.key + '.used'} data-value={used}>{used === undefined || total === undefined ? t('fit.unavailable')
          : t('fit.meter', { used: language.number(used, { maximumFractionDigits: 2 }), total: language.number(total, { maximumFractionDigits: 2 }), unit: resource.unit })}</output>
        {#if used !== undefined && total !== undefined && total > 0}
          <meter min="0" max={total} value={used} aria-label={renderMessage(resource.label)}></meter>
        {/if}
      </div>
    {/each}
  {/if}
</div>
  <div class="notice">{unavailable ? renderMessage(unavailable) : evaluation?.error ? language.text(evaluation.error) : (evaluation?.status === 'received' ? t('fit.available') : client === defaultEngineClient && import.meta.env.DEV && !desktopHost()
  ? language.text("演示模式：尚未接入计算引擎，不会修改存档")
  : language.text("尚未接入可用计算结果，不会修改存档"))}</div>
<div id="ship-stats" class:live={!!desktopHost()}>
  {#if evaluation?.status === 'received'}
    {#each defenses as defense}
      <section class="stat-block defense"><div class="stat-line"><span>{renderMessage(defense.label)}</span>
        <output data-stat={'hp.' + defense.key} data-value={stat(result, 'hp.' + defense.key)}>{value('hp.' + defense.key, 'HP')}</output></div>
        <div class="resists">{#each channels as channel}
          <span>{renderMessage(channel.label)}<output data-stat={`resist.${defense.key}.${channel.key}`}>{value(`resist.${defense.key}.${channel.key}`, '', true)}</output></span>
        {/each}</div>
      </section>
    {/each}
    <section class="stat-block">
      {#each shipStats as entry}<div class="stat-line"><span>{renderMessage(entry.label)}</span>
        <output data-stat={entry.key} data-value={stat(result, entry.key)}>{value(entry.key, entry.unit)}</output></div>{/each}
    </section>
  {:else}<div class="stat-block profile-note" role="status">{language.text("资源、属性与估价暂不可用")}</div>{/if}
  {#each result?.issues.filter(issue => issue.path === null || !/^(high|med|low|rig|sub|drone):/.test(issue.path)) ?? [] as issue}
    <p class="notice" role="status">{t('fit.issue', { severity: issue.severity === 'error' ? t('fit.error') : t('fit.warning'), path: issue.path ?? 'ship', code: issue.code, message: issue.message })}</p>
  {/each}
  <section id="scenario-controls">
    <div class="panel-title scenario-heading"><span>{language.text("情景设置")}</span><button id="edit-scenario" onclick={() => explain('情景设置')}>{language.text("设置")}</button></div>
    <div class="scenario-inline">
      <select id="active-scenario" aria-label={language.text("应用情景")} title={language.text("情景计算尚未接入")} onchange={() => explain('情景计算')}>
        <option value="">{language.text("不应用情景")}</option>
      </select>
      <small>{language.text("仅本地 ·")} {import.meta.env.DEV ? language.text("演示样例") : language.text("计算不可用")}</small>
    </div>
  </section>
</div>

<dialog bind:this={dialog} aria-labelledby="inspector-dialog-title" onclose={() => {
  // Native dialog focus restoration happens before the queued close event. Do not
  // steal focus back if the user has already moved to another workbench control.
  if (!dialog.open && (document.activeElement === document.body || dialog.contains(document.activeElement))) origin?.focus()
}}>
  <div class="dialog-title"><b id="inspector-dialog-title">{language.text("功能尚未接入")}</b><button aria-label={language.text("关闭")} onclick={() => dialog.close()}>×</button></div>
  <p>{desktopHost() ? t('fit.scenarioUnavailable') : language.text(feature) + language.text("尚未接入。资源、属性与估价暂不可用；不会读取或修改个人存档。")}</p>
</dialog>

<style>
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
  .stat-line { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; margin: 7px 0; }
  .stat-line span { min-width: 0; overflow-wrap: anywhere; }
  .stat-line output { text-align: right; flex-shrink: 0; }
  .defense { border-bottom: 1px solid var(--line); }
  .resists { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); font-size: 10px; color: var(--muted); gap: 4px; }
  .resists output { display: block; color: var(--text); overflow-wrap: anywhere; }
  .notice { font-size: 10px; color: var(--muted); padding: 0 16px 10px; line-height: 1.8; overflow-wrap: anywhere; }
  .stat-block { padding: 8px 16px 12px; }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
  .scenario-heading { gap: 8px; }
  #ship-stats.live .scenario-heading { flex-wrap: wrap; }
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
