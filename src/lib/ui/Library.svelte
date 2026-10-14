<script lang="ts">
  import { language, t, renderMessage } from "../settings/language.svelte"
  import { defaultCatalogClient } from '../catalog/adapter'
  import type { CatalogItem } from '../catalog/types'
  import { tick, untrack } from 'svelte'
  import { HostClientError } from '../engine/host-contract'
  import { exampleFits, filterFits, hullIndex, libraryTree, matchesScope, scopedTags, UNTAGGED,
    type LibraryBranch, type LibraryFilter } from '../library/model'
  import { librarySelection } from '../library/selection.svelte'
  import ShareDialog from './ShareDialog.svelte'
  import { personalLibrary, personalRow } from '../library/personal.svelte'
  import ShipPicker from './ShipPicker.svelte'

  let { hidden = false }: { hidden?: boolean } = $props()
  const EXPANDED_KEY = 'fitlab.examples.library-expanded'
  const factions: Record<string, number> = { '艾玛': 500003, '加达里': 500001, '盖伦特': 500004, '米玛塔尔': 500002 }
  let query = $state('')
  let filter = $state<LibraryFilter>(null)
  let tags = $state<string[]>([])
  let expanded = $state<Set<string>>(readExpanded())
  let tagPickerOpen = $state(false)
  let tagQuery = $state('')
  let tagSearch: HTMLInputElement
  let addTagButton: HTMLButtonElement
  let shareOpen = $state(false)
  let officialHulls = $state<Record<number, CatalogItem>>({})
  let hullStatus = $state<Record<number, 'loading' | 'unavailable'>>({})
  const official = defaultCatalogClient.source === 'engine'
  const allFits = $derived([...personalLibrary.fits.map(personalRow), ...exampleFits])
  const visibleFits = $derived(filterFits(allFits, filter, tags, query, official ? officialHulls : undefined))
  const hullName = (id: number) => official ? officialHulls[id] ? language.item(officialHulls[id]!)
    : hullStatus[id] === 'unavailable' ? t('catalog.itemUnavailable', { typeId: id }) : t('catalog.loading')
    : language.name(hullIndex.get(id)?.name ?? '未知舰船', hullIndex.get(id)?.en)
  // Load visible hulls and example-fit identities only, not the whole SDE. Preference
  // changes read retained maps; they never reload, mutate user content, or reorder the tree.
  $effect(() => {
    if (!official) return
    const ids = new Set(allFits.map(fit => fit.shipId))
    const visit = (branch: LibraryBranch) => {
      if (branch.key && !expanded.has(branch.key)) return
      branch.hulls.forEach(hull => ids.add(hull.id))
      branch.children.forEach(visit)
    }
    visit(libraryTree)
    let active = true
    let cancelDelay: (() => void) | undefined
    // Only expansion/fit identity changes restart this sweep, never lookup state or
    // language changes. Re-expansion can retry failures; retain successful official maps.
    untrack(() => {
      const pending = [...ids].filter(id => !officialHulls[id])
      hullStatus = { ...hullStatus, ...Object.fromEntries(pending.map(id => [id, 'loading' as const])) }
      void (async () => {
        for (const id of pending) {
          // One RPC at a time, at most three attempts per hull in this sweep.
          for (let attempt = 0; attempt < 3; attempt++) {
            if (!active) return
            try {
              const result = await defaultCatalogClient.type(id)
              if (!active) return
              if (result.status === 'available') officialHulls = { ...officialHulls, [id]: result.value }
              else hullStatus = { ...hullStatus, [id]: 'unavailable' }
              break
            } catch (error) {
              if (!active) return
              // Stream/startup failures are latched by the existing main transport.
              // Only request-level internal errors (or a rejected bridge call) can
              // recover here; schema/invalid-params failures remain unavailable.
              const transient = !(error instanceof HostClientError) || error.code === -32603 || error.code === 'ENGINE_FAILURE'
              if (!transient || attempt === 2) {
                hullStatus = { ...hullStatus, [id]: 'unavailable' }
                break
              }
              await new Promise<void>(resolve => {
                const timer = setTimeout(resolve, 500 * (attempt + 1))
                cancelDelay = () => { clearTimeout(timer); resolve() }
              })
              cancelDelay = undefined
            }
          }
        }
      })()
    })
    return () => { active = false; cancelDelay?.() }
  })
  const availableTags = $derived(scopedTags(allFits, filter))
  const tagChoices = $derived(availableTags.filter(tag => !tags.includes(tag) &&
    tagLabel(tag).toLocaleLowerCase().includes(tagQuery.trim().toLocaleLowerCase())))
  $effect(() => { if (hidden) tagPickerOpen = false })

  function readExpanded(): Set<string> {
    try {
      const stored = localStorage.getItem(EXPANDED_KEY)
      const value: unknown = stored ? JSON.parse(stored) : null
      if (Array.isArray(value) && value.every(key => typeof key === 'string')) return new Set(value)
    } catch { /* A blocked or malformed preference never prevents library use. */ }
    return new Set([JSON.stringify(['舰船'])])
  }

  function setExpanded(key: string, open: boolean) {
    if (expanded.has(key) === open) return
    const next = new Set(expanded)
    if (open) next.add(key)
    else next.delete(key)
    expanded = next
    try { localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next])) } catch { /* Optional preference. */ }
  }

  function selectScope(next: LibraryFilter) {
    filter = next
    tags = tags.filter(tag => scopedTags(allFits, next).includes(tag))
    tagPickerOpen = false
  }

  function selectBranch(event: MouseEvent, branch: LibraryBranch) {
    event.preventDefault()
    selectScope({ path: branch.path })
    setExpanded(branch.key, !expanded.has(branch.key))
  }

  function branchActive(branch: LibraryBranch) {
    return filter !== null && 'path' in filter && JSON.stringify(filter.path) === branch.key
  }

  function tagLabel(tag: string) { return tag === UNTAGGED ? language.text('无标签') : tag }

  async function openTagPicker() {
    tagPickerOpen = !tagPickerOpen
    tagQuery = ''
    if (tagPickerOpen) { await tick(); tagSearch.focus() }
  }

  function addTag(tag: string) {
    tags = tag === UNTAGGED ? [tag] : [...tags.filter(t => t !== UNTAGGED), tag]
    tagPickerOpen = false
    addTagButton.focus()
  }

  function closePicker(event: PointerEvent) {
    if (event.target instanceof Element && !event.target.closest('.library-tag-filter')) tagPickerOpen = false
  }

  async function navigate(event: KeyboardEvent) {
    if (hidden) return
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target.closest('.library-tag-picker')) {
      const picker = target.closest('.library-tag-picker')!
      const choices = [...picker.querySelectorAll<HTMLButtonElement>('button')]
      if (event.key === 'Escape') {
        event.preventDefault()
        tagPickerOpen = false
        addTagButton.focus()
      } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault()
        const index = choices.indexOf(target as HTMLButtonElement)
        choices[(index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length]?.focus()
      } else if (target === tagSearch && event.key === 'Enter') {
        event.preventDefault()
        choices[0]?.click()
      }
      return
    }
    if (target.id === 'library-search') {
      if (event.key === 'Escape') query = ''
      if (['ArrowDown', 'Enter'].includes(event.key)) {
        event.preventDefault()
        document.querySelector<HTMLButtonElement>('.library-row')?.focus()
      }
      return
    }
    const area = target.closest('.library-tree-scroll, #library-list')
    if (!area || !target.matches('button')) return
    const buttons = [...area.querySelectorAll<HTMLButtonElement>('button')].filter(button => button.checkVisibility())
    const index = buttons.indexOf(target as HTMLButtonElement)
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
      buttons[next]?.focus()
    } else if (area.classList.contains('library-tree-scroll') && ['ArrowRight', 'ArrowLeft'].includes(event.key)) {
      event.preventDefault()
      const detail = target.closest('details')
      const isBranch = target.parentElement?.tagName === 'SUMMARY'
      if (detail && isBranch && event.key === 'ArrowRight') {
        if (!detail.open) setExpanded(detail.dataset.branch!, true)
        else { await tick(); buttons[index + 1]?.focus() }
      } else if (event.key === 'ArrowLeft' && detail && isBranch && detail.open) setExpanded(detail.dataset.branch!, false)
      else if (event.key === 'ArrowLeft') {
        const parent = isBranch ? detail?.parentElement?.closest('details') : detail
        parent?.querySelector<HTMLButtonElement>('summary > button')?.focus()
      }
    }
  }
