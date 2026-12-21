<script module lang="ts">
  // Disclosure belongs to the window, not to the saved fit or undo history.
  const foldedBays = new Set<string>()
</script>

<script lang="ts">
  import { language, renderMessage, t } from "../../settings/language.svelte"
  import { onDestroy, tick, untrack } from 'svelte'
  import { workbench, fittingFailure } from '../../workbench/store.svelte'
  import type { FittingLayout, CatalogItem } from '../../catalog/types'
  import type { FitDrone, ModuleState, Rack } from '../../engine/types'
  import type { CargoEntry, EditTarget } from '../../workbench/fitting'
  import type { Message } from '../../i18n/keyed/messages'
  import DroneStack from './DroneStack.svelte'
  import { showDroneBay } from '../../workbench/stats'
  import { itemInfo, type ItemInfoRequest } from '../../item-info/state.svelte'
  import { modulePath } from '../../engine/types'

  let { onLayoutReady }: { onLayoutReady?: () => void } = $props()

  const racks: Rack[] = ['high', 'med', 'low', 'rig', 'sub']
  const labels: Record<Rack, Message> = {
    high: { key: 'slots.high', params: {} } satisfies Message,
    med: { key: 'slots.med', params: {} } satisfies Message,
    low: { key: 'slots.low', params: {} } satisfies Message,
    rig: { key: 'slots.rig', params: {} } satisfies Message,
    sub: { key: 'slots.sub', params: {} } satisfies Message,
  }
  const batchStates: ModuleState[] = ['active', 'online', 'offline', 'overload']
  const batchLabels: Record<ModuleState, Message> = {
    active: { key: 'slots.rackEnable', params: {} } satisfies Message,
    online: { key: 'slots.rackDisable', params: {} } satisfies Message,
    offline: { key: 'slots.offline', params: {} } satisfies Message,
    overload: { key: 'slots.overload', params: {} } satisfies Message,
  }
  const stateLabels: Record<ModuleState, Message> = {
    offline: { key: 'slots.offline', params: {} } satisfies Message,
    online: { key: 'slots.online', params: {} } satisfies Message,
    active: { key: 'slots.active', params: {} } satisfies Message,
    overload: { key: 'slots.overload', params: {} } satisfies Message,
  }
  let layout = $state<FittingLayout | null>(null)
  let layoutNotice = $state<Message | null>({ key: 'slots.loading', params: {} } satisfies Message)
  let items = $state<Record<number, CatalogItem>>({})
  let supportedStates = $state<Record<number, ModuleState[]>>({})
  let supportedCharges = $state<Record<number, number[]>>({})
  let menuTarget = $state<EditTarget | null>(null)
  let menuRack = $state<Rack | null>(null)
  let menu = $state<HTMLElement>()
  let menuOrigin: HTMLElement | null = null
  let menuVersion = 0
  let rowMenu = $state.raw<ItemInfoRequest | null>(null)
  let rowInfo = $state.raw<ItemInfoRequest | null>(null)
  let mounted = true
  const inventoryClients = $derived([workbench.catalogClient, workbench.engineClient])
  const report = $derived(workbench.computation.evaluation)
  const bays = $derived(showDroneBay(report?.status === 'received' ? report.result : null, workbench.fitting.drones)
    ? ['drone', 'cargo'] as const : ['cargo'] as const)

  function retireRow() {
    if (rowMenu && !rowMenu.inventory?.current()) closeMenu(false)
    if (rowInfo && (itemInfo.request !== rowInfo || !rowInfo.inventory?.current())) {
      if (itemInfo.request === rowInfo) itemInfo.close(false)
      rowInfo = null
    }
  }
  $effect(retireRow)
  onDestroy(() => { mounted = false; menuVersion++; retireRow() })

  function openRow(event: MouseEvent | KeyboardEvent, bay: 'drone' | 'cargo', position: number, entry: FitDrone | CargoEntry) {
    if (event instanceof KeyboardEvent && !(event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) return
    const origin = event.currentTarget as HTMLElement
    const client = workbench.catalogClient, clients = inventoryClients, owner = workbench.viewOwner
    const list = bay === 'drone' ? 'drones' : 'cargo'
    if (workbench.fitting[list][position] !== entry || !origin.isConnected) return
    const request: ItemInfoRequest = {
      origin, client, typeId: entry.typeId, ship: false,
      inventory: { bay, position, count: entry.count,
        ...('index' in entry ? { drone: { index: entry.index, active: entry.active } } : {}),
        current: () => mounted && owner === workbench.viewOwner && clients === inventoryClients &&
          workbench.fitting[list][position] === entry && origin.isConnected && !!origin.closest('details')?.open },
    }
    void openMenu(event, { bay }, null, request)
  }
  function rowAction(request: ItemInfoRequest, action: 'locate' | 'info' | 'remove') {
    if (request !== rowMenu) return
    const row = request.inventory
    closeMenu()
    if (!row?.current()) return
    if (action === 'locate') itemInfo.locate(request)
    else if (action === 'info') { rowInfo = request; itemInfo.request = request }
    else {
      const fallback = request.origin?.closest('details')?.querySelector<HTMLButtonElement>('.bay-config-empty')
      if (row.bay === 'drone') workbench.editInventory('drone', { index: row.position }, 0)
      else workbench.editInventory('cargo', { index: row.position }, 0)
      fallback?.focus({ preventScroll: true })
    }
  }
  let menuLeft = $state(0), menuTop = $state(0)
  const menuPosition = $derived({ left: `${menuLeft}px`, top: `${menuTop}px` })
  const hardpoint = (point: string) => {
    const value = layout?.hardpoints?.[point as 'turret' | 'launcher']
    return value == null ? '—' : language.number(value)
  }
  const hullTypeId = $derived(workbench.fitting.input.hullTypeId)
  const unplaced = $derived(workbench.fitting.input.modules.filter((module, position, modules) => !layout ||
    layout.racks[module.rack] === null || module.index < 0 || module.index >= layout.racks[module.rack]! ||
    modules.findIndex(other => other.rack === module.rack && other.index === module.index) !== position))

  $effect(() => {
    if (layoutNotice?.key !== 'slots.loading') untrack(() => onLayoutReady?.())
  })

  $effect(() => {
    const client = workbench.catalogClient, hull = hullTypeId
    let current = true
    layout = null; layoutNotice = { key: 'slots.loading', params: {} } satisfies Message
    void client.layout?.(hull).then(result => {
      if (!current) return
      if (result.status === 'available') { layout = result.value; layoutNotice = null }
      else layoutNotice = { key: 'slots.layoutUnavailable', params: {} } satisfies Message
    }).catch(error => { if (current) layoutNotice = fittingFailure(error) })
    if (!client.layout) layoutNotice = { key: 'slots.layoutUnavailable', params: {} } satisfies Message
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
    workbench.equipmentPreview.cancel()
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
  async function openMenu(event: MouseEvent | KeyboardEvent, target: EditTarget | null, rack: Rack | null = null, request: ItemInfoRequest | null = null) {
    event.preventDefault(); event.stopPropagation()
    const version = ++menuVersion
    rowMenu = request
    menuOrigin = event.currentTarget as HTMLElement
    const bounds = menuOrigin.getBoundingClientRect()
    menuLeft = rack ? (event instanceof MouseEvent && event.clientX || bounds.left) :
      Math.max(0, Math.min(event instanceof MouseEvent ? event.clientX : bounds.left, innerWidth - 210))
    menuTop = rack ? (event instanceof MouseEvent && event.clientY || bounds.bottom) :
      Math.max(0, Math.min(event instanceof MouseEvent ? event.clientY : bounds.bottom, innerHeight - 250))
    menuTarget = target; menuRack = rack
    await tick()
    if (version !== menuVersion || !mounted || (request && !request.inventory?.current())) return
    if (menu) {
      const inset = rack ? 8 : 0
      menuLeft = Math.max(inset, Math.min(menuLeft, innerWidth - menu.offsetWidth - inset))
      menuTop = Math.max(inset, Math.min(menuTop, innerHeight - menu.offsetHeight - inset))
      menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    }
  }
  function closeMenu(focus = true) {
    if (!menuTarget && !menuRack) return
    menuVersion++
    menuTarget = null; menuRack = null; rowMenu = null
    if (focus && menuOrigin?.isConnected && menuOrigin.checkVisibility()) menuOrigin.focus({ preventScroll: true })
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
  function previewDrop(event: DragEvent, target: EditTarget) {
    if (workbench.equipmentDrag === null) return
    event.preventDefault(); event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    workbench.queueEquipmentPreview(workbench.equipmentDrag, 'drag', target)
  }
  async function rackState(rack: Rack, state: ModuleState) {
    closeMenu()
    await workbench.setRackState(rack, state)
  }
</script>

<svelte:window onpointerdown={event => {
  if (event.target instanceof Element && !event.target.closest('.fitting-menu, .rack-operations')) closeMenu(false)
}} onwheel={event => {
  if (event.target instanceof Element && !event.target.closest('.fitting-menu')) closeMenu(false)
}} onresize={() => closeMenu(false)} onblur={() => closeMenu(false)} />

<div class="panel-title">{t('slots.title')} <small>{t('slots.contextHint')}</small></div>
<span class="sr-only" id="fitting-source">{layout?.source === 'display-fixture'
  ? t('slots.fixtureNotice')
  : layout ? t('fit.nativeLayout')
  : t('slots.disconnectedNotice')}</span>
<div id="slots" data-source={layout?.source ?? 'unavailable'} aria-describedby="fitting-source">
  {#if !layout}
    <div class="hint" role="status">{layoutNotice ? renderMessage(layoutNotice) : t('slots.layoutUnavailable')}</div>
  {/if}
    {#if unplaced.length}
      <div class="fitted-identities">
        <p class="hint">{layout ? t('fit.nativeLayout') : t('catalog.fittedIdentities')}</p>
        {#each unplaced as module}
          <div class="module" data-fitted-type-id={module.typeId}>
            <span class="name">{name(module.typeId)}<small>{t('slots.unplacedState', { path: modulePath(module), state: renderMessage(stateLabels[module.state]) })}</small></span>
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
        <span>{renderMessage(labels[rack])}</span>
        {#if ['high', 'med', 'low'].includes(rack)}<button class="rack-operations" aria-label={t('slots.rackActions', { rack: renderMessage(labels[rack]) })}
          onclick={event => openMenu(event, null, rack)}>{t('slots.rackMenu')}</button>{/if}
        <span class="slot-limits">
          {#if rack === 'high' && layout.hardpoints}
            {#each ['turret', 'launcher'] as point}
              <span class="hardpoint" title={layout.source === 'engine' ? t('fit.nativeLayout') : t('slots.fixtureHardpoints')}><img src={`${point}.png`} alt="" width="26" height="26" />
                {#if layout.source === 'display-fixture' && !workbench.fitting.input.modules.length}<b class="limit-free">{language.number(0)}</b>{:else}—{/if} / {hardpoint(point)}</span>
            {/each}
          {/if}
          {#if rack === 'rig'}<span title={t('slots.calibrationUnavailable')}>{t('slots.calibration')}</span>{/if}
          <span title={layout.source === 'display-fixture' ? t('slots.fixtureSlots') : t('slots.usedSlots')}><b
            class:limit-free={workbench.fitting.input.modules.filter(m => m.rack === rack).length < layout.racks[rack]!}
            class:limit-full={workbench.fitting.input.modules.filter(m => m.rack === rack).length === layout.racks[rack]}>{language.number(workbench.fitting.input.modules.filter(m => m.rack === rack).length)}</b> / {language.number(layout.racks[rack]!)}</span>
        </span>
      </div>
      {#each Array.from({ length: layout.racks[rack]! }, (_, index) => index) as index}
        {@const module = workbench.fitting.input.modules.find(m => m.rack === rack && m.index === index)}
        {@const target = { rack, index }}
        <div class="slot" class:selected={selected(target)} class:offline={module?.state === 'offline'}
          class:preview-target={workbench.equipmentPreview.current?.item && workbench.equipmentPreview.current.phase !== 'unavailable' && JSON.stringify(workbench.equipmentPreview.current.target) === JSON.stringify(target)}
          class:state-active={module?.state === 'active'} class:state-overload={module?.state === 'overload'} data-rack={rack} data-index={index}
          ondragover={event => previewDrop(event, target)}
          ondragleave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) workbench.equipmentPreview.cancel() }}
          ondrop={event => drop(event, target)} role="group" aria-label={t('slots.slotLabel', { rack: renderMessage(labels[rack]), index: index + 1 })}>
          <div class="module" role="button" tabindex="0" data-fitted-type-id={module?.typeId} aria-label={t('slots.moduleLabel', { rack: renderMessage(labels[rack]), index: index + 1, name: module ? name(module.typeId) : t('slots.empty') })}
            onclick={() => select(target)} onkeydown={event => keySelect(event, target)} oncontextmenu={event => openMenu(event, target)}>
            {#if module}<img src={`https://images.evetech.net/types/${module.typeId}/icon?size=64`} alt="" />{:else}<span class="empty-symbol">＋</span>{/if}
            <span class="name" class:empty-text={!module}>{#if module}{name(module.typeId)}<small>{renderMessage(stateLabels[module.state])}</small>{:else}{renderMessage(labels[rack])}{/if}</span>
          </div>
          {#if module && (supportedCharges[module.typeId]?.length || module.chargeTypeId)}
            {@const ammoTarget = { rack, index, ammo: true }}
            <div class="ammo" class:selected={selected(ammoTarget)} data-fitted-type-id={module.chargeTypeId} tabindex="0" role="button" aria-label={t('slots.ammoLabel', { name: name(module.typeId) })}
              onclick={() => select(ammoTarget)} onkeydown={event => keySelect(event, ammoTarget)} oncontextmenu={event => openMenu(event, ammoTarget)}
              ondragover={event => previewDrop(event, ammoTarget)} ondrop={event => drop(event, ammoTarget)}>
              {#if module.chargeTypeId}<img src={`https://images.evetech.net/types/${module.chargeTypeId}/icon?size=64`} alt="" /><span>{name(module.chargeTypeId)}</span>
              {:else}<span>↳</span><span>{t('slots.ammoHint')}</span>{/if}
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
  {#each bays as bay (bay)}
    {@const foldKey = JSON.stringify([workbench.fit.id, hullTypeId, bay])}
    {@const entries = bay === 'drone' ? workbench.fitting.drones : workbench.fitting.cargo}
    {#key foldKey}
      <details class="bay-compartment" class:bay-selected={selected({ bay })} data-bay={bay}
        open={!foldedBays.has(foldKey)} ondrop={event => drop(event, { bay })}
        ontoggle={event => {
          const details = event.currentTarget
          if (!details.isConnected) return
          if (details.open) foldedBays.delete(foldKey)
          else { foldedBays.add(foldKey); retireRow() }
        }}>
        <summary>
          <span>{bay === 'drone' ? t('slots.droneBay') : t('slots.cargoBay')}</span>
          {#if !report}
            <span class="bay-capacity">{t('inspector.calculating')}</span>
          {:else if report.error}
            <span class="bay-capacity">{renderMessage(report.error)}</span>
          {:else if bay === 'drone'}
            <span class="drone-bay-resources">
              <span class="bay-capacity">{t('slots.bandwidthUnavailable')}</span>
              <span class="bay-capacity">{t('slots.droneCapacityUnavailable')}</span>
            </span>
          {:else if workbench.input.cargo == null}
            <span class="bay-capacity">{t('slots.cargoUndeclared')}</span>
          {:else}
            <span class="bay-capacity" title={t('slots.cargoCapacityHint')}>{t('slots.cargoCapacityUnavailable')}</span>
          {/if}
        </summary>
        <section class="bay-config-section" aria-label={bay === 'drone' ? t('slots.droneInventory') : t('slots.cargoInventory')}>
          {#key inventoryClients}
            {#each entries as entry, index (entry)}
              <div class="bay-config-item" data-type-id={entry.typeId} data-position={index}
                role="toolbar" tabindex="0" aria-haspopup="menu" aria-label={name(entry.typeId)}
                oncontextmenu={event => openRow(event, bay, index, entry)} onkeydown={event => openRow(event, bay, index, entry)}>
                {#each workbench.evaluation?.issues.filter(issue => 'index' in entry && issue.path === 'drone:' + entry.index) ?? [] as issue}
                  <div class="slot-issue" data-issue-path={issue.path} role="status">{t('fit.issue', { severity: issue.severity === 'error' ? t('fit.error') : t('fit.warning'), path: issue.path!, code: issue.code, message: issue.message })}</div>
                {/each}
                <img src={`https://images.evetech.net/types/${entry.typeId}/icon?size=64`} alt="" /><span>{name(entry.typeId)}</span>
                {#if 'index' in entry}
                  <DroneStack row={entry} position={index} name={name(entry.typeId)} />
                {:else}
                  <label>{t('slots.carried')}<input type="number" min="1" max="100000" value={entry.count}
                    disabled={!!workbench.fitting.share} aria-label={t('slots.carriedLabel', { name: name(entry.typeId) })} onchange={event => {
                      const count = event.currentTarget.valueAsNumber
                      if (workbench.fitting.cargo[index] === entry && Number.isSafeInteger(count) && count > 0 && count <= 100000)
                        workbench.editInventory('cargo', { index }, count)
                      event.currentTarget.value = String(entry.count)
                    }} /></label>
                {/if}
                <button aria-label={t('slots.removeItem', { name: name(entry.typeId) })} disabled={!!workbench.fitting.share}
                  onclick={() => {
                    if (bay === 'cargo' && workbench.fitting.cargo[index] === entry) workbench.editInventory('cargo', { index }, 0)
                    else if (bay === 'drone' && workbench.fitting.drones[index] === entry) workbench.editInventory('drone', { index }, 0)
                  }}>×</button>
              </div>
            {/each}
          {/key}
          <button class="bay-config-empty bay-filter" onclick={() => select({ bay })}><span>＋</span> {bay === 'drone' ? t('slots.addDrone') : t('slots.addCargo')}</button>
        </section>
      </details>
    {/key}
  {/each}
</div>
<div class="hint">{t('slots.selectionHint')}<br />{t('slots.keyboardHint')}</div>
{#snippet rackIcon(action: ModuleState | 'remove')}
  <svg class="menu-action-icon" viewBox="0 0 24 24" aria-hidden="true">
    {#if action === 'active'}<path d="m8 5 10 7-10 7Z" />
    {:else if action === 'online'}<rect x="6" y="6" width="12" height="12" rx="1" />
    {:else if action === 'offline'}<path d="M12 3v8M6.4 5.8a8 8 0 1 0 11.2 0" />
    {:else if action === 'overload'}<path d="m13 2-8 12h6l-1 8 9-13h-6Z" />
    {:else}<path d="M10 5H5v14h5M9 12h12m-4-4 4 4-4 4" />{/if}
  </svg>
{/snippet}
{#if menuTarget || menuRack}
  <div class="fitting-menu" class:rack-menu={menuRack !== null} role="menu" tabindex="-1" aria-label={t('slots.menu')} bind:this={menu} style:left={menuPosition.left} style:top={menuPosition.top} onkeydown={menuKeys}>
    {#if rowMenu}
      {@const request = rowMenu}
      <button role="menuitem" onclick={() => rowAction(request, 'locate')}>{t('catalog.locateItem')}</button>
      <button role="menuitem" onclick={() => rowAction(request, 'info')}>{t('slots.showInfo')}</button>
      <button role="menuitem" disabled={!!workbench.fitting.share}
        onclick={() => rowAction(request, 'remove')}>{t('slots.removeItem', { name: name(request.typeId) })}</button>
    {:else if menuRack}
      {@const rack = menuRack}
      <div class="menu-title">{t('slots.rackTitle', { rack: renderMessage(labels[rack]) })}</div>
      {#each batchStates as state}<button role="menuitem" class:rack-overload={state === 'overload'} aria-label={t('slots.rackState', { state: renderMessage(batchLabels[state]) })} disabled={
        !workbench.fitting.input.modules.some(m => m.rack === rack && m.state !== state && supportedStates[m.typeId]?.includes(state))}
        onclick={() => rackState(rack, state)}>{@render rackIcon(state)}<span>{t('slots.rackState', { state: renderMessage(batchLabels[state]) })}</span></button>{/each}
      <button role="menuitem" aria-label={t('slots.removeRack')} disabled={!workbench.fitting.input.modules.some(m => m.rack === rack)} onclick={() => { workbench.removeRack(rack); closeMenu() }}>{@render rackIcon('remove')}<span>{t('slots.removeRack')}</span></button>
      <button role="menuitem" aria-label={t('slots.removeAmmo')} disabled={!workbench.fitting.input.modules.some(m => m.rack === rack && m.chargeTypeId != null)}
        onclick={() => { workbench.removeRackAmmo(rack); closeMenu() }}>{@render rackIcon('remove')}<span>{t('slots.removeAmmo')}</span></button>
    {:else if menuTarget && 'rack' in menuTarget}
      {@const target = menuTarget}
      {@const module = workbench.fitting.input.modules.find(m => m.rack === target.rack && m.index === target.index)}
      <button role="menuitem" onclick={() => { select(target, false); menuOrigin?.focus() }}>{target.ammo ? t('slots.filterAmmo') : t('slots.filterModule')}</button>
      {#if module}
        {#if !target.ammo}{#each supportedStates[module.typeId] ?? [] as state}<button role="menuitem" class="module-state-action"
          disabled={module.state === state} aria-current={module.state === state ? 'true' : undefined}
          onclick={() => { const selected = module; closeMenu(); void workbench.setModuleState(selected, state) }}>
          <span class="menu-action-label">{renderMessage(stateLabels[state])}</span>
          {#if module.state === state}<svg class="menu-selected-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>{/if}
        </button>{/each}{/if}
        <button role="menuitem" onclick={() => { workbench.removeEquipment(target); closeMenu() }}>{target.ammo ? t('slots.removeAmmo') : t('slots.removeModule')}</button>
        {#if !target.ammo || module.chargeTypeId}
          <button role="menuitem" onclick={() => {
            const typeId = target.ammo ? module.chargeTypeId! : module.typeId
            closeMenu(); itemInfo.open(typeId, workbench.catalogClient, menuOrigin)
          }}>{t('slots.showInfo')}</button>
        {/if}
      {/if}
    {/if}
  </div>
{/if}

<style>
  .slot-issue { width: 100%; font-size: 11px; padding: 6px; color: var(--muted); overflow-wrap: anywhere; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; }
  .panel-title { padding: 13px 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  .panel-title small { font-size: 10px; letter-spacing: 0; color: var(--muted); font-weight: 400; }
  #slots { padding: 5px 17px; }
  .slot-heading { display: flex; justify-content: space-between; flex-wrap: wrap; color: var(--muted); font-size: 11px; letter-spacing: 2px; padding: 15px 0 7px; }
  .slot { background: var(--row); margin-bottom: 6px; border: 1px solid var(--line); position: relative; transition: border-color .12s, background .12s; }
  .slot.selected, .ammo.selected { border-color: var(--accent); box-shadow: inset 3px 0 var(--accent); }
  .slot.preview-target { outline: 1px dashed var(--hot); outline-offset: 2px; }
  .module { display: flex; align-items: center; gap: 10px; min-height: 53px; padding: 6px 9px; cursor: pointer; }
  .module img { width: 36px; height: 36px; flex-shrink: 0; }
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
  .slot-limits b { font-weight: 500; }
  .limit-free { color: var(--limit-free); }
  .limit-full { color: var(--limit-full); }
  .hardpoint { display: inline-flex; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; }
  .hardpoint img { object-fit: contain; }
  .rack-operations { font-size: 10px; padding: 2px 6px; margin-left: 6px; margin-right: auto; align-self: center; color: var(--muted); }
  .ammo { border: 1px solid var(--line); border-width: 1px 0 0; display: flex; align-items: center; gap: 9px; padding: 5px 9px; font-size: 11px; min-height: 35px; cursor: pointer; background: var(--bg); }
  .ammo img { height: 22px; width: 22px; flex-shrink: 0; }
  .ammo > span { min-width: 0; overflow-wrap: anywhere; }
  #bay-config { padding: 0 18px 16px; }
  .bay-compartment { margin: 12px 0; border: 1px solid var(--line); background: color-mix(in srgb, var(--panel) 85%, var(--row)); }
  .bay-compartment > summary { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 9px; padding: 11px 10px; margin: 0; list-style: none; letter-spacing: 0; font-size: 11px; color: var(--text); cursor: pointer; }
  .bay-compartment > summary::before { content: '▸'; color: var(--muted); }
  .bay-compartment[open] > summary::before { content: '▾'; }
  .bay-compartment > summary > span:first-of-type { flex: 1; }
  .bay-compartment > summary::-webkit-details-marker { display: none; }
  .bay-compartment > .bay-config-section { padding: 0 10px 10px; margin: 0; }
  .bay-compartment[open] > summary { border-bottom: 1px solid var(--line); margin-bottom: 8px; }
  .drone-bay-resources .bay-capacity { white-space: nowrap; }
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
  .fitting-menu { position: fixed; z-index: 10; min-width: 200px; max-width: min(360px, 100vw); padding: 6px; background: var(--panel); border: 1px solid var(--line); box-shadow: 0 10px 30px var(--shadow); }
  .fitting-menu button { display: block; width: 100%; text-align: left; border: 0; white-space: normal; overflow-wrap: anywhere; }
  .fitting-menu .module-state-action { display: flex; align-items: center; gap: 10px; }
  .menu-action-label { flex: 1; }
  .menu-selected-icon { width: 13px; height: 13px; flex-shrink: 0; color: var(--accent); fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .fitting-menu.rack-menu { z-index: 100; width: 250px; min-width: 0; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; padding: 5px; border-color: var(--floating-border); box-shadow: 0 14px 50px var(--shadow); animation: appear .1s ease-out; }
  .menu-title { padding: 7px 9px 10px; color: var(--muted); font-size: 11px; border-bottom: 1px solid var(--line); margin-bottom: 4px; overflow-wrap: anywhere; }
  .rack-menu button { display: flex; align-items: center; gap: 10px; padding: 9px; font-size: 12px; }
  .rack-menu button:focus { background: var(--row); outline: 1px solid var(--accent); }
  .rack-menu button.rack-overload { color: var(--rack-menu-overload); }
  .menu-action-icon { width: 16px; height: 16px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  @keyframes appear { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .fitting-menu.rack-menu { animation: none; } }
</style>
