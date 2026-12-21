<script lang="ts">
  import { language, t, renderMessage } from "../settings/language.svelte"
  import { defaultCatalogClient } from '../catalog/adapter'
  import type { CatalogItem } from '../catalog/types'
  import { tick, untrack } from 'svelte'
  import { HostClientError } from '../engine/host-contract'
  import { exampleFits, filterFits, hullIndex, libraryTree, matchesScope, scopedTags, UNTAGGED, SHIP_ROOT, FACTION_LOGOS,
    type LibraryBranch, type LibraryFilter, type LibraryFit } from '../library/model'
  import { librarySelection } from '../library/selection.svelte'
  import ShareDialog from './ShareDialog.svelte'
  import { personalLibrary, personalRow } from '../library/personal.svelte'
  import { libraryClipboard } from '../library/clipboard.svelte'
  import type { Message } from '../i18n/keyed/messages'
  import ShipPicker from './ShipPicker.svelte'
  import { libraryHullNames } from '../library/names'
  import LibraryHullActions from './LibraryHullActions.svelte'
  import type { HullContext } from '../library/hull-context'
  import { workbench } from '../workbench/store.svelte'

  let { hidden = false }: { hidden?: boolean } = $props()
  const EXPANDED_KEY = 'fitlab.examples.library-expanded'
  const factions = FACTION_LOGOS
  let query = $state('')
  let filter = $state<LibraryFilter>(null)
  let tags = $state<string[]>([])
  let expanded = $state<Set<string>>(readExpanded())
  let tagPickerOpen = $state(false)
  let tagQuery = $state('')
  let tagSearch: HTMLInputElement
  let addTagButton: HTMLButtonElement
  let shareOpen = $state(false)
  let hullContext = $state.raw<HullContext | null>(null)
  let creationRequest = $state.raw<HullContext | null>(null)
  let shipPicker = $state.raw<{ open(origin: HTMLElement): Promise<void> }>()
  let pickerHulls = $state<number[]>([])
  let creationHull = $state<number | null>(null)
  let officialHulls = $state<Record<number, CatalogItem>>({})
  let hullStatus = $state<Record<number, 'loading' | 'unavailable'>>({})
  const official = defaultCatalogClient.source === 'engine'
  let acknowledgedFirstId = $state<string | null>(null)
  // Old navigateFitPage/drawFitLibrary merge the working draft without saving it.
  // Keep built-in examples immutable; a personal draft remains an independent row.
  const allFits = $derived.by(() => {
    const saved = personalLibrary.fits.map(personalRow)
    const draft = workbench.fit
    const fits = personalLibrary.bridge && draft.id.startsWith('personal-') && workbench.dirty
      ? [{ ...draft }, ...saved.filter(fit => fit.id !== draft.id), ...exampleFits] : [...saved, ...exampleFits]
    // The last owned Notes/Rename success comes before even the dirty-row
    // projection (old app.js:864–865), without changing persisted row order.
    const first = fits.find(fit => fit.id === acknowledgedFirstId)
    return first ? [first, ...fits.filter(fit => fit.id !== first.id)] : fits
  })
  const visibleFits = $derived(filterFits(allFits, filter, tags, query, official ? officialHulls : undefined))
  const reading = $derived(personalLibrary.listState.status === 'loading' || personalLibrary.listState.status === 'idle')
  const readError = $derived(personalLibrary.listState.status === 'failed' ? personalLibrary.listState.error : null)
  // With no personal bridge the fixed example domain is complete in its own right.
  const incomplete = $derived(reading || !!readError)
  const counts = $derived({ visible: visibleFits.length, count: allFits.length })
  const hullName = (id: number) => official ? officialHulls[id] ? language.item(officialHulls[id]!)
    : hullStatus[id] === 'unavailable' ? t('catalog.itemUnavailable', { typeId: id }) : t('catalog.loading')
    : hullIndex.has(id) ? language.item({ name: hullIndex.get(id)!.name, englishName: hullIndex.get(id)!.en,
      ...(libraryHullNames(id) ? { names: libraryHullNames(id) } : {}) }) : t('library.unknownHull')
  // Load visible hulls and example-fit identities only, not the whole SDE. Preference
  // changes read retained maps; they never reload, mutate user content, or reorder the tree.
  const hullLookupIds = $derived.by(() => {
    if (!official) return ''
    const ids = new Set(allFits.map(fit => fit.shipId))
    pickerHulls.forEach(id => ids.add(id))
    // Next replaces the picker, but the shared form still owns its selected hull.
    if (creationHull !== null) ids.add(creationHull)
    const visit = (branch: LibraryBranch) => {
      if (branch.key && !expanded.has(branch.key)) return
      branch.hulls.forEach(hull => ids.add(hull.id))
      branch.children.forEach(visit)
    }
    visit(libraryTree)
    // Ownership may move from picker to form without changing the requested hulls.
    // Do not restart the same sweep (and retry unavailable names) for that handoff.
    return JSON.stringify([...ids].sort((a, b) => a - b))
  })
  $effect(() => {
    const key = hullLookupIds
    if (!key) return
    const ids: number[] = JSON.parse(key)
    let active = true
    let cancelDelay: (() => void) | undefined
    // Only the requested hull set restarts this sweep, never lookup state or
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
  let menuFit = $state<LibraryFit | null>(null)
  let blankMenuOpen = $state(false)
  const menuOpen = $derived(!!menuFit || blankMenuOpen)
  let menu = $state<HTMLDivElement>()
  let menuOrigin: HTMLElement | undefined
  let menuPosition = $state({ x: 8, y: 8 })
  let menuVersion = 0
  let renameDialog: HTMLDialogElement | undefined
  let renameInput: HTMLInputElement | undefined
  let renameTarget = $state<string | null>(null)
  let renameName = $state('')
  let renameBusy = $state(false)
  let renameError = $state(false)
  let renameVersion = 0
  let notesDialog: HTMLDialogElement | undefined
  let notesInput: HTMLTextAreaElement | undefined
  let notesTarget = $state<Pick<LibraryFit, 'id' | 'name'> | null>(null)
  let notesText = $state('')
  let notesBusy = $state(false)
  let notesError = $state<Message | null>(null)
  let notesVersion = 0
  let notice = $state<'renamed' | 'deleted' | null>(null)
  let copyNotice = $state<Message | null>(null)
  let pasteBusy = $state(false)
  const blankNewDisabled = $derived(!personalLibrary.bridge || pasteBusy || workbench.saving || !!workbench.deletingId)
  let viewVersion = 0
  let deleteDialog: HTMLDialogElement | undefined
  let deleteTarget = $state<Pick<LibraryFit, 'id' | 'name'> | null>(null)
  let deleteError = $state(false)
  let deleteVersion = 0
  const pixels = (value: number) => `${value}px`
  $effect(() => {
    if (hidden) {
      acknowledgedFirstId = null
      viewVersion++
      tagPickerOpen = false; closeMenu(false)
      closeRename()
      notesVersion++; notesTarget = null; notesDialog?.close()
      deleteDialog?.close()
    }
  })

  function focusRow() {
    if (hidden) return
    if (menuOrigin?.isConnected && menuOrigin.checkVisibility()) menuOrigin.focus()
    else document.getElementById('library-search')?.focus()
  }
  function closeMenu(restore = true) {
    if (!menuOpen) return
    menuVersion++; menuFit = null; blankMenuOpen = false
    if (restore) focusRow()
  }
  async function openRowMenu(event: MouseEvent | KeyboardEvent, fit: LibraryFit | null = null) {
    if (fit && (!personalLibrary.bridge || !fit.id.startsWith('personal-'))) return
    event.preventDefault(); event.stopPropagation()
    if (hidden || workbench.saving || workbench.deletingId || renameDialog?.open || notesDialog?.open || deleteDialog?.open) return
    viewVersion++
    hullContext = null
    menuOrigin = event.currentTarget as HTMLElement
    const bounds = menuOrigin.getBoundingClientRect(), version = ++menuVersion
    const x = event instanceof KeyboardEvent ? bounds.left : event.clientX
    const y = event instanceof KeyboardEvent ? bounds.bottom : event.clientY
    menuFit = fit; blankMenuOpen = !fit; tagPickerOpen = false
    await tick()
    if (version !== menuVersion || !menuOpen || !menu) return
    menuPosition = { x: Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)),
      y: Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) }
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }
  function newFitFromBlank() {
    const origin = menuOrigin
    if (hidden || !blankMenuOpen || blankNewDisabled || !shipPicker || !origin) return
    closeMenu(false)
    // Keep the actual blank trigger as the owner's focus target across both dialogs.
    origin.focus({ preventScroll: true })
    void shipPicker.open(origin)
  }
  function copyFit() {
    const source = menuFit && workbench.copyPersonal(menuFit.id)
    closeMenu(false)
    if (!source) return
    libraryClipboard.copy(source); notice = null
    copyNotice = { key: 'library.copied', params: { name: source.name } } satisfies Message
  }
  async function pasteFit() {
    if (pasteBusy || !personalLibrary.bridge || workbench.saving || workbench.deletingId) return
    const record = libraryClipboard.record(allFits.map(fit => fit.name))
    if (!record) return
    closeMenu(false)
    const version = ++viewVersion
    pasteBusy = true
    try {
      const saved = await personalLibrary.save(record)
      if (saved) {
        // Save's storage contract appends/selects the new record. The Library
        // command displays its returned row first, without rewriting storage.
        const received = personalLibrary.fits.find(fit => fit.id === record.id)
        if (received) personalLibrary.fits = [received, ...personalLibrary.fits.filter(fit => fit.id !== record.id)]
      }
      // A submitted save still updates the library, never a newer view/draft.
      if (hidden || version !== viewVersion) return
      notice = null
      if (!saved) { copyNotice = personalLibrary.error ?? { key: 'draftGuard.saveFailed', params: {} }; return }
      // Paste owns the next saved-row presentation; keep the existing dirty
      // draft priority instead of letting an earlier Notes/Rename override it.
      acknowledgedFirstId = null
      query = ''; tags = []; filter = { hullId: record.request.hullTypeId }
      copyNotice = { key: 'library.pasted', params: { name: record.name } } satisfies Message
      await tick()
      if (!hidden && version === viewVersion) document.getElementById('library-list')?.scrollTo({ top: 0 })
    } finally { pasteBusy = false }
  }
  async function openRename() {
    if (!menuFit || renameBusy) return
    const version = ++renameVersion
    renameTarget = menuFit.id; renameName = menuFit.name; renameError = false
    closeMenu(false); await tick()
    if (hidden || !renameTarget || version !== renameVersion) return
    renameDialog?.showModal(); renameInput?.focus(); renameInput?.select()
  }
  function closeRename() {
    // Native close is queued: retire feedback before a pending ACK can resume.
    renameVersion++; renameTarget = null; renameDialog?.close()
    if (!document.querySelector('dialog[open]')) focusRow()
  }
  function finishRenameClose() {
    // A user close already restored focus. Its delayed event must not steal a
    // newer focus choice or retire a dialog that has since reopened.
    if (!renameDialog?.open && renameTarget) closeRename()
  }
  async function openNotes() {
    if (!menuFit || notesBusy) return
    const version = ++notesVersion
    notesTarget = { id: menuFit.id, name: menuFit.name }; notesText = menuFit.notes; notesError = null
    closeMenu(false); await tick()
    if (hidden || !notesTarget || version !== notesVersion) return
    notesDialog?.showModal(); notesInput?.focus()
  }
  function closeNotes() {
    notesVersion++; notesTarget = null; notesDialog?.close()
  }
  async function saveNotes(event: SubmitEvent) {
    event.preventDefault()
    const target = notesTarget, version = notesVersion, view = viewVersion
    if (!target || notesBusy) return
    notesBusy = true; notesError = null
    try {
      const saved = await workbench.saveLibraryNotes(target.id, notesText)
      if (saved && !hidden && view === viewVersion) acknowledgedFirstId = target.id
      // Closing cannot revoke a submitted write, but retires its feedback/focus.
      if (hidden || version !== notesVersion || view !== viewVersion) return
      if (saved) {
        notice = null; copyNotice = { key: 'library.notesSaved', params: {} } satisfies Message; closeNotes()
      } else notesError = personalLibrary.error ?? { key: 'draftGuard.saveFailed', params: {} }
    } finally { notesBusy = false }
  }
  async function saveRename(event: SubmitEvent) {
    event.preventDefault()
    const id = renameTarget, version = renameVersion, view = viewVersion
    if (!id || renameBusy || !renameName.trim()) return
    renameBusy = true; renameError = false
    try {
      const saved = await workbench.renamePersonal(id, renameName)
      // Closing does not revoke the write. Its presentation result still owns
      // this view, but never a newer visit/filter/menu or dialog's feedback.
      if (saved && !hidden && view === viewVersion) acknowledgedFirstId = id
      if (hidden || renameTarget !== id || version !== renameVersion || view !== viewVersion) return
      if (saved) { copyNotice = null; notice = 'renamed'; renameDialog?.close() }
      else renameError = true
    } finally { renameBusy = false }
  }
  async function openDelete() {
    if (!menuFit || workbench.deletingId) return
    const version = ++deleteVersion
    deleteTarget = { id: menuFit.id, name: menuFit.name }; deleteError = false
    closeMenu(false); await tick()
    if (!hidden && deleteTarget && version === deleteVersion) deleteDialog?.showModal()
  }
  async function confirmDelete() {
    const target = deleteTarget, version = deleteVersion
    if (!target || workbench.deletingId) return
    const noncurrent = target.id !== workbench.fit.id
    deleteError = false
    const removed = await workbench.deletePersonal(target.id)
    // Closing/navigating while IPC is pending cannot revoke a submitted write,
    // but its receipt must not close another flow or steal its focus.
    if (deleteVersion !== version) return
    if (removed) {
      // Read the refreshed tag domain only after the saved-row deletion is acknowledged.
      if (noncurrent && !hidden) tags = tags.filter(tag => availableTags.includes(tag))
      copyNotice = null; notice = 'deleted'; deleteDialog?.close()
    }
    else deleteError = true
  }
  function dismissRowMenu(event: Event) {
    if (event instanceof PointerEvent && event.target instanceof Element && event.target.closest('.library-row-menu')) return
    if (pasteBusy) viewVersion++
    closeMenu(false)
  }

  function readExpanded(): Set<string> {
    try {
      const stored = localStorage.getItem(EXPANDED_KEY)
      const value: unknown = stored ? JSON.parse(stored) : null
      if (Array.isArray(value) && value.every(key => typeof key === 'string')) return new Set(value)
    } catch { /* A blocked or malformed preference never prevents library use. */ }
    return new Set([JSON.stringify([SHIP_ROOT])])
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
    viewVersion++
    filter = next
    tags = tags.filter(tag => scopedTags(allFits, next).includes(tag))
    tagPickerOpen = false
  }

  function openHullMenu(event: MouseEvent | KeyboardEvent, typeId: number) {
    event.preventDefault(); event.stopPropagation()
    viewVersion++
    closeMenu(false); tagPickerOpen = false
    const origin = event.currentTarget as HTMLElement, bounds = origin.getBoundingClientRect()
    hullContext = { typeId, origin, x: event instanceof KeyboardEvent ? bounds.left : event.clientX,
      y: event instanceof KeyboardEvent ? bounds.bottom : event.clientY }
  }

  function selectBranch(event: MouseEvent, branch: LibraryBranch) {
    event.preventDefault()
    selectScope({ path: branch.path })
    setExpanded(branch.key, !expanded.has(branch.key))
  }

  function branchActive(branch: LibraryBranch) {
    return filter !== null && 'path' in filter && JSON.stringify(filter.path) === branch.key
  }

  function tagLabel(tag: string) { return tag === UNTAGGED ? t('library.untagged') : tag }

  async function openTagPicker() {
    tagPickerOpen = !tagPickerOpen
    tagQuery = ''
    if (tagPickerOpen) { await tick(); tagSearch.focus() }
  }

  function addTag(tag: string) {
    viewVersion++
    tags = tag === UNTAGGED ? [tag] : [...tags.filter(t => t !== UNTAGGED), tag]
    tagPickerOpen = false
    addTagButton.focus()
  }

  function removeTag(tag: string) {
    viewVersion++
    tags = tags.filter(t => t !== tag)
    tagPickerOpen = false
    addTagButton.focus()
  }

  function closePicker(event: PointerEvent) {
    if (event.target instanceof Element && !event.target.closest('.library-tag-filter')) tagPickerOpen = false
  }

  async function navigate(event: KeyboardEvent) {
    if (hidden || hullContext) return
    if (menuOpen && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); return }
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (menuOpen && event.key === 'Tab') closeMenu(false)
    if (menuOpen && target.closest('.library-row-menu') && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const choices = [...menu!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      const index = choices.indexOf(target as HTMLButtonElement)
      choices[event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 :
        (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length]?.focus()
      return
    }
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
      if (event.key === 'Escape') { viewVersion++; query = '' }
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

<svelte:window onkeydown={navigate} onpointerdown={event => { closePicker(event); dismissRowMenu(event) }}
  onwheel={dismissRowMenu} onresize={dismissRowMenu} onblur={dismissRowMenu} />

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
          <span>{language.branch(child)}</span><small>{language.number(allFits.filter(fit => matchesScope(fit, { path: child.path })).length)}</small>
        </button>
      </summary>
      <div class="library-tree-children">{@render branches(child)}</div>
    </details>
  {/each}
  {#each branch.hulls as hull (hull.id)}
    <button type="button" data-library-filter={'h:' + hull.id}
      class:active={filter !== null && 'hullId' in filter && filter.hullId === hull.id}
      aria-pressed={filter !== null && 'hullId' in filter && filter.hullId === hull.id}
      aria-haspopup="menu" aria-expanded={hullContext?.typeId === hull.id}
      oncontextmenu={event => openHullMenu(event, hull.id)}
      onkeydown={event => { if (!event.isComposing && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) openHullMenu(event, hull.id) }}
      onclick={() => selectScope({ hullId: hull.id })}>
      <img src={hull.id === 587 ? 'rifter.png' : `https://images.evetech.net/types/${hull.id}/icon?size=32`} alt="" loading="lazy" />
      <span>{hullName(hull.id)}</span><small>{language.number(allFits.filter(fit => fit.shipId === hull.id).length)}</small>
    </button>
  {/each}
{/snippet}

{#snippet readStatus()}
  {#if reading}<div role="status" class:library-empty={!visibleFits.length}>{t('library.loading')}</div>
  {:else if readError}<div role="alert" class:library-empty={!visibleFits.length}>{renderMessage(readError)}</div>{/if}
{/snippet}

<main id="library-page" {hidden} aria-label={t('library.fixtureLabel')}>
  <div class="library-heading">
    <div><small>{t('library.kicker')}</small><h1>{t('shell.library')}</h1></div>
    {#if personalLibrary.bridge}<ShipPicker bind:this={shipPicker} {hidden} {filter} {hullName}
      oncreate={request => { creationRequest = request }} onreveal={ids => { pickerHulls = ids }} />{/if}
    <button id="import-fit-image" class="scan-fit-image" aria-label={t('library.importImage')} title={t('library.scanHint')}
      onclick={() => { shareOpen = true }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M2 12h20" /><path d="M7 7h3v3H7zm7 0h3v3h-3zM7 15h3v3H7zm7 0h3v3h-3z" />
      </svg>
    </button>
  </div>
  {#if personalLibrary.error}<p role="alert">{renderMessage(personalLibrary.error)}</p>{/if}
  <div class="library-workspace">
    <aside id="library-nav" aria-label={t('library.categories')} aria-describedby={incomplete ? 'library-count' : undefined}>
      <div class="library-nav-heading">{t('library.categories')}</div>
      <div class="library-nav-search"><input id="library-search" aria-label={t('library.searchLabel')} placeholder={t('library.searchPlaceholder')} bind:value={query} oninput={() => viewVersion++} /></div>
      <div class="library-tag-filter">
        <div class="library-tag-caption">{t('library.tagFilter')}</div>
        <div class="library-selected-tags">
          {#each tags as tag (tag)}
            <span class="filter-tag"><span>{tagLabel(tag)}</span><button aria-label={t('library.removeTag', { tag: tagLabel(tag) })}
              onclick={() => removeTag(tag)}>×</button></span>
          {:else}<span class="filter-tag-placeholder">{t('library.anyTag')}</span>{/each}
          <button class="add-filter-tag" aria-label={t('library.addTag')} aria-haspopup="dialog" aria-expanded={tagPickerOpen}
            bind:this={addTagButton} onclick={openTagPicker}>＋</button>
        </div>
        <div class="library-tag-picker" role="dialog" aria-label={t('library.addTag')} hidden={!tagPickerOpen}>
          <input aria-label={t('library.searchTags')} placeholder={t('library.tagPlaceholder')} bind:value={tagQuery} bind:this={tagSearch} />
          <div class="library-tag-choices">
            {#each tagChoices as tag (tag)}
              <button onclick={() => addTag(tag)}><span>{tagLabel(tag)}</span><small>{language.number(allFits.filter(fit =>
                matchesScope(fit, filter) && (tag === UNTAGGED ? !fit.tags.length : fit.tags.includes(tag))).length)}</small></button>
            {:else}<div class="tag-picker-empty">{tagQuery.trim() ? t('library.noMatchingTags') : t('library.noMoreTags')}</div>{/each}
          </div>
        </div>
      </div>
      <div class="library-tree-scroll" role="group" aria-label={t('library.treeLabel')}>
        <button type="button" data-library-filter="" class:active={filter === null} aria-pressed={filter === null}
          onclick={() => selectScope(null)}><span>{t('library.allFits')}</span><small>{language.number(allFits.length)}</small></button>
        {@render branches(libraryTree)}
      </div>
    </aside>
    <section class="library-results" aria-label={t('library.resultsLabel')}>
      <div class="library-searchbar">
        <span id="library-count" role="status">{incomplete ? t('library.knownFitCount', counts) : t('library.fitCount', counts)}</span>
        {#if visibleFits.length}{@render readStatus()}{/if}
        {#if notice}<span class="library-notice" role="status">{notice === 'renamed' ? t('library.renamed') : t('library.deleted')}</span>{/if}
        {#if copyNotice}<span class="library-notice" role="status">{renderMessage(copyNotice)}</span>{/if}</div>
      <div id="library-list" aria-busy={reading}>
        {#each visibleFits as fit (fit.id)}
          <button class="library-row" data-fit-id={fit.id} onclick={() => librarySelection.open(fit)}
            disabled={renameBusy && renameTarget === fit.id || notesBusy && notesTarget?.id === fit.id || workbench.deletingId === fit.id}
            aria-busy={renameBusy && renameTarget === fit.id || notesBusy && notesTarget?.id === fit.id || workbench.deletingId === fit.id ? true : undefined}
            oncontextmenu={event => openRowMenu(event, fit)}
            onkeydown={event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') void openRowMenu(event, fit) }}>
            <img src={fit.shipId === 587 ? 'rifter.png' : `https://images.evetech.net/types/${fit.shipId}/icon?size=64`} alt="" />
            <span class="library-fit-identity"><b><span translate="no">{fit.name}</span>{#if fit.id === workbench.fit.id && personalLibrary.bridge && workbench.dirty} · {t('workbenchTitle.draft')}{/if}</b>
              <small>{hullName(fit.shipId)} · <span translate="no">{fit.characterName || t('workbenchTitle.noSkills')}</span></small>
              {#if fit.id.startsWith('personal-')}<small>{t('personal.label')}</small>{/if}
              <span class="library-tags">{#each fit.tags as tag (tag)}<span>{tag}</span>{/each}</span>
            </span>
            <span class="library-fit-notes" class:is-empty={!fit.notes} title={fit.notes || t('library.noNotes')}>{fit.notes || t('library.noNotes')}</span>
            <span class="library-fit-price" title={t('library.priceHint')}><small>{t('library.referencePrice')}</small><b>{t('fit.unavailable')}</b></span>
          </button>
        {:else}
          {#if incomplete}{@render readStatus()}
          {:else}<div class="library-empty" role="status">{t('library.noMatches')}</div>{/if}
        {/each}
        <div class="library-paste-space" role="button" tabindex="0" aria-label={t('library.fitActions')}
          aria-haspopup="menu" aria-expanded={blankMenuOpen}
          oncontextmenu={event => openRowMenu(event)}
          onkeydown={event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') void openRowMenu(event) }}></div>
      </div>
    </section>
  </div>
</main>

{#if menuOpen}
  <div class="library-row-menu" role="menu" aria-label={t('library.fitActions')} bind:this={menu}
    style:left={pixels(menuPosition.x)} style:top={pixels(menuPosition.y)}>
    <div class="menu-title" translate="no">{menuFit?.name ?? t('shell.library')}</div>
    {#if menuFit}
    <button role="menuitem" onclick={openNotes}>{t('library.editNotes')}</button>
    <button role="menuitem" onclick={openRename}>{t('library.rename')}</button>
    <button role="menuitem" onclick={copyFit}>{t('library.copy')}</button>
    <button class="danger" role="menuitem" onclick={openDelete}>{t('library.delete')}</button>
    {:else}
    <button role="menuitem" disabled={blankNewDisabled} onclick={newFitFromBlank}>{t('libraryHull.new')}</button>
    <button role="menuitem" disabled={!personalLibrary.bridge || !libraryClipboard.available || pasteBusy || workbench.saving || !!workbench.deletingId} onclick={pasteFit}>{t('library.paste')}</button>
    {/if}
  </div>
{/if}
<dialog class="library-notes-dialog" aria-label={t('library.notesTitle', { name: notesTarget?.name ?? '' })} bind:this={notesDialog}
  oncancel={closeNotes} onclose={() => { if (!notesDialog?.open) { notesVersion++; notesTarget = null; if (!document.querySelector('dialog[open]')) focusRow() } }}>
  <div class="flow-head"><b>{t('library.notesTitle', { name: notesTarget?.name ?? '' })}</b><button type="button" aria-label={t('workbenchTitle.close')}
    onclick={closeNotes}>×</button></div>
  <div class="flow-body"><form id="library-notes-form" onsubmit={saveNotes}>
    <label>{t('workbenchTitle.notesLabel')}<textarea aria-label={t('workbenchTitle.notes')} maxlength="4000" rows="7"
      placeholder={t('workbenchTitle.notesPlaceholder')} bind:value={notesText} bind:this={notesInput} disabled={notesBusy}></textarea></label>
    <button type="submit" disabled={notesBusy}>{t('library.saveNotes')}</button>
  </form></div>
  <p class="notes-error" role={notesError ? 'alert' : undefined}>{#if notesError}{renderMessage(notesError)}{/if}</p>
</dialog>
<dialog class="library-rename-dialog" aria-label={t('library.renameTitle')} bind:this={renameDialog}
  oncancel={closeRename} onclose={finishRenameClose}>
  <div class="flow-head"><b>{t('library.renameTitle')}</b><button type="button" aria-label={t('workbenchTitle.close')}
    onclick={closeRename}>×</button></div>
  <div class="flow-body"><form onsubmit={saveRename}>
    <label>{t('library.renameName')}<input required maxlength="120" bind:value={renameName} bind:this={renameInput} disabled={renameBusy} /></label>
    <button type="submit" disabled={renameBusy || !renameName.trim()}>{t('draftGuard.save')}</button>
  </form></div>
  <p class="rename-error" role={renameError ? 'alert' : undefined}>{#if renameError}{personalLibrary.error ? renderMessage(personalLibrary.error) : t('draftGuard.saveFailed')}{/if}</p>
</dialog>
<dialog class="library-delete-dialog" aria-label={t('library.deleteTitle')} bind:this={deleteDialog}
  aria-busy={!!workbench.deletingId}
  onclose={() => { deleteVersion++; deleteTarget = null; focusRow() }}>
  <div class="flow-head"><b>{t('library.deleteTitle')}</b><button type="button" aria-label={t('workbenchTitle.close')}
    onclick={() => deleteDialog?.close()}>×</button></div>
  <div class="flow-body">
    <p>{t('library.deletePrompt', { name: deleteTarget?.name ?? '' })}</p>
    <button id="library-confirm-delete" disabled={!!workbench.deletingId} onclick={confirmDelete}>{t('library.deleteTitle')}</button>
  </div>
  <p class="delete-error" role={deleteError ? 'alert' : undefined}>{#if deleteError}{personalLibrary.error ? renderMessage(personalLibrary.error) : t('library.deleteFailed')}{/if}</p>
</dialog>
<ShareDialog bind:open={shareOpen} />
<LibraryHullActions bind:context={hullContext} bind:request={creationRequest} {hidden} {hullName} onimport={() => { shareOpen = true }}
  oncreationchange={id => { creationHull = id }} />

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
  #library-count, .library-searchbar > div { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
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
  .library-row-menu, .library-row-menu :global(*), .library-rename-dialog, .library-rename-dialog :global(*), .library-delete-dialog, .library-delete-dialog :global(*) { box-sizing: border-box; }
  .library-row-menu { position: fixed; z-index: 100; width: 250px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; background: var(--panel); border: 1px solid var(--floating-border); box-shadow: 0 14px 50px var(--shadow); padding: 5px; animation: library-menu-appear .1s ease-out; }
  .menu-title { padding: 7px 9px 10px; color: var(--muted); font-size: 11px; border-bottom: 1px solid var(--line); margin-bottom: 4px; overflow-wrap: anywhere; }
  .library-row-menu button { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 0; padding: 9px; font-size: 12px; white-space: normal; overflow-wrap: anywhere; }
  .library-row-menu button:focus { background: var(--row); outline: 1px solid var(--accent); }
  .library-row-menu .danger { color: var(--danger); }
  #library-confirm-delete { color: var(--danger); }
  .library-rename-dialog, .library-delete-dialog { width: 620px; max-width: calc(100vw - 30px); max-height: 85vh; padding: 0; border: 1px solid var(--accent); background: var(--panel); color: var(--text); box-shadow: 0 20px 90px var(--dialog-shadow); }
  .library-rename-dialog::backdrop, .library-delete-dialog::backdrop { background: var(--shadow); }
  .flow-head { display: flex; justify-content: space-between; align-items: center; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  .flow-head b { min-width: 0; overflow-wrap: anywhere; }
  .flow-body { padding: 16px; max-height: 65vh; overflow: auto; scrollbar-width: thin; }
  .flow-body input { width: 100%; padding: 10px; margin: 0 0 12px; background: var(--bg); color: var(--text); border: 1px solid var(--line); }
  .rename-error, .delete-error { color: var(--danger); padding: 0 16px; overflow-wrap: anywhere; }
  .library-notes-dialog, .library-notes-dialog :global(*) { box-sizing: border-box; }
  .library-notes-dialog { width: 620px; max-width: calc(100vw - 30px); max-height: 85vh; padding: 0; border: 1px solid var(--accent); background: var(--panel); color: var(--text); box-shadow: 0 20px 90px var(--dialog-shadow); }
  .library-notes-dialog::backdrop { background: var(--shadow); }
  #library-notes-form textarea { display: block; width: 100%; resize: vertical; min-height: 130px; background: var(--bg); color: var(--text); border: 1px solid var(--line); padding: 10px; font: inherit; margin: 8px 0 12px; }
  .notes-error { color: var(--danger); padding: 0 16px; overflow-wrap: anywhere; }
  .library-notice { font-size: 11px; color: var(--accent); margin-left: 10px; max-width: 420px; }
  @keyframes library-menu-appear { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .library-row-menu { animation: none; } }
  @media (max-width: 850px) {
    .library-row { grid-template-columns: 40px minmax(100px, 1fr) auto; }
    .library-fit-notes { grid-column: 2 / -1; grid-row: 2; }
    .library-fit-price { grid-column: 3; grid-row: 1; }
    .library-row img { width: 40px; height: 40px; }
  }
  @media (max-width: 800px) { .library-workspace { grid-template-columns: 210px minmax(0, 1fr); } }
</style>