</script>

<svelte:window onkeydown={navigate} onpointerdown={closePicker} />

{#snippet branches(branch: LibraryBranch)}
  {#each branch.children as child (child.key)}
    <details data-branch={child.key} open={expanded.has(child.key)}
      ontoggle={event => setExpanded(child.key, event.currentTarget.open)}>
      <summary tabindex="-1">
        <button type="button" data-library-filter={'g:' + child.key} class:active={branchActive(child)}
          aria-pressed={branchActive(child)} aria-expanded={expanded.has(child.key)}
          onclick={event => selectBranch(event, child)}>
          {#if factions[child.name]}
            <img class="faction-tree-icon" src="https://images.evetech.net/corporations/{factions[child.name]}/logo?size=64" alt="" loading="lazy" />
          {/if}
          <span>{language.text(child.name)}</span><small>{allFits.filter(fit => matchesScope(fit, { path: child.path })).length}</small>
        </button>
      </summary>
      <div class="library-tree-children">{@render branches(child)}</div>
    </details>
  {/each}
  {#each branch.hulls as hull (hull.id)}
    <button type="button" data-library-filter={'h:' + hull.id}
      class:active={filter !== null && 'hullId' in filter && filter.hullId === hull.id}
      aria-pressed={filter !== null && 'hullId' in filter && filter.hullId === hull.id}
      onclick={() => selectScope({ hullId: hull.id })}>
      <img src={hull.id === 587 ? 'rifter.png' : `https://images.evetech.net/types/${hull.id}/icon?size=32`} alt="" loading="lazy" />
      <span>{hullName(hull.id)}</span><small>{allFits.filter(fit => fit.shipId === hull.id).length}</small>
    </button>
  {/each}
{/snippet}

<main id="library-page" {hidden} aria-label={language.text("装配库 · 固定演示样例")}>
  <div class="library-heading">
    <div><small>{language.text("FIT LIBRARY / 装配库")}</small><h1>{language.text("装配库")}</h1></div>
    {#if personalLibrary.bridge}<ShipPicker />{/if}
    <button id="import-fit-image" class="scan-fit-image" aria-label={language.text("从图片导入装配")} title={language.text("扫描分享图片中的装配码")}
      onclick={() => { shareOpen = true }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M2 12h20" /><path d="M7 7h3v3H7zm7 0h3v3h-3zM7 15h3v3H7zm7 0h3v3h-3z" />
      </svg>
    </button>
  </div>
  {#if personalLibrary.error}<p role="alert">{renderMessage(personalLibrary.error)}</p>{/if}
  <div class="library-workspace">
    <aside id="library-nav" aria-label={language.text("装配分类")}>
      <div class="library-nav-heading">{language.text("舰船")}</div>
      <div class="library-nav-search"><input id="library-search" aria-label={language.text("搜索装配库")} placeholder={language.text("搜索装配、舰船或标签")} bind:value={query} /></div>
      <div class="library-tag-filter">
        <div class="library-tag-caption">{language.text("标签筛选")}</div>
        <div class="library-selected-tags">
          {#each tags as tag (tag)}
            <span class="filter-tag"><span>{tagLabel(tag)}</span><button aria-label={language.text("移除筛选标签：") + tagLabel(tag)}
              onclick={() => { tags = tags.filter(t => t !== tag); addTagButton.focus() }}>×</button></span>
          {:else}<span class="filter-tag-placeholder">{language.text("不限标签")}</span>{/each}
          <button class="add-filter-tag" aria-label={language.text("添加筛选标签")} aria-haspopup="dialog" aria-expanded={tagPickerOpen}
            bind:this={addTagButton} onclick={openTagPicker}>＋</button>
        </div>
        <div class="library-tag-picker" role="dialog" aria-label={language.text("添加筛选标签")} hidden={!tagPickerOpen}>
          <input aria-label={language.text("搜索筛选标签")} placeholder={language.text("搜索标签…")} bind:value={tagQuery} bind:this={tagSearch} />
          <div class="library-tag-choices">
            {#each tagChoices as tag (tag)}
              <button onclick={() => addTag(tag)}><span>{tagLabel(tag)}</span><small>{allFits.filter(fit =>
                matchesScope(fit, filter) && (tag === UNTAGGED ? !fit.tags.length : fit.tags.includes(tag))).length}</small></button>
            {:else}<div class="tag-picker-empty">{tagQuery.trim() ? language.text("没有匹配标签") : language.text("没有更多可用标签")}</div>{/each}
          </div>
        </div>
      </div>
      <div class="library-tree-scroll" role="group" aria-label={language.text("舰船分类树")}>
        <button type="button" data-library-filter="" class:active={filter === null} aria-pressed={filter === null}
          onclick={() => selectScope(null)}><span>{language.text("全部装配")}</span><small>{allFits.length}</small></button>
        {@render branches(libraryTree)}
      </div>
    </aside>
    <section class="library-results" aria-label={language.text("装配列表")}>
      <div class="library-searchbar"><span id="library-count" role="status">{visibleFits.length} / {allFits.length} {language.text("份装配")}</span></div>
      <div id="library-list">
        {#each visibleFits as fit (fit.id)}
          <button class="library-row" data-fit-id={fit.id} onclick={() => librarySelection.open(fit)}>
            <img src={fit.shipId === 587 ? 'rifter.png' : `https://images.evetech.net/types/${fit.shipId}/icon?size=64`} alt="" />
            <span class="library-fit-identity"><b><span translate="no">{fit.name}</span></b>
              <small>{hullName(fit.shipId)} · <span translate="no">{fit.characterName || '无技能'}</span></small>
              {#if fit.id.startsWith('personal-')}<small>{t('personal.label')}</small>{/if}
              <span class="library-tags">{#each fit.tags as tag (tag)}<span>{tag}</span>{/each}</span>
            </span>
            <span class="library-fit-notes" class:is-empty={!fit.notes} title={fit.notes || language.text("暂无备注")}>{fit.notes || language.text("暂无备注")}</span>
            <span class="library-fit-price" title={language.text("演示模式：尚未接入计算引擎，估价不可用")}><small>{language.text("参考估价")}</small><b>{language.text("暂不可用")}</b></span>
          </button>
        {:else}<div class="library-empty" role="status">{language.text("此分类下没有匹配装配，可调整分类或搜索条件。")}</div>{/each}
        <div class="library-paste-space"></div>
      </div>
    </section>
  </div>
</main>

<ShareDialog bind:open={shareOpen} />

<style>
  /* Layout and typography measured at 1440×900 in the isolated frozen UI. */
  #library-page, #library-page :global(*) { box-sizing: border-box; }
  #library-page { height: calc(100vh - 68px); display: flex; flex-direction: column; padding: 12px 14px 10px; min-height: 0; width: 100%; margin: 0; }
  #library-page[hidden] { display: none; }
  .library-heading { display: flex; justify-content: space-between; align-items: center; margin: 0 0 12px; flex-shrink: 0; }
  .library-heading small { font-size: 10px; letter-spacing: 2px; color: var(--accent); }
  .scan-fit-image { display: grid; place-items: center; width: 36px; height: 36px; padding: 7px; }
  .scan-fit-image svg { width: 22px; height: 22px; }
  .library-workspace { display: grid; grid-template-columns: 260px minmax(0, 1fr); min-height: 0; flex: 1; border: 1px solid var(--line); background: var(--panel); }
  #library-nav { display: flex; flex-direction: column; min-height: 0; min-width: 0; border-right: 1px solid var(--line); background: var(--bg); }
  .library-nav-heading { padding: 12px; color: var(--text); font-size: 12px; border-bottom: 1px solid var(--line); }
  .library-nav-search { padding: 10px; border-bottom: 1px solid var(--line); }
  .library-nav-search input { width: 100%; min-width: 0; background: var(--bg); color: var(--text); border: 1px solid var(--line); padding: 8px; font-size: 11px; }
  .library-tag-filter { position: relative; flex-shrink: 0; padding: 10px; border-bottom: 1px solid var(--line); font-size: 11px; color: var(--muted); }
  .library-tag-caption { margin-bottom: 7px; }
  .library-selected-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; max-height: 120px; overflow: auto; }
  .filter-tag { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; padding: 2px 5px 2px 7px; font-size: 10px; line-height: 16px; color: var(--accent); border: 1px solid var(--line); background: color-mix(in srgb, var(--accent) 5%, transparent); }
  .filter-tag > span { overflow-wrap: anywhere; min-width: 0; }
  .filter-tag button { border: 0; padding: 0 2px; line-height: 16px; font-size: 13px; color: var(--muted); }
  .filter-tag button:hover { color: var(--text); background: transparent; }
  .filter-tag-placeholder { font-size: 10px; color: var(--muted); }
  .add-filter-tag { font-size: 15px; line-height: 16px; padding: 1px 5px; border-color: transparent; color: var(--muted); }
  .add-filter-tag:hover { color: var(--accent); border-color: var(--line); }
  .library-tag-picker { position: absolute; top: 100%; left: 9px; right: 9px; z-index: 30; padding: 7px; background: var(--panel); border: 1px solid var(--line); box-shadow: 0 8px 22px var(--shadow); }
  .library-tag-picker[hidden] { display: none; }
  .library-tag-picker input { width: 100%; padding: 7px; font-size: 11px; color: var(--text); background: var(--bg); border: 1px solid var(--line); }
  .library-tag-choices { max-height: 210px; overflow: auto; margin-top: 5px; scrollbar-width: thin; }
  .library-tag-choices button { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 0; padding: 7px; font-size: 11px; }
  .library-tag-choices button span { flex: 1; overflow-wrap: anywhere; }
  .library-tag-choices button small { flex-shrink: 0; color: var(--muted); font-size: 10px; }
  .tag-picker-empty { padding: 10px 6px; color: var(--muted); font-size: 11px; }
  .library-tree-scroll { overflow: auto; padding: 8px; scrollbar-width: thin; flex: 1; }
  .library-tree-scroll button { display: flex; align-items: center; gap: 7px; width: 100%; border: 0; padding: 7px 6px; text-align: left; min-height: 34px; font-size: 12px; }
  .library-tree-scroll button > span { flex: 1; overflow-wrap: anywhere; }
  .library-tree-scroll button > small { color: var(--muted); font-size: 10px; }
  .library-tree-scroll button > img { width: 24px; height: 24px; object-fit: contain; }
  .library-tree-scroll summary { display: flex; align-items: center; list-style: none; cursor: pointer; padding: 7px 6px; color: var(--muted); font-size: 12px; user-select: none; }
  .library-tree-scroll summary:hover { color: var(--text); background: var(--row); }
  .library-tree-scroll summary::before { content: '▸'; color: var(--muted); width: 12px; flex-shrink: 0; font-size: 11px; }
  .library-tree-scroll details[open] > summary::before { content: '▾'; }
  .library-tree-scroll summary > button { flex: 1; min-width: 0; }
  .library-tree-scroll details details { margin-left: 12px; }
  .library-tree-children { padding-left: 12px; }
  #library-nav button.active { background: color-mix(in srgb, var(--accent) 12%, transparent); color: var(--accent); }
  .library-results { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .library-searchbar { display: flex; align-items: center; gap: 18px; padding: 10px 14px; margin: 0; min-height: 51px; flex-shrink: 0; border-bottom: 1px solid var(--line); }
  #library-count { color: var(--muted); font-size: 12px; }
  #library-list { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: auto; gap: 0; padding: 10px; scrollbar-width: thin; }
  .library-row { display: grid; grid-template-columns: 56px minmax(160px, 1fr) minmax(100px, 1fr) minmax(110px, auto); align-items: center; gap: 12px; width: 100%; text-align: left; background: var(--panel); padding: 16px; margin: 0 0 7px; min-width: 0; min-height: 85px; flex-shrink: 0; }
  .library-row:hover { background: var(--row); }
  .library-row img { width: 56px; height: 56px; object-fit: contain; }
  .library-row b { overflow-wrap: anywhere; }
  .library-row small { display: block; color: var(--muted); font-size: 11px; margin-top: 4px; }
  .library-fit-identity { min-width: 0; }
  .library-tags { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
  .library-tags > span { font-size: 10px; border: 1px solid var(--line); padding: 1px 6px; color: var(--muted); }
  .library-fit-notes { font-size: 11px; line-height: 1.7; color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box; line-clamp: 3; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .library-fit-notes.is-empty { opacity: .5; }
  .library-fit-price { text-align: right; white-space: nowrap; }
  .library-fit-price > b { font-size: 12px; font-weight: 500; color: var(--accent); }
  .library-fit-price > small { font-size: 10px; margin: 0 0 5px; }
  .library-empty { padding: 50px 20px; color: var(--muted); text-align: center; }
  .library-paste-space { min-height: 72px; flex: 1 0 72px; }
  @media (max-width: 850px) {
    .library-row { grid-template-columns: 40px minmax(100px, 1fr) auto; }
    .library-fit-notes { grid-column: 2 / -1; grid-row: 2; }
    .library-fit-price { grid-column: 3; grid-row: 1; }
    .library-row img { width: 40px; height: 40px; }
  }
  @media (max-width: 800px) { .library-workspace { grid-template-columns: 210px minmax(0, 1fr); } }
</style>
