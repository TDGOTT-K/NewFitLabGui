<script lang="ts">
  import { language, t } from "../settings/language.svelte"
  import { tick } from 'svelte'
  import { itemInfo } from '../item-info/state.svelte'
  import { readItemInformation, type ItemInformation } from '../item-info/model'
  import { providerClient, unavailableQuote } from '../providers/client'

  let panel = $state<HTMLElement>()
  let closeButton = $state<HTMLButtonElement>()
  let information = $state<ItemInformation | null>(null)
  let quote = $state(unavailableQuote(0))
  let tab = $state('traits')
  let left = $state<number | null>(null), top = $state(100)
  let drag: { id: number; dx: number; dy: number } | null = null
  let imageFailed = $state(false)
  const request = $derived(itemInfo.request)
  const item = $derived(information?.item)
  const tabs = $derived(request?.ship ? ['traits', 'requirements', 'base', 'effects'] : ['base', 'effects'])
  const labels: Record<string, string> = { traits: '特性加成', requirements: '所需技能', base: '基础属性', effects: '效果定义' }
  const quoteTitle = $derived([
    quote.source.provider, language.text('单件市场均价，非即时采购价'),
    quote.source.fetchedAt ? new Date(quote.source.fetchedAt).toLocaleString(language.current) : language.text('无可用快照'),
    language.text(quote.source.cacheState === 'stale' ? '过期缓存' : quote.source.cacheState === 'cached' ? '缓存'
      : quote.source.cacheState === 'fresh' ? '新快照' : '未连接价格来源'),
    quote.source.reason === 'CONSENT_REQUIRED' || quote.source.reason === 'BROWSER_ONLY' ? language.text('需要桌面端价格来源同意')
      : quote.source.reason ? language.text('价格来源读取失败') : '',
  ].filter(Boolean).join(' · '))

  $effect(() => {
    const current = request
    if (!current) return
    let active = true
    information = null; imageFailed = false; tab = current.ship ? 'traits' : 'base'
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
    return () => { active = false; drag = null }
  })
  $effect(() => {
    // Long official metadata and locale changes can resize an already open pane.
    tab; information; language.current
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
    if (event.target instanceof Element && event.target.closest('[role="menu"], dialog[open]')) return
    event.preventDefault(); itemInfo.close()
  }
</script>

<svelte:window onresize={clamp} onkeydown={escape} onblur={() => { drag = null }} />

{#if request}
  <div id="info-window" role="dialog" tabindex="-1" aria-labelledby="info-title" aria-describedby="info-source"
    bind:this={panel} style:left={`${left ?? 8}px`} style:top={`${top}px`} data-source={information?.source ?? 'unavailable'}>
    <div class="info-titlebar" role="presentation" onpointerdown={startDrag} onpointermove={moveDrag}
      onpointerup={() => { drag = null }} onpointercancel={() => { drag = null }} onlostpointercapture={() => { drag = null }}>
      <span id="info-title">{item ? language.path(item).join(' › ') : t('catalog.itemIdentity', { typeId: request.typeId })}</span>
      <button id="info-close" bind:this={closeButton} aria-label={language.text("关闭物品信息")} onclick={() => itemInfo.close()}>×</button>
    </div>
    <span id="info-source" class="sr-only">{quote.status === 'available'
      ? language.text('物品目录元数据；单件价格来自独立 ESI 来源，不是装配估价。') : information?.source === 'display-fixture'
      ? language.text("固定演示物品信息，非实时引擎。属性、技能、特性、效果和估价不可用。")
      : item?.attributeInfo ? t('catalog.sourceMetadata')
      : information?.source === 'engine' ? language.text("NewFitlab 引擎目录元数据；成功属性内容尚未验收，估价不可用。") : language.text("物品目录暂不可用。")}</span>
    <div id="info-content" aria-busy={!information}>
      {#if !information}<p class="profile-note" role="status">{language.text("正在读取物品属性…")}</p>
      {:else if item}
        <div class="info-identity">
          {#if !imageFailed}<img src={item.typeId === 587 ? './rifter.png' : `https://images.evetech.net/types/${item.typeId}/icon?size=64`} alt="" onerror={() => { imageFailed = true }} />
          {:else}<div class="icon-unavailable" aria-label={language.text("物品图像不可用")}></div>{/if}
          <div><h2>{language.item(item)}</h2><small translate="no">{item.englishName}</small><p class="profile-note" aria-label={language.text('物品参考估价')} data-cache-state={quote.source.cacheState}
            title={quoteTitle} aria-describedby="info-price-source">
            {quote.status === 'available' ? language.text('参考估价') + ' · ' + (quote.value! > 0 && quote.value! < 0.01 ? '<' + language.number(0.01) : language.number(quote.value!, { maximumFractionDigits: 2 })) + ' ISK' : language.text(quote.status === 'missing' ? '参考估价 · 暂无报价' : '参考估价 · 暂不可用')}
          </p></div>
        </div>
        <span id="info-price-source" class="sr-only">{quoteTitle}</span>
        {#if item.description}<p class="info-description">{language.text(item.description)}</p>{/if}
        <nav class="info-tabs" aria-label={language.text("物品信息分页")}>
          {#each tabs as value}<button aria-pressed={tab === value} onclick={() => { tab = value }}>{language.text(labels[value])}</button>{/each}
        </nav>
        <div data-info-pane={tab}>
          {#if tab === 'traits'}
            <p class="profile-note">{language.text("当前来源未提供特性说明。")}</p>
            <p class="profile-note">{language.text("特性说明 · 加成是否已计算以装配结果为准")}</p>
          {:else if tab === 'requirements'}<p class="profile-note">{language.text("技能要求显示暂不可用，未判断当前角色是否满足技能链。")}</p>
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
            {:else}<p class="profile-note">{language.text("基础属性暂不可用；成功属性内容需要后续固定样例验收。")}</p>{/if}
          {:else}<p class="profile-note">{language.text("效果定义暂不可用；不代表本次装配的执行日志。")}</p>{/if}
        </div>
        <p class="profile-note" role="status">{item.attributeInfo ? t('catalog.metadataReady') : language.text(information.diagnostic)}</p>
      {:else}<p class="notice" role="status">{language.text(information.diagnostic)}</p>{/if}
    </div>
  </div>
{/if}

<style>
  #info-window, #info-window * { box-sizing: border-box; }
  #info-window { position: fixed; z-index: 90; width: 510px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; background: var(--panel); border: 1px solid var(--floating-border); box-shadow: 0 20px 80px var(--dialog-backdrop); color: var(--text); }
  .info-titlebar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 8px 10px 8px 16px; background: var(--row); border-bottom: 1px solid var(--line); cursor: move; touch-action: none; user-select: none; }
  #info-title { font-size: 11px; line-height: 1.7; color: var(--accent); flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .info-titlebar button { font-size: 23px; line-height: 1; padding: 4px 8px; border-color: transparent; flex-shrink: 0; }
  .info-titlebar button:hover { color: var(--danger); border-color: var(--danger); }
  #info-content { padding: 20px; }
  .info-identity { display: flex; align-items: center; gap: 16px; }
  .info-identity img, .icon-unavailable { width: 64px; height: 64px; flex-shrink: 0; }
  .info-identity h2 { font-size: 17px; font-weight: 500; margin: 0 0 5px; }
  .info-identity > div { min-width: 0; overflow-wrap: anywhere; }
  .attribute-metadata { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 11px; }
  .attribute-metadata th, .attribute-metadata td { text-align: left; padding: 6px; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; vertical-align: top; }
  .info-identity small { color: var(--muted); font-size: 11px; }
  .info-description { margin: 18px 0 0; font-size: 12px; line-height: 1.9; color: var(--text); white-space: pre-line; overflow-wrap: anywhere; }
  .info-tabs { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 18px; border-bottom: 1px solid var(--line); padding-bottom: 7px; }
  .info-tabs button { font-size: 12px; padding: 5px 12px; }
  .info-tabs button[aria-pressed=true] { color: var(--accent); border-color: var(--accent); background: var(--row); }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
  .notice { font-size: 10px; color: var(--muted); padding: 0 16px 19px; line-height: 1.8; overflow-wrap: anywhere; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
