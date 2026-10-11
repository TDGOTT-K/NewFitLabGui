<script lang="ts">
  import { language, t } from "../../settings/language.svelte"
  import { tick } from 'svelte'
  import { workbench } from '../../workbench/store.svelte'
  import type { FittingLayout, CatalogItem } from '../../catalog/types'
  import type { ModuleState, Rack } from '../../engine/types'
  import type { EditTarget } from '../../workbench/fitting'
  import { itemInfo } from '../../item-info/state.svelte'
  import { modulePath } from '../../engine/types'

  const racks: Rack[] = ['high', 'med', 'low', 'rig', 'sub']
  const labels: Record<Rack, string> = { high: '高槽', med: '中槽', low: '低槽', rig: '改装件', sub: '子系统' }
  const states: ModuleState[] = ['offline', 'online', 'active', 'overload']
  const stateLabels: Record<ModuleState, string> = { offline: '离线', online: '在线', active: '激活', overload: '超载' }
  let layout = $state<FittingLayout | null>(null)
  let layoutNotice = $state('读取槽位目录…')
  let items = $state<Record<number, CatalogItem>>({})
  let supportedStates = $state<Record<number, ModuleState[]>>({})
  let supportedCharges = $state<Record<number, number[]>>({})
  let menuTarget = $state<EditTarget | null>(null)
  let menuRack = $state<Rack | null>(null)
  let menu = $state<HTMLElement>()
  let menuOrigin: HTMLElement | null = null
  let menuLeft = $state(0), menuTop = $state(0)
  const hullTypeId = $derived(workbench.fitting.input.hullTypeId)
  const unplaced = $derived(workbench.fitting.input.modules.filter((module, position, modules) => !layout ||
    layout.racks[module.rack] === null || module.index < 0 || module.index >= layout.racks[module.rack]! ||
    modules.findIndex(other => other.rack === module.rack && other.index === module.index) !== position))

  $effect(() => {
    const client = workbench.catalogClient, hull = hullTypeId
    let current = true
    layout = null; layoutNotice = '读取槽位目录…'
    void client.layout?.(hull).then(result => {
      if (!current) return
      if (result.status === 'available') { layout = result.value; layoutNotice = '' }
      else layoutNotice = result.reason
    }).catch(() => { if (current) layoutNotice = '槽位目录查询失败；布局不可用' })
    if (!client.layout) layoutNotice = '尚未接入槽位目录；布局不可用'
    return () => { current = false }
  })
  $effect(() => {
    const client = workbench.catalogClient, fit = $state.snapshot(workbench.fitting)
    const controller = new AbortController()
    let current = true
    const ids = [...new Set([...fit.input.modules.flatMap(m => [m.typeId, ...(m.chargeTypeId ? [m.chargeTypeId] : [])]),
      ...fit.drones.map(e => e.typeId), ...fit.cargo.map(e => e.typeId)])]
    const moduleIds = [...new Set(fit.input.modules.map(m => m.typeId))]
    items = {}; supportedStates = {}; supportedCharges = {}
    void Promise.all(ids.map(async id => {
      const item = await client.type(id)
      if (current && item.status === 'available') items = { ...items, [id]: item.value }
    })).catch(() => {})
    void Promise.all(moduleIds.map(async id => {
      const [s, c] = await Promise.all([client.states?.(id).catch(() => undefined), client.charges(id, controller.signal).catch(() => undefined)])
      if (!current) return
      if (s?.status === 'available') supportedStates = { ...supportedStates, [id]: s.value }
      if (c?.status === 'available') supportedCharges = { ...supportedCharges, [id]: c.value }
    })).catch(() => {})
    return () => { current = false; controller.abort() }
  })

  const name = (id: number) => items[id] ? language.item(items[id]!) : t('catalog.itemUnavailable', { typeId: id })
  function selected(target: EditTarget) { return JSON.stringify(workbench.selectedTarget) === JSON.stringify(target) }
  function select(target: EditTarget, toggle = true) {
    closeMenu(false)
    const next = toggle && selected(target) ? null : target
    workbench.selectedTarget = next
    if (next && 'rack' in next && next.ammo) {
      const module = workbench.fitting.input.modules.find(m => m.rack === next.rack && m.index === next.index)
      workbench.catalogFilter = module ? { moduleTypeId: module.typeId, rack: next.rack, index: next.index } : null
    } else workbench.catalogFilter = next
  }
  function keySelect(event: KeyboardEvent, target: EditTarget) {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(target) }
    if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') void openMenu(event, target)
    if (event.key === 'Delete') { event.preventDefault(); workbench.removeEquipment(target) }
  }
  async function openMenu(event: MouseEvent | KeyboardEvent, target: EditTarget | null, rack: Rack | null = null) {
    event.preventDefault(); event.stopPropagation()
    menuOrigin = event.currentTarget as HTMLElement
    const bounds = menuOrigin.getBoundingClientRect()
    menuLeft = Math.max(0, Math.min(event instanceof MouseEvent ? event.clientX : bounds.left, innerWidth - 210))
    menuTop = Math.max(0, Math.min(event instanceof MouseEvent ? event.clientY : bounds.bottom, innerHeight - 250))
    menuTarget = target; menuRack = rack
    await tick(); menu?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }
  function closeMenu(focus = true) {
    if (!menuTarget && !menuRack) return
    menuTarget = null; menuRack = null
    if (focus) menuOrigin?.focus()
  }
  function menuKeys(event: KeyboardEvent) {
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(); return }
    if (event.key === 'Tab') { closeMenu(false); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = [...menu!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
  function drop(event: DragEvent, target: EditTarget) { workbench.dropEquipment(event, target) }
  async function rackState(rack: Rack, state: ModuleState) {
    closeMenu()
    await workbench.setRackState(rack, state)
  }
</script>

<svelte:window onpointerdown={event => {
  if (event.target instanceof Element && !event.target.closest('.fitting-menu, .rack-operations')) closeMenu(false)
}} onblur={() => closeMenu(false)} />

<div class="panel-title">{language.text("舰船配置")} <small>{language.text("右键查看对象操作")}</small></div>
<span class="sr-only" id="fitting-source">{layout?.source === 'display-fixture'
  ? language.text("固定视觉样例，非实时引擎；槽位兼容性与安装暂不可用。装备与库存仅保留于本窗口 GUI。")
  : layout ? t('fit.nativeLayout')
  : language.text("槽位目录未连接；布局与计算不可用。")}</span>
<div id="slots" data-source={layout?.source ?? 'unavailable'} aria-describedby="fitting-source">
  {#if !layout}
    <div class="hint" role="status">{language.text(layoutNotice)}</div>
  {/if}
    {#if unplaced.length}
      <div class="fitted-identities">
        <p class="hint">{layout ? t('fit.nativeLayout') : t('catalog.fittedIdentities')}</p>
        {#each unplaced as module}
          <div class="module" data-fitted-type-id={module.typeId}>
            <span class="name">{name(module.typeId)}<small>{modulePath(module)} · {language.text(stateLabels[module.state])}</small></span>
          </div>
          {#if module.chargeTypeId}<div class="ammo" data-fitted-type-id={module.chargeTypeId}><span>{name(module.chargeTypeId)}</span></div>{/if}
          {#each workbench.evaluation?.issues.filter(issue => issue.path === modulePath(module) || issue.path === modulePath(module) + '/charge') ?? [] as issue}
            <div class="slot-issue" data-issue-path={issue.path} role="status">{t('fit.issue', { severity: issue.severity === 'error' ? t('fit.error') : t('fit.warning'), path: issue.path!, code: issue.code, message: issue.message })}</div>
          {/each}
        {/each}
      </div>
    {/if}
  {#each racks as rack}
    {#if layout && layout.racks[rack] !== null && layout.racks[rack]! > 0}
      <div class="slot-heading">
        <span>{language.text(labels[rack])}</span>
        {#if ['high', 'med', 'low'].includes(rack)}<button class="rack-operations" aria-label={`${language.text(labels[rack])}${language.text('批量操作')}`}
          onclick={event => openMenu(event, null, rack)}>{language.text("整组 ▾")}</button>{/if}
        <span class="slot-limits">
          {#if rack === 'high' && layout.hardpoints}
            {#each ['turret', 'launcher'] as point}
              <span class="hardpoint" title={layout.source === 'engine' ? t('fit.nativeLayout') : language.text("固定样例挂点显示；未连接引擎读数")}><img src={`${point}.png`} alt="" width="26" height="26" />
                {#if layout.source === 'display-fixture' && !workbench.fitting.input.modules.length}<b class="limit-free">0</b>{:else}—{/if} / {layout.hardpoints[point as 'turret' | 'launcher'] ?? '—'}</span>
            {/each}
          {/if}
          {#if rack === 'rig'}<span title={language.text("校准值未连接引擎读数")}>{language.text("校准 — / —")}</span>{/if}
          <span title={layout.source === 'display-fixture' ? language.text("固定视觉样例槽位，不用于兼容性判断") : language.text("GUI 已用槽位 / 目录槽位")}><b
            class:limit-free={workbench.fitting.input.modules.filter(m => m.rack === rack).length < layout.racks[rack]!}
            class:limit-full={workbench.fitting.input.modules.filter(m => m.rack === rack).length === layout.racks[rack]}>{workbench.fitting.input.modules.filter(m => m.rack === rack).length}</b> / {layout.racks[rack]}</span>
        </span>
      </div>
      {#each Array.from({ length: layout.racks[rack]! }, (_, index) => index) as index}
        {@const module = workbench.fitting.input.modules.find(m => m.rack === rack && m.index === index)}
        {@const target = { rack, index }}
        <div class="slot" class:selected={selected(target)} class:offline={module?.state === 'offline'}
          class:state-active={module?.state === 'active'} class:state-overload={module?.state === 'overload'} data-rack={rack} data-index={index}
          ondrop={event => drop(event, target)} role="group" aria-label={`${language.text(labels[rack])} ${index + 1}`}>
          <div class="module" role="button" tabindex="0" data-fitted-type-id={module?.typeId} aria-label={`${language.text(labels[rack])} ${index + 1} ${module ? name(module.typeId) : language.text('空槽')}`}
            onclick={() => select(target)} onkeydown={event => keySelect(event, target)} oncontextmenu={event => openMenu(event, target)}>
            {#if module}<img src={`https://images.evetech.net/types/${module.typeId}/icon?size=64`} alt="" />{:else}<span class="empty-symbol">＋</span>{/if}
            <span class="name" class:empty-text={!module}>{#if module}{name(module.typeId)}<small>{language.text(stateLabels[module.state])}</small>{:else}{language.text(labels[rack])}{/if}</span>
          </div>
          {#if module && (supportedCharges[module.typeId]?.length || module.chargeTypeId)}
            {@const ammoTarget = { rack, index, ammo: true }}
            <div class="ammo" class:selected={selected(ammoTarget)} data-fitted-type-id={module.chargeTypeId} tabindex="0" role="button" aria-label={`${name(module.typeId)}${language.text('弹药槽')}`}
              onclick={() => select(ammoTarget)} onkeydown={event => keySelect(event, ammoTarget)} oncontextmenu={event => openMenu(event, ammoTarget)}
              ondrop={event => drop(event, ammoTarget)}>
              {#if module.chargeTypeId}<img src={`https://images.evetech.net/types/${module.chargeTypeId}/icon?size=64`} alt="" /><span>{name(module.chargeTypeId)}</span>
              {:else}<span>↳</span><span>{language.text("弹药槽 · 点击筛选 / 拖入装填")}</span>{/if}
            </div>
          {/if}
          {#each workbench.evaluation?.issues.filter(issue => issue.path === modulePath(target) || issue.path === modulePath(target) + '/charge') ?? [] as issue}
            <div class="slot-issue" data-issue-path={issue.path} role="status">{t('fit.issue', { severity: issue.severity === 'error' ? t('fit.error') : t('fit.warning'), path: issue.path!, code: issue.code, message: issue.message })}</div>
          {/each}
        </div>
      {/each}
    {/if}
  {/each}
</div>
<div id="bay-config">
  {#each ['drone', 'cargo'] as kind}
    {@const bay = kind as 'drone' | 'cargo'}
    {@const entries = bay === 'drone' ? workbench.fitting.drones : workbench.fitting.cargo}
    <section class="bay-config-section" role="group" aria-label={bay === 'drone' ? language.text("无人机库存") : language.text("货舱库存")} class:bay-selected={selected({ bay })} data-bay={bay} ondrop={event => drop(event, { bay })}>
      <div class="slot-heading"><button class="bay-filter" onclick={() => select({ bay })}>{bay === 'drone' ? language.text("无人机库") : language.text("货舱")}</button>
        {#if bay === 'drone'}<span class="drone-bay-resources"><span class="bay-capacity">{language.text("带宽")} <b>—</b> / — Mbit/s</span><span class="bay-capacity">{language.text("机库")} <b>—</b> / — m³</span></span>
        {:else}<span class="bay-capacity" title={language.text("货舱占用与容量未连接引擎")}><b>—</b> / — m³</span>{/if}</div>
      {#each entries as entry, index (index)}
        <div class="bay-config-item" data-type-id={entry.typeId}>
          {#each workbench.evaluation?.issues.filter(issue => bay === 'drone' && 'index' in entry && issue.path === 'drone:' + entry.index) ?? [] as issue}
            <div class="slot-issue" data-issue-path={issue.path} role="status">{t('fit.issue', { severity: issue.severity === 'error' ? t('fit.error') : t('fit.warning'), path: issue.path!, code: issue.code, message: issue.message })}</div>
          {/each}
          <img src={`https://images.evetech.net/types/${entry.typeId}/icon?size=64`} alt="" /><span>{name(entry.typeId)}</span>
          <label>{bay === 'drone' ? language.text("数量") : language.text("携带")}<input type="number" min="1" max="100000" value={entry.count}
            aria-label={`${name(entry.typeId)}${language.text('携带数量')}`} onchange={event => {
              workbench.editInventory(bay, entry.typeId, Number(event.currentTarget.value)); event.currentTarget.value = String(entry.count)
            }} /></label>
          {#if 'active' in entry}<label>{language.text("出动")}<input type="number" min="0" max={entry.count} value={entry.active} aria-label={`${name(entry.typeId)}${language.text('出动数量')}`}
            title={language.text("GUI 请求数量，不代表引擎确认的出动能力")} onchange={event => {
              workbench.editInventory(bay, entry.typeId, entry.count, Number(event.currentTarget.value)); event.currentTarget.value = String(entry.active)
            }} /></label>{/if}
          <button aria-label={language.text('移除') + name(entry.typeId)} onclick={() => workbench.editInventory(bay, entry.typeId, 0)}>×</button>
        </div>
      {/each}
      <button class="bay-config-empty" onclick={() => select({ bay })}><span>＋</span> {language.text("拖入")}{bay === 'drone' ? language.text("无人机") : language.text("物品")} {language.text("· 点击筛选浏览器")}</button>
    </section>
  {/each}
</div>
<div class="hint">{language.text("点击槽位筛选装备 · 点击弹药槽筛选兼容弹药")}<br />{language.text("按 Esc 关闭菜单 · Ctrl / ⌘ + Z 撤销最近一次操作")}</div>
{#if menuTarget || menuRack}
  <div class="fitting-menu" role="menu" tabindex="-1" aria-label={language.text("槽位操作")} bind:this={menu} style:left={`${menuLeft}px`} style:top={`${menuTop}px`} onkeydown={menuKeys}>
    {#if menuRack}
      {@const rack = menuRack}
      {#each states.filter(state => workbench.fitting.input.modules.filter(m => m.rack === rack).some(m => supportedStates[m.typeId]?.includes(state))) as state}<button role="menuitem" disabled={
        !workbench.fitting.input.modules.filter(m => m.rack === rack).every(m => supportedStates[m.typeId]?.includes(state))}
        onclick={() => rackState(rack, state)}>{language.text("整组")}{language.text(stateLabels[state])}</button>{/each}
      <button role="menuitem" disabled={!workbench.fitting.input.modules.some(m => m.rack === rack)} onclick={() => { workbench.removeRack(rack); closeMenu() }}>{language.text("卸载整组装备及弹药")}</button>
    {:else if menuTarget && 'rack' in menuTarget}
      {@const target = menuTarget}
      {@const module = workbench.fitting.input.modules.find(m => m.rack === target.rack && m.index === target.index)}
      <button role="menuitem" onclick={() => { select(target, false); menuOrigin?.focus() }}>{target.ammo ? language.text("筛选兼容弹药") : language.text("筛选槽位装备")}</button>
      {#if module}
        {#if !target.ammo}{#each supportedStates[module.typeId] ?? [] as state}<button role="menuitem"
          onclick={() => { void workbench.setModuleState(module, state); closeMenu() }}>{language.text(stateLabels[state])}</button>{/each}{/if}
        <button role="menuitem" onclick={() => { workbench.removeEquipment(target); closeMenu() }}>{target.ammo ? language.text("卸载弹药") : language.text("卸载装备及弹药")}</button>
        {#if !target.ammo || module.chargeTypeId}
          <button role="menuitem" onclick={() => {
            const typeId = target.ammo ? module.chargeTypeId! : module.typeId
            closeMenu(); itemInfo.open(typeId, workbench.catalogClient, menuOrigin)
          }}>{language.text("查看信息")}</button>
        {/if}
      {/if}
    {/if}
  </div>
{/if}

<style>
  .slot-issue { width: 100%; font-size: 11px; padding: 6px; color: var(--muted); overflow-wrap: anywhere; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; }
  .panel-title { padding: 13px 16px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  .panel-title small { font-size: 10px; letter-spacing: 0; color: var(--muted); font-weight: 400; }
  #slots { padding: 5px 17px; }
  .slot-heading { display: flex; justify-content: space-between; color: var(--muted); font-size: 11px; letter-spacing: 2px; padding: 15px 0 7px; }
  .slot { background: var(--row); margin-bottom: 6px; border: 1px solid var(--line); position: relative; transition: border-color .12s, background .12s; }
  .slot.selected, .ammo.selected { border-color: var(--accent); box-shadow: inset 3px 0 var(--accent); }
  .module { display: flex; align-items: center; gap: 10px; min-height: 53px; padding: 6px 9px; cursor: pointer; }
  .module img { width: 36px; height: 36px; }
  .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .name small { display: block; font-size: 10px; color: var(--muted); }
  .empty-symbol { height: 35px; width: 35px; display: grid; place-items: center; border: 1px dashed var(--line); color: var(--muted); font-size: 20px; }
  .empty-text { color: var(--muted); }
  .offline .module { opacity: .45; }
  .state-active .name small { color: var(--state-active); }
  .state-overload { border-color: var(--state-overload-border); }
  .state-overload .name small { color: var(--state-overload-text); }
  .slot-limits { display: flex; align-items: center; gap: 16px; letter-spacing: 0; }
  .slot-limits > span:last-child { border-left: 1px solid var(--line); padding-left: 14px; }
  .slot-limits b, .bay-capacity b { font-weight: 500; }
  .limit-free { color: var(--limit-free); }
  .limit-full { color: var(--limit-full); }
  .hardpoint { display: inline-flex; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; }
  .hardpoint img { object-fit: contain; }
  .rack-operations { font-size: 10px; padding: 2px 6px; margin-left: 6px; margin-right: auto; align-self: center; color: var(--muted); }
  .ammo { border: 1px solid var(--line); border-width: 1px 0 0; display: flex; align-items: center; gap: 9px; padding: 5px 9px; font-size: 11px; min-height: 35px; cursor: pointer; background: var(--bg); }
  .ammo img { height: 22px; width: 22px; }
  #bay-config { padding: 0 18px 16px; }
  .bay-config-section { margin-top: 16px; }
  .bay-config-section .slot-heading { padding-left: 0; padding-right: 0; flex-wrap: wrap; gap: 8px; }
  .bay-filter { border: 0; padding: 0; font-size: 13px; }
  .bay-config-empty { display: flex; align-items: center; gap: 10px; width: 100%; padding: 14px; color: var(--muted); border-style: dashed; text-align: left; font-size: 12px; }
  .bay-config-empty > span { font-size: 20px; color: var(--accent); }
  .bay-selected { border-left: 2px solid var(--accent); padding-left: 8px; }
  .bay-config-item { display: flex; width: 100%; align-items: center; flex-wrap: wrap; gap: 10px; text-align: left; padding: 10px; margin-bottom: 5px; background: var(--row); border: 1px solid var(--line); }
  .bay-config-item img { width: 32px; height: 32px; }
  .bay-config-item > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .bay-config-item label { font-size: 10px; color: var(--muted); }
  .bay-config-item input { display: block; width: 58px; padding: 4px; border: 1px solid var(--line); background: var(--bg); color: var(--text); margin-top: 3px; }
  .bay-capacity { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .drone-bay-resources { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 5px 14px; }
  .hint { color: var(--muted); font-size: 11px; padding: 16px 18px; line-height: 1.9; }
  .fitting-menu { position: fixed; z-index: 10; min-width: 200px; padding: 6px; background: var(--panel); border: 1px solid var(--line); box-shadow: 0 10px 30px var(--shadow); }
  .fitting-menu button { display: block; width: 100%; text-align: left; border: 0; }
</style>
