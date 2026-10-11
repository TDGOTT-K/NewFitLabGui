<script lang="ts">
  import { language, t } from "../../settings/language.svelte"
  import { onDestroy, tick } from 'svelte'
  import { CATALOG_UNAVAILABLE } from '../../catalog/adapter'
  import { HostClientError, hostFailureMessage } from '../../engine/host-contract'
  import { buildCatalogTree } from '../../catalog/tree'
  import displayIcons from '../../catalog/display-icons.json'
  import type { CatalogBranch, CatalogClient, CatalogItem, CatalogQuery, CatalogResults, EquipmentEditRequest } from '../../catalog/types'
  import type { HostNames } from '../../catalog/metadata'
  import { workbench } from '../../workbench/store.svelte'
  import { itemInfo } from '../../item-info/state.svelte'

  let { client = workbench.catalogClient }: { client?: CatalogClient } = $props()
  let query = $state('')
  let results = $state<CatalogResults>({ items: [], source: 'unavailable' })
  let loading = $state(true)
  let loadingMore = $state(false)
  let pageError = $state<string | null>(null)
  let expanded = $state(new Set<string>())
  let searchCollapsed = $state(new Set<string>())
  let selected = $state<number | null>(null)
  let menuItem = $state<CatalogItem | null>(null)
  let menuPath = $state<string[] | null>(null)
  let menu = $state<HTMLElement>()
  let menuOrigin: HTMLElement | null = null
  let treeElement: HTMLDivElement
  let searchInput: HTMLInputElement
  let notice: HTMLDialogElement
  let noticeText = $state('')
  let sequence = 0
  let pathNames = $state<Record<string, HostNames>>({})
  let activeSearch: { adapter: CatalogClient; request: CatalogQuery; controller: AbortController; current: number } | undefined
  let mounted = true
  onDestroy(() => { mounted = false; workbench.equipmentDrag = null })
  const tree = $derived(buildCatalogTree(results.items))
  const q = $derived(query.trim().toLocaleLowerCase())
  const filter = $derived(workbench.catalogFilter)
  const filterLabel = $derived(!filter ? '' : 'path' in filter ? filter.path.map((key, index) => {
    const names = pathNames[JSON.stringify(filter.path.slice(0, index + 1))]
    return names ? language.official(names) ?? t('catalog.metadataUnavailable') : language.text(key)
  }).join(' / ') :
    'bay' in filter ? (filter.bay === 'drone' ? '无人机仓' : '货舱') :
    'moduleTypeId' in filter ? `兼容弹药 · ${filter.moduleTypeId}` : `${({ high: '高槽', med: '中槽', low: '低槽', rig: '改装件', sub: '子系统' })[filter.rack]} · 槽位 ${filter.index + 1}`)
  const icons: Record<string, string> = displayIcons
  $effect(() => {
    const names: Record<string, HostNames> = {}
    for (const item of results.items) item.pathNames?.forEach((map, index) => {
      names[JSON.stringify(item.path.slice(0, index + 1))] = map
    })
    if (Object.keys(names).length) pathNames = { ...pathNames, ...names }
  })

  // One catalog owns both browser intent and fitting compatibility/layout metadata.
  $effect(() => { workbench.catalogClient = client })

  $effect(() => {
    const controller = new AbortController()
    const request = { query, filter, signal: controller.signal }
    const adapter = client
    const current = ++sequence
    activeSearch = { adapter, request, controller, current }
    loading = true
    loadingMore = false; pageError = null
    results = { items: [], source: adapter.source ?? 'unavailable' }
    selected = null; menuItem = null; menuPath = null
    // Abort superseded work immediately; only sending the replacement is debounced (200 ms).
    const timer = setTimeout(() => {
      void adapter.search(request).then(response => {
        if (controller.signal.aborted || current !== sequence) return
        results = response; loading = false
      }).catch(error => {
        if (controller.signal.aborted || current !== sequence) return
        results = { items: [], source: 'unavailable', unavailable: hostFailureMessage(error) ?? '目录查询失败，当前物品不可用。请修改搜索后重试。' }
        loading = false
      })
    }, 200)
    return () => { clearTimeout(timer); controller.abort(); sequence++ }
  })
  $effect(() => { q; searchCollapsed = new Set() })

  async function loadMore() {
    const search = activeSearch, offset = results.nextOffset
    if (!search || search.controller.signal.aborted || loading || loadingMore || offset === undefined) return
    loadingMore = true; pageError = null
    try {
      const response = await search.adapter.search({ ...search.request, offset })
      if (search.controller.signal.aborted || search.current !== sequence) return
      if (response.unavailable) { pageError = response.unavailable; return }
      if (results.total !== undefined && response.total !== results.total) {
        throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned inconsistent catalog paging.')
      }
      const items = [...results.items, ...response.items]
      if (new Set(items.map(item => item.typeId)).size !== items.length) {
        throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned duplicate catalog entries.')
      }
      results = { ...response, items }
    } catch (error) {
      if (search.controller.signal.aborted || search.current !== sequence) return
      pageError = hostFailureMessage(error) ?? ''
    } finally {
      if (!search.controller.signal.aborted && search.current === sequence) loadingMore = false
    }
  }

  function isOpen(branch: CatalogBranch) { return q ? !searchCollapsed.has(branch.key) : expanded.has(branch.key) }
  function setOpen(branch: CatalogBranch, open: boolean) {
    if (q) {
      const next = new Set(searchCollapsed)
      if (open) next.delete(branch.key); else next.add(branch.key)
      searchCollapsed = next
    } else {
      const next = new Set(expanded)
      if (open) next.add(branch.key); else next.delete(branch.key)
      expanded = next
    }
  }
  function requestEdit(item: CatalogItem, gesture: EquipmentEditRequest['gesture']) {
    selected = item.typeId
    void workbench.requestEquipmentEdit({ typeId: item.typeId, gesture, target: filter }, client)
    closeMenu()
  }
  function drag(event: DragEvent, item: CatalogItem) {
    if (!event.dataTransfer) return
    selected = item.typeId
    workbench.equipmentDrag = item.typeId
    event.dataTransfer.setData('application/x-newfitlab-catalog-type', String(item.typeId))
    event.dataTransfer.setData('text/plain', String(item.typeId))
    event.dataTransfer.effectAllowed = 'copy'
    closeMenu(false)
  }
  async function openMenu(event: MouseEvent | KeyboardEvent, item: CatalogItem | null, path: string[] | null = null) {
    event.preventDefault(); event.stopPropagation()
    menuOrigin = event.currentTarget as HTMLElement
    if (item) selected = item.typeId
    menuItem = item; menuPath = path
    await tick()
    menu?.querySelector<HTMLButtonElement>('button')?.focus()
  }
  function closeMenu(focus = true) {
    if (!menuItem && !menuPath) return
    menuItem = null; menuPath = null
    if (focus) menuOrigin?.focus()
  }
  async function explain(text: string) {
    noticeText = text
    closeMenu(false)
    notice.showModal()
  }
  async function filterPath(path: string[]) {
    closeMenu(false)
    workbench.selectedTarget = null
    workbench.catalogFilter = { path: [...path] }
    await tick(); searchInput.focus()
  }
  async function capability(kind: 'charges' | 'rack' | 'requirements', item: CatalogItem) {
    const current = sequence
    try {
      const result = kind === 'charges' ? await client.charges(item.typeId, activeSearch?.controller.signal) : await client[kind](item.typeId)
      if (!mounted || current !== sequence) return
      if (result.status === 'unavailable') { await explain(result.reason); return }
      // Installing and interpreting requirements belong to future fit/state clients.
      if (kind === 'charges') {
        closeMenu(false); workbench.catalogFilter = { moduleTypeId: item.typeId }
        await tick(); searchInput.focus()
      } else await explain('目录已返回此能力；槽位编辑与技能展示尚未接入。')
    } catch (error) { if (mounted && current === sequence) await explain(hostFailureMessage(error) ?? '目录能力查询失败，当前数据不可用。') }
  }
  function outside(event: PointerEvent) {
    if (event.target instanceof Element && !event.target.closest('.catalog-menu')) closeMenu(false)
  }
  async function navigate(event: KeyboardEvent) {
    if (event.isComposing || !(event.target instanceof HTMLElement)) return
    const target = event.target
    if (target.closest('.catalog-menu')) {
      const buttons = [...menu!.querySelectorAll<HTMLButtonElement>('button')]
      const index = buttons.indexOf(target as HTMLButtonElement)
      if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') event.preventDefault(); closeMenu() }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
          (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
        buttons[next]?.focus()
      }
      return
    }
    if (event.key === 'Escape') {
      if (menuItem || menuPath) { event.preventDefault(); closeMenu(); return }
      if (itemInfo.request) return // The non-modal info window owns Escape until it closes.
      workbench.equipmentDrag = null
      if (target === searchInput) { query = ''; return }
      selected = null; searchInput.focus(); return
    }
    if (target === searchInput && ['ArrowDown', 'Enter'].includes(event.key)) {
      event.preventDefault(); treeElement.querySelector<HTMLElement>('summary, .item')?.focus(); return
    }
    if (!target.closest('#tree')) return
    const controls = [...treeElement.querySelectorAll<HTMLElement>('summary, .item')].filter(el => el.checkVisibility())
    const index = controls.indexOf(target)
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 :
        Math.max(0, Math.min(controls.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
      controls[next]?.focus(); return
    }
    if (target.tagName === 'SUMMARY' && ['ArrowRight', 'ArrowLeft'].includes(event.key)) {
      event.preventDefault()
      const details = target.parentElement as HTMLDetailsElement
      const branch = findBranch(tree, details.dataset.path!)
      if (!branch) return
      if (event.key === 'ArrowRight') {
        if (!isOpen(branch)) { setOpen(branch, true); await tick() }
        else details.querySelector<HTMLElement>(':scope > details > summary, :scope > .item')?.focus()
      } else if (isOpen(branch)) setOpen(branch, false)
      else details.parentElement?.closest('details')?.querySelector('summary')?.focus()
    } else if (event.key === 'ArrowLeft') target.parentElement?.closest('details')?.querySelector('summary')?.focus()
  }
  function findBranch(node: CatalogBranch, key: string): CatalogBranch | undefined {
    if (node.key === key) return node
    for (const child of node.children) { const found = findBranch(child, key); if (found) return found }
  }
</script>

<svelte:window onpointerdown={outside} onblur={() => { closeMenu(false); workbench.equipmentDrag = null }}
  onkeydown={event => { if (event.target instanceof Element && event.target.closest('.catalog-browser')) void navigate(event) }} />

{#snippet branch(node: CatalogBranch)}
  {#each node.children as child (child.key)}
    <details data-path={child.key} open={isOpen(child)}>
      <summary onclick={event => { event.preventDefault(); setOpen(child, !isOpen(child)) }}
        oncontextmenu={event => openMenu(event, null, child.path)}
        onkeydown={event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') void openMenu(event, null, child.path) }}>
        {#if icons[child.key]}<img class="tree-icon" src={icons[child.key]} alt="" />{/if}{child.names ? language.official(child.names) ?? t('catalog.metadataUnavailable') : language.text(child.name)}
      </summary>
      {#if isOpen(child)}{@render branch(child)}{/if}
    </details>
  {/each}
  {#each node.items as item (item.typeId)}
    <div class="item" class:selected={selected === item.typeId} draggable="true" tabindex="0" role="button"
      data-id={item.typeId} aria-label={language.item(item)} aria-pressed={selected === item.typeId}
      onclick={() => selected = item.typeId} onfocus={() => selected = item.typeId}
      ondblclick={() => requestEdit(item, 'double-click')}
      onkeydown={event => {
        if (event.key === 'Enter') { event.preventDefault(); requestEdit(item, 'keyboard') }
        else if (event.key === ' ') { event.preventDefault(); selected = item.typeId }
        else if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') void openMenu(event, item)
      }} oncontextmenu={event => openMenu(event, item)}
      ondragstart={event => drag(event, item)} ondragend={() => workbench.equipmentDrag = null}>
      <img src={`https://images.evetech.net/types/${item.typeId}/icon?size=64`} alt="" loading="lazy" draggable="false" />
      <span>{language.item(item)}</span><em>{item.englishName.endsWith(' II') ? 'II' : ''}</em>
    </div>
  {/each}
{/snippet}

<div class="catalog-browser" role="group" aria-label={language.text("装备目录")} aria-describedby="catalog-source">
  <span id="catalog-source" class="sr-only">{results.source === 'display-fixture' ? language.text("固定演示目录，非实时引擎；兼容性与安装暂不可用") : results.source === 'engine' ? language.text("NewFitlab 引擎目录") : CATALOG_UNAVAILABLE}</span>
  <div class="panel-title equipment-browser-heading">
    <span class="equipment-browser-name">{language.text("装备浏览器")}</span>
    <button class="equipment-browser-switch" aria-label={language.text("进入深渊")} data-availability="unavailable" title={language.text("深渊目录暂不可用 · 查看说明")} onclick={() => explain('深渊目录暂不可用。' + CATALOG_UNAVAILABLE)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="m12 2 7 5 2 7-7 8-9-5-2-7Z" opacity=".5" /><path d="m12 4-4 6 5 2-3 8 7-9-5-2 2-5Z" fill="currentColor" stroke="none" /></svg><span>{language.text("进入深渊")}</span>
    </button>
    <small id="count" title={results.source === 'display-fixture' ? language.text("固定演示目录计数；不含未接入的铁骑舰载机和子系统") : results.source === 'engine' ? language.text("引擎目录") : language.text("目录服务未连接")}>{loading ? language.text("读取目录…") : results.unavailable ? language.text("不可用") : results.total === undefined && results.nextOffset !== undefined ? t('catalog.loadedItemCount', { count: results.items.length }) : language.t('library.itemCount', { count: results.total ?? results.items.length })}</small>
  </div>
  <div class="search"><input id="search" bind:this={searchInput} bind:value={query} placeholder={language.text("使用名称、分类、ID 搜索")} aria-label={language.text("搜索装备或弹药")} /></div>
  <div id="filter">{#if filter}<button aria-label={language.text("清除装备筛选")} onclick={() => { workbench.catalogFilter = null; workbench.selectedTarget = null; searchInput.focus() }}>{language.text(filterLabel)}　×</button>{/if}</div>
  <div id="tree" bind:this={treeElement} aria-busy={loading || loadingMore}>
    {#if loading}<div class="hint" role="status">{language.text("读取目录…")}</div>
    {:else if results.unavailable}<div class="hint" role="status">{language.text(results.unavailable)}</div>
    {:else if !results.items.length}<div class="hint" role="status">{results.nextOffset !== undefined ? t('catalog.noLoadedMatches') : language.text("没有匹配物品。试试清除搜索或筛选标签。")}</div>
    {:else}{@render branch(tree)}{/if}
    {#if !loading && results.nextOffset !== undefined}
      {#if pageError !== null}<div class="hint" role="status">{pageError || t('catalog.moreFailed')}</div>{/if}
      <button class="load-more" disabled={loadingMore} onclick={loadMore}>{loadingMore ? t('catalog.loadingMore') : t('catalog.loadMore')}</button>
    {/if}
  </div>
  <footer title={CATALOG_UNAVAILABLE}>{language.text("拖动安装 · 双击快速安装 · 右键操作")}</footer>
  {#if menuItem || menuPath}
    <div class="catalog-menu" role="menu" aria-label={language.text("装备操作")} bind:this={menu}>
      <div class="menu-title">{menuItem ? language.item(menuItem) : menuPath?.map((label, index) => {
        const node = findBranch(tree, JSON.stringify(menuPath!.slice(0, index + 1)))
        return node?.names ? language.official(node.names) ?? t('catalog.metadataUnavailable') : language.text(label)
      }).join(' / ')}</div>
      {#if menuItem}
        {@const item = menuItem}
        <button role="menuitem" onclick={() => requestEdit(item, 'menu')}>{language.text("安装装备")}</button>
        <button role="menuitem" onclick={() => capability('charges', item)}>{language.text("筛选兼容弹药")}</button>
        <button role="menuitem" onclick={() => capability('rack', item)}>{language.text("安装槽位")}</button>
        <button role="menuitem" onclick={() => capability('requirements', item)}>{language.text("技能需求")}</button>
        <button role="menuitem" onclick={() => filterPath(item.path)}>{language.text("筛选此分类")}</button>
        <button role="menuitem" onclick={() => {
          const typeId = item.typeId
          closeMenu(); itemInfo.open(typeId, client, menuOrigin)
        }}>{language.text("查看信息")}</button>
      {:else if menuPath}<button role="menuitem" onclick={() => filterPath(menuPath!)}>{language.text("筛选此分类")}</button>{/if}
      <button role="menuitem" onclick={() => explain(CATALOG_UNAVAILABLE)}>{language.text("目录能力 · 演示")}</button>
    </div>
  {/if}
</div>
<dialog bind:this={notice} aria-labelledby="catalog-notice-title" onclose={() => menuOrigin?.focus()}>
  <div class="notice-heading"><b id="catalog-notice-title">{language.text("目录能力")}</b><button aria-label={language.text("关闭目录提示")} onclick={() => notice.close()}>×</button></div>
  <p>{language.text(noticeText)}</p>
</dialog>

<style>
  .catalog-browser { display: flex; flex-direction: column; flex: 1; min-height: 0; position: relative; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .panel-title { padding: 13px 16px; display: flex; align-items: center; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  .panel-title small { font-size: 10px; letter-spacing: 0; color: var(--muted); font-weight: 400; }
  .equipment-browser-heading { justify-content: flex-start; gap: 7px; flex-wrap: wrap; }
  #count { margin-left: auto; white-space: nowrap; }
  .equipment-browser-name { white-space: nowrap; }
  .equipment-browser-switch { display: flex; align-items: center; gap: 4px; width: auto; height: 24px; padding: 3px 5px; font-size: 10px; white-space: nowrap; letter-spacing: 0; border-color: transparent; color: var(--abyss-entry); flex-shrink: 0; }
  .equipment-browser-switch svg { width: 18px; height: 18px; }
  .equipment-browser-switch:hover { color: var(--accent); border-color: var(--line); }
  .search { padding: 12px; }
  .search input { width: 100%; padding: 9px 10px; background: var(--bg); border: 1px solid var(--line); color: var(--text); outline-color: var(--accent); }
  #filter:not(:empty) { padding: 0 12px 10px; }
  #filter button { font-size: 11px; border-color: var(--accent); color: var(--accent); text-align: left; }
  #tree { overflow: auto; flex: 1; padding: 0 7px 14px; scrollbar-width: thin; scrollbar-color: var(--line) transparent; }
  details details { margin-left: 12px; }
  summary { cursor: pointer; padding: 7px 6px; color: var(--muted); font-size: 12px; user-select: none; }
  summary:hover { color: var(--text); background: var(--row); }
  .tree-icon { width: 20px; height: 20px; object-fit: contain; vertical-align: middle; margin-right: 7px; }
  .item { display: flex; align-items: center; gap: 9px; padding: 5px 6px; border: 1px solid transparent; cursor: grab; min-height: 43px; }
  .item:hover { background: var(--row); border-color: var(--line); }
  .item.selected { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, var(--panel)); }
  .item img { height: 30px; width: 30px; background: var(--item-icon-bg); }
  .item span { font-size: 12px; flex: 1; min-width: 0; overflow-wrap: anywhere; }
  summary, .menu-title { overflow-wrap: anywhere; }
  .item em { font: 10px Rajdhani; color: var(--hot); }
  footer { padding: 11px; font-size: 10px; color: var(--muted); border-top: 1px solid var(--line); }
  .hint { color: var(--muted); font-size: 11px; padding: 16px 18px; line-height: 1.9; }
  .load-more { display: block; width: 100%; margin-top: 8px; font-size: 11px; }
  .catalog-menu { position: absolute; z-index: 10; left: 10px; right: 10px; top: 110px; max-height: calc(100% - 120px); overflow: auto; background: var(--panel); border: 1px solid var(--accent); box-shadow: 0 14px 50px var(--shadow); padding: 5px; }
  .menu-title { padding: 7px 9px 10px; color: var(--muted); font-size: 11px; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
  .catalog-menu button { display: block; text-align: left; width: 100%; border: 0; padding: 9px; font-size: 12px; }
  dialog { max-width: 440px; background: var(--panel); color: var(--text); border: 1px solid var(--accent); padding: 0; }
  dialog::backdrop { background: var(--shadow); }
  .notice-heading { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; border-bottom: 1px solid var(--line); }
  dialog p { padding: 10px 16px; font-size: 12px; }
</style>
