<script module lang="ts">
  import type { DownloadFilter } from '../providers/downloads'

  // Retained for this document only, including a Return and subsequent reopen.
  let query = $state('')
  let filter = $state<DownloadFilter>('all')
</script>

<script lang="ts">
  import { flushSync } from 'svelte'
  import { matches, watchDownloads, type DownloadList } from '../providers/downloads'
  import { t } from '../settings/language.svelte'
  import DownloadRows from './DownloadRows.svelte'

  let { entry, expanded = $bindable(false) }: {
    entry: HTMLButtonElement | undefined
    expanded: boolean
  } = $props()
  let popup: HTMLElement
  let search: HTMLInputElement | undefined = $state()
  let full = $state(false)
  let list = $state.raw<DownloadList>({ state: 'unavailable' })
  const visible = $derived(full || expanded)
  const filtered = $derived<DownloadList>(list.state === 'ready'
    ? { state: 'ready', rows: list.rows.filter(row => matches(row, filter, query)) }
    : list)

  $effect(() => {
    if (visible) return watchDownloads(value => { list = value })
    list = { state: 'unavailable' }
  })

  function beforeToggle(event: Event) {
    expanded = (event as ToggleEvent).newState === 'open'
    if (expanded && entry) {
      const rect = entry.getBoundingClientRect()
      popup.style.right = Math.max(12, innerWidth - rect.right) + 'px'
      popup.style.top = rect.bottom + 12 + 'px'
    }
  }

  export function open() {
    if (!entry?.isConnected || document.querySelector('dialog:modal')) return
    const alreadyOpen = full
    full = true
    popup.hidePopover()
    if (alreadyOpen) return
    flushSync()
    search?.focus({ preventScroll: true })
  }

  function close() {
    if (!full) return
    const active = document.activeElement
    const restore = active === document.body || active?.closest('#download-center')
    full = false
    flushSync()
    if (restore && entry?.isConnected && document.activeElement === document.body) entry.focus({ preventScroll: true })
  }

  function headerLink(event: MouseEvent) {
    if (full && event.target instanceof Element && event.target.closest('header a')) close()
  }

  function ownKeys(event: KeyboardEvent) {
    // Let native search, selection and Tab work without invoking workbench shortcuts.
    if (event.target instanceof Element && event.target.closest('#download-center, #download-popover')) event.stopPropagation()
  }
</script>

<svelte:document onclickcapture={headerLink} onkeydown={ownKeys} />

<section bind:this={popup} id="download-popover" popover="auto" role="dialog"
  aria-label={t('downloads.recent')} onbeforetoggle={beforeToggle}>
  <div class="download-popover-head">
    <strong>{t('downloads.title')}</strong><span>{t('downloads.recentHint')}</span>
  </div>
  {#if expanded}
    <DownloadRows list={list.state === 'ready' ? { state: 'ready', rows: list.rows.slice(0, 4) } : list} />
  {/if}
  <a class="download-center-link" href="#downloads" onclick={event => { event.preventDefault(); open() }}>{t('settings.updates.download')} →</a>
</section>

{#if full}
  <section id="download-center" aria-label={t('header.downloadCenter')}>
    <div class="download-center-head">
      <div>
        <small>{t('downloads.kicker')}</small>
        <h1>{t('header.downloadCenter')}</h1>
        {#if list.state === 'ready'}<p data-count>{t('downloads.total', { count: list.rows.length })}</p>{/if}
      </div>
      <button type="button" onclick={close}>{t('downloads.back')}</button>
    </div>
    <div class="download-tools">
      <input bind:this={search} type="search" placeholder={t('downloads.search')} aria-label={t('downloads.search')} bind:value={query} />
      <select aria-label={t('downloads.filter')} bind:value={filter}>
        <option value="all">{t('downloads.all')}</option>
        <option value="active">{t('downloads.active')}</option>
        <option value="finished">{t('downloads.finished')}</option>
      </select>
    </div>
    <p class="download-hint">{t('downloads.hint')}</p>
    <DownloadRows list={filtered} narrowed={filter !== 'all' || query !== ''} />
  </section>
{/if}

<style>
  #download-center {
    position: fixed; inset: 68px 0 0; z-index: 130; overflow: auto;
    padding: 32px max(24px, calc((100vw - 1050px) / 2));
    background: var(--bg); color: var(--text);
  }
  .download-center-head, .download-popover-head {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
  }
  .download-center-head small { color: var(--accent); letter-spacing: 2px; font-size: 10px; }
  .download-center-head h1 { font-size: 26px; overflow-wrap: anywhere; }
  .download-center-head p { margin: 4px 0 0; color: var(--muted); }
  .download-tools { display: flex; gap: 8px; margin-top: 20px; }
  .download-tools input, .download-tools select {
    box-sizing: border-box; background: var(--bg); color: var(--text);
    border: 1px solid var(--line); padding: 9px 10px;
  }
  .download-tools input { min-width: 120px; flex: 1; }
  .download-tools select { min-width: 0; max-width: 180px; }
  .download-tools input:focus, .download-tools select:focus-visible { outline: 1px solid var(--accent); }
  .download-hint { color: var(--muted); font-size: 11px; }
  #download-center :global(.download-list) { border: 1px solid var(--line); }
  #download-popover {
    position: fixed; inset: auto; margin: 0; padding: 0; width: min(380px, calc(100vw - 24px));
    max-height: calc(100vh - 80px); overflow: auto; box-sizing: border-box;
    border: 1px solid var(--line); background: var(--panel); color: var(--text);
  }
  .download-popover-head { padding: 12px 16px; border-bottom: 1px solid var(--line); }
  .download-popover-head span { font-size: 11px; color: var(--muted); }
  .download-center-link { display: block; border-top: 1px solid var(--line); padding: 12px 16px; color: var(--accent); text-decoration: none; }
  .download-center-link:hover { background: var(--row); }
</style>
