<script lang="ts">
  import { language, t } from '../settings/language.svelte'
  import { observeDownloads, type RecentDownloadSource, type RecentDownloads as DownloadView } from './recent-downloads'

  // No GUI file exporter or admitted desktop download source is available yet.
  let { source }: { source?: RecentDownloadSource } = $props()
  const popupId = $props.id()
  let popup: HTMLElement
  let entry: HTMLButtonElement
  let expanded = $state(false)
  let view = $state.raw<DownloadView>({ state: 'unavailable' })
  const active = $derived(view.state === 'ready' ? view.active : undefined)

  $effect(() => {
    if (!source) {
      view = { state: 'unavailable' }
      return
    }
    return observeDownloads(source, snapshot => {
      if (entry?.isConnected && popup?.isConnected) view = snapshot
    })
  })

  function position(event: MouseEvent) {
    if (!entry?.isConnected || !popup?.isConnected || entry.popoverTargetElement !== popup || document.querySelector(':modal')) {
      event.preventDefault()
      return
    }
    const rect = entry.getBoundingClientRect()
    popup.style.right = Math.max(12, innerWidth - rect.right) + 'px'
    popup.style.top = rect.bottom + 12 + 'px'
  }

  const dateOptions = {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  } as const

  function sizeText(size?: number) {
    if (size == null || !Number.isFinite(size) || size < 0) return t('header.downloads.unknownSize')
    const mb = size >= 1048576
    const value = language.number(size / (mb ? 1048576 : 1024), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    return mb ? t('header.downloads.megabytes', { size: value }) : t('header.downloads.kilobytes', { size: value })
  }

  const labels = {
    handed: () => t('header.downloads.handed'),
    completed: () => t('header.downloads.completed'),
    downloading: () => t('header.downloads.downloading'),
    paused: () => t('header.downloads.paused'),
    interrupted: () => t('header.downloads.interrupted'),
    cancelled: () => t('header.downloads.cancelled'),
    error: () => t('header.downloads.error'),
    checking: () => t('header.downloads.checking'),
    available: () => t('header.downloads.available'),
    downloaded: () => t('header.downloads.downloaded'),
    preparing: () => t('header.downloads.preparing'),
    installing: () => t('header.downloads.installing'),
    blocked: () => t('header.downloads.blocked'),
  }
</script>

<button bind:this={entry} class="download-entry" type="button" aria-haspopup="dialog" aria-expanded={expanded}
  aria-label={t('header.downloadCenter')} data-active={active == null ? undefined : String(active > 0)}
  title={active ? t('header.downloads.active', { count: active }) : t('header.downloadCenter')}
  popovertarget={popupId} popovertargetaction="toggle" onclick={position}>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" /></svg>
</button>
<section bind:this={popup} class="download-popover" id={popupId} popover="auto" role="dialog"
  aria-label={t('header.downloads.recent')} ontoggle={event => expanded = event.currentTarget.matches(':popover-open')}>
  <div class="download-popover-head">
    <strong>{t('header.downloads.heading')}</strong>
    <span>{t('header.downloads.subtitle')}</span>
  </div>
  <div class="download-list">
    {#if view.state === 'ready' && view.recent.length}
      {#each view.recent as row (row.id)}
        {@const percent = typeof row.percent === 'number' && row.percent >= 0 && row.percent <= 100 ? row.percent : undefined}
        <article class="download-card">
          <span class="download-file-icon" aria-hidden="true">{row.kind === 'update' ? '↻' : '↓'}</span>
          <div class="download-content">
            <strong translate="no">{row.name}</strong>
            <p class="download-detail">
              {labels[row.status]()} · {sizeText(row.size)}
              {#if row.error} · <span translate="no">{row.error}</span>{/if}
              {#if row.status === 'downloading' && percent != null} · {language.number(percent, { maximumFractionDigits: 0 })}%{/if}
            </p>
            {#if row.notes?.length}
              <details>
                <summary>{t('header.downloads.notes')}</summary>
                {#each row.notes as note}<p translate="no">{note}</p>{/each}
              </details>
            {/if}
            {#if row.status === 'downloading'}
              {#if percent != null}
                <progress max="100" value={percent} aria-label={row.name}></progress>
              {:else}
                <progress max="100" aria-label={row.name}></progress>
              {/if}
            {/if}
            <small>{language.date(row.time, dateOptions)}</small>
          </div>
        </article>
      {/each}
    {:else}
      <div class="download-empty" role="status">
        {#if view.state === 'ready'}{t('header.downloads.empty')}
        {:else if view.state === 'pending'}{t('header.downloads.loading')}
        {:else if view.state === 'error'}{t('header.downloads.loadError')}
        {:else}{t('header.downloads.unavailable')}{/if}
      </div>
    {/if}
  </div>
  <!-- #downloads falls back to Library. Only the full-center owner can enable this destination. -->
  <button type="button" class="download-center-link" disabled>
    {t('settings.updates.download')} → <span>{t('settings.unavailable')}</span>
  </button>
</section>

<style>
  .download-entry, .download-popover { -webkit-app-region: no-drag; }
  .download-entry {
    position: relative;
    display: block;
    width: 38px;
    height: 34px;
    padding: 7px;
    line-height: 0;
    border-color: transparent;
  }
  .download-entry svg { width: 20px; height: 20px; }
  .download-entry:hover, .download-entry[aria-expanded="true"] {
    background: var(--panel);
    border-color: var(--line);
    color: var(--accent);
  }
  .download-entry[data-active="true"]::after {
    content: '';
    position: absolute;
    top: 5px;
    right: 6px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .download-popover {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    box-sizing: border-box;
    width: min(390px, 100vw - 24px);
    max-height: 70vh;
    overflow: auto;
    overflow-wrap: anywhere;
    color: var(--text);
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    box-shadow: 0 14px 50px var(--shadow);
  }
  .download-popover-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 17px 18px;
    border-bottom: 1px solid var(--line);
  }
  .download-popover-head strong { font-size: 16px; }
  .download-popover-head span, .download-detail, summary { font-size: 12px; color: var(--muted); }
  .download-card { display: flex; gap: 12px; padding: 18px; }
  .download-card + .download-card { border-top: 1px solid var(--line); }
  .download-file-icon { font-size: 20px; color: var(--accent); }
  .download-content { min-width: 0; flex: 1; }
  .download-content p { margin: 4px 0; }
  .download-content small, .download-center-link span { color: var(--muted); }
  summary { cursor: pointer; padding: 7px 6px; user-select: none; }
  summary:hover { color: var(--text); background: var(--row); }
  progress { display: block; height: 4px; width: 100%; margin: 8px 0; accent-color: var(--accent); }
  progress[value] { appearance: none; border: 0; background: var(--line); }
  progress[value]::-webkit-progress-bar { background: var(--line); }
  progress[value]::-webkit-progress-value { background: var(--accent); transition: width .2s; }
  .download-empty { padding: 48px 18px; text-align: center; color: var(--muted); }
  .download-center-link:disabled {
    display: block;
    width: 100%;
    padding: 15px;
    border: 0;
    border-top: 1px solid var(--line);
    background: transparent;
    color: var(--accent);
    opacity: 1;
  }
</style>
