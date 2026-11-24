<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { renderMessage, t } from '../../settings/language.svelte'
  import { ALL_FIVE, NO_SKILLS } from '../../engine/types'
  import { ALL_FIVE_NAME, NO_SKILLS_NAME, readCharacters, type GuiCharacter, type CharacterFolder } from '../../characters/model'
  import { pilotSkillSummary } from '../../characters/pilot-summary'
  import { sameDraftValue } from '../../workbench/draft-values'
  import { workbench } from '../../workbench/store.svelte'
  import Portrait from '../characters/Portrait.svelte'
  import { FolderToggleIntent, writeFolderOpen } from '../../characters/folder-preferences'

  let { open = $bindable(false), anchor }: { open?: boolean; anchor?: HTMLButtonElement } = $props()
  let panel: HTMLElement
  let searchInput: HTMLInputElement
  let tree: HTMLDivElement
  let people = $state<GuiCharacter[]>([])
  let folders = $state<CharacterFolder[]>([])
  let defaultOpen = $state(true)
  const folderIntent = new FolderToggleIntent()
  let problem = $state<'corrupt' | 'unavailable' | null>(null)
  let saveFailed = $state(false)
  let search = $state('')
  let busy = $state(false)
  let left = $state(8), top = $state(8), width = $state(350), maxHeight = $state(120)
  let savedScroll = 0
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }
  const name = (person: GuiCharacter) => person.id === 'all5' ? t('characters.allFive') : person.id === 'none' ? t('characters.none') : person.name
  const query = $derived(search.trim().toLocaleLowerCase())
  const folderName = (folder: CharacterFolder) => folder.id === 'default' ? t('characters.defaultFolder') : folder.name
  const matches = (person: GuiCharacter, folder = '') => !query || (name(person) + ' ' + folder).toLocaleLowerCase().includes(query)
  const folderRows = $derived(folders.map(folder => ({ folder,
    rows: people.filter(person => person.folder === folder.id && matches(person, folderName(folder))),
  })).filter(({ folder, rows }) => !query || rows.length || folderName(folder).toLocaleLowerCase().includes(query)))
  const rootRows = $derived(people.filter(person => !person.folder && matches(person)))
  const pixels = (value: number) => value + 'px'
  function position() {
    if (!open || !anchor) return
    const rect = anchor.getBoundingClientRect()
    width = Math.min(350, window.innerWidth - 16)
    left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
    top = Math.min(rect.bottom + 7, window.innerHeight - 160)
    maxHeight = Math.max(120, window.innerHeight - top - 8)
  }
  function close(focus = false) {
    if (busy) return
    if (open) savedScroll = tree?.scrollTop ?? 0
    open = false
    if (focus && anchor?.isConnected) anchor.focus({ preventScroll: true })
  }
  export function toggle() {
    if (open) close()
    else open = true
  }
  $effect(() => {
    if (!open) return
    // Read only this GUI's independent saved roster; opening never mutates it or the fit.
    const loaded = readCharacters(storage)
    people = [
      { id: 'all5', name: ALL_FIVE_NAME, folder: 'default', profile: ALL_FIVE },
      { id: 'none', name: NO_SKILLS_NAME, folder: 'default', profile: NO_SKILLS },
      ...('data' in loaded ? loaded.data.characters : []),
    ]
    folders = [{ id: 'default', name: t('characters.defaultFolder') }, ...('data' in loaded ? loaded.data.folders : [])]
    // A failed read remains blocked for this mounted picker, as in Characters.
    if (!('data' in loaded)) problem = loaded.status
    void tick().then(() => {
      if (!open) return
      position(); searchInput?.focus({ preventScroll: true })
      if (tree) tree.scrollTop = savedScroll
    })
  })
  onMount(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel?.contains(event.target) && !anchor?.contains(event.target)) close()
    }
    const escapeOutside = (event: KeyboardEvent) => {
      if (!open || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      // Nonmodal focus can leave this picker. Foreground menus/dialogs own their Escape.
      if (event.target instanceof Element && event.target.closest('[role="menu"], [role="dialog"], dialog[open]')) return
      event.preventDefault(); event.stopPropagation(); close(true)
    }
    const route = () => close()
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escapeOutside)
    window.addEventListener('hashchange', route)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escapeOutside)
      window.removeEventListener('hashchange', route)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  })
  async function choose(person: GuiCharacter) {
    busy = true
    try { await workbench.selectCharacter(person) }
    finally { busy = false }
    close(true)
  }
  function toggleFolder(folder: CharacterFolder, element: HTMLDetailsElement) {
    const intended = folderIntent.take(element, open && !query)
    if (intended === undefined) return
    // Builtins have no saved user folder; keep their existing document-local behavior.
    if (folder.id === 'default') { defaultOpen = intended; return }
    const result = problem ? { ok: false as const, reason: problem } : writeFolderOpen(storage, folder.id, intended)
    saveFailed = !result.ok
    if (result.ok) {
      folders = [{ id: 'default', name: t('characters.defaultFolder') }, ...result.data.folders]
    } else {
      // Revert the browser's native toggle when the shared preference wasn't saved.
      element.open = folder.open !== false
      if (result.reason === 'corrupt' || result.reason === 'unavailable') problem = result.reason
    }
  }
</script>

<div id="pilot-dialog" bind:this={panel} hidden={!open} role="dialog" aria-modal="false" aria-label={t('pilotSelection.title')} aria-describedby="pilot-description" tabindex="-1"
  style:left={pixels(left)} style:top={pixels(top)} style:width={pixels(width)} style:max-height={pixels(maxHeight)}
  onkeydown={event => { if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); close(true) } }}>
  <p id="pilot-description" hidden>{t('pilotSelection.snapshot')}</p>
  <div class="pilot-picker-tools"><input bind:this={searchInput} aria-label={t('characters.searchCharacters')} placeholder={t('characters.searchRoster')} bind:value={search}
    oninput={() => { savedScroll = 0; if (tree) tree.scrollTop = 0 }} /></div>
  <div class="pilot-tree" bind:this={tree} role="group" aria-label={t('workbenchTitle.pilot')}>
    {#each folderRows as { folder, rows } (folder.id)}
      {#key open + ':' + search}
        <details data-pilot-folder={folder.id} open={!!query || (folder.id === 'default' ? defaultOpen : folder.open !== false)}
          ontoggle={event => toggleFolder(folder, event.currentTarget)}>
          <summary onclick={event => folderIntent.arm(event.currentTarget.parentElement as HTMLDetailsElement, event, open && !query)}><svg class="pilot-folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3 6h7l2 3h9v12H3Z" /></svg>{folderName(folder)}<small>{rows.length}</small></summary>
          {#each rows as person (person.id)}{@render row(person)}{/each}
          {#if !rows.length}<div class="pilot-empty">{t('pilotSelection.folderEmpty')}</div>{/if}
        </details>
      {/key}
    {/each}
    <div class="pilot-root">{#each rootRows as person (person.id)}{@render row(person)}{/each}</div>
    {#if !folderRows.length && !rootRows.length}<p class="pilot-empty">{t('pilotSelection.empty')}</p>{/if}
  </div>
  <div class="pilot-picker-footer" title={t('pilotSelection.snapshot')}>{t('pilotSelection.local')}</div>
  {#if problem}<p role="alert">{problem === 'corrupt' ? t('characters.libraryCorrupt') : t('characters.libraryUnavailable')}</p>{/if}
  {#if saveFailed}<p role="alert">{t('characters.storageFailed')}</p>{/if}
  {#if workbench.fitting.share}<p role="status">{t('personal.importImmutable')}</p>{/if}
</div>

{#snippet row(person: GuiCharacter)}
  {@const current = workbench.fit.characterId === person.id && sameDraftValue(workbench.input.skills, person.profile)}
  <button class="pilot-tree-person" data-pilot-id={person.id} disabled={busy || !!workbench.fitting.share}
    aria-pressed={current} aria-current={current} onclick={() => choose(person)}>
    <span class="pilot-list-portrait"><Portrait level={person.id === 'all5' ? 5 : 0} custom={person.id !== 'all5' && person.id !== 'none'} /></span>
    <span class="pilot-person-copy"><span class="pilot-person-name" translate={person.id === 'all5' || person.id === 'none' ? 'yes' : 'no'}>{name(person)}</span>
      <small>{renderMessage(pilotSkillSummary(person))}</small><small class="pilot-person-sp">{t('characters.groupPoints', { points: '—' })}</small></span>
    {#if current}<b aria-hidden="true">✓</b>{/if}
  </button>
{/snippet}

<style>
  #pilot-dialog { position: fixed; z-index: 120; display: flex; flex-direction: column; background: var(--panel); color: var(--text); border: 1px solid var(--line); box-shadow: 0 14px 38px var(--shadow); padding: 10px; }
  #pilot-dialog[hidden] { display: none; }
  .pilot-picker-tools { display: flex; gap: 7px; margin-bottom: 10px; }
  .pilot-picker-tools input { min-width: 0; flex: 1; width: 100%; background: var(--bg); color: var(--text); border: 1px solid var(--line); padding: 7px; font-size: 11px; }
  .pilot-tree { overflow: auto; min-height: 90px; max-height: 360px; scrollbar-width: thin; }
  .pilot-tree summary { cursor: pointer; padding: 7px 4px; color: var(--text); font-size: 12px; }
  .pilot-tree summary small { float: right; color: var(--muted); }
  .pilot-folder-icon { width: 18px; height: 18px; vertical-align: middle; margin: 0 7px; color: var(--hot); }
  .pilot-tree-person { display: flex; align-items: center; width: 100%; gap: 10px; padding: 8px; border: 0; text-align: left; }
  .pilot-list-portrait { flex: 0 0 36px; width: 36px; height: 36px; overflow: hidden; display: grid; place-items: center; color: var(--accent); background: linear-gradient(145deg, color-mix(in srgb, var(--accent) 10%, transparent), transparent); }
  .pilot-person-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 12px; }
  .pilot-tree-person small { display: block; color: var(--muted); font-size: 10px; margin-top: 3px; }
  .pilot-tree-person[aria-current=true] { background: color-mix(in srgb, var(--accent) 8%, transparent); }
  .pilot-tree-person > b { color: var(--accent); }
  .pilot-tree details > .pilot-tree-person { padding-left: 23px; }
  .pilot-empty { padding: 15px; color: var(--muted); font-size: 11px; }
  .pilot-root { min-height: 24px; }
  .pilot-picker-footer { padding-top: 10px; border-top: 1px solid var(--line); font-size: 10px; color: var(--muted); }
  .pilot-tree-person .pilot-person-sp { color: var(--accent); font-variant-numeric: tabular-nums; margin-top: 2px; }
  p[role] { font-size: 11px; overflow-wrap: anywhere; margin: 5px 0 0; }
  p[role=alert] { color: var(--danger); }
</style>
