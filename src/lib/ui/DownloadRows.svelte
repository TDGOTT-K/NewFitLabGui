<script lang="ts">
  import type { DownloadList } from '../providers/downloads'
  import { language, t } from '../settings/language.svelte'

  let { list, narrowed = false }: { list: DownloadList; narrowed?: boolean } = $props()

  const labels = $derived(new Map([
    ['handed', t('downloads.handed')], ['completed', t('downloads.completed')],
    ['downloading', t('downloads.downloading')], ['paused', t('downloads.paused')],
    ['interrupted', t('downloads.interrupted')], ['cancelled', t('downloads.cancelled')],
    ['error', t('downloads.error')], ['checking', t('downloads.checking')],
    ['available', t('downloads.available')], ['downloaded', t('downloads.downloaded')],
    ['preparing', t('downloads.preparing')], ['installing', t('downloads.installing')],
    ['blocked', t('downloads.blocked')],
  ]))

  function timestamp(time: number) {
    return language.date(time, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })
  }

  function bytes(size?: number) {
    if (size === undefined) return t('downloads.unknownSize')
    const value = language.number(size / (size >= 1048576 ? 1048576 : 1024),
      { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })
    return size >= 1048576 ? t('downloads.megabytes', { value }) : t('downloads.kilobytes', { value })
  }
</script>

<div class="download-list">
  {#if list.state !== 'ready'}
    <div class="download-empty" role="status">
      {list.state === 'pending' ? t('downloads.pending') : list.state === 'failed' ? t('downloads.failed') : t('downloads.unavailable')}
    </div>
  {:else}
    {#each list.rows as row (row.id)}
      <article class="download-card">
        <span class="download-file-icon" aria-hidden="true">{row.kind === 'update' ? '↻' : '↓'}</span>
        <div class="download-content">
          <strong translate="no">{row.name}</strong>
          <p class="download-detail">{labels.get(row.status) ?? row.status} · {bytes(row.size)}{#if row.error} · {row.error}{/if}{#if row.status === 'downloading' && row.percent !== undefined} · {row.percent.toFixed(0)}%{/if}</p>
          {#if row.path}<p class="download-detail" translate="no">{row.path}</p>{/if}
          {#if row.notes?.length}
            <details>
              <summary>{t('downloads.notes')}</summary>
              {#each row.notes as note}<p translate="no">{note}</p>{/each}
            </details>
          {/if}
          {#if row.status === 'downloading'}
            {#if row.percent === undefined}
              <progress max="100" aria-label={row.name}></progress>
            {:else}
              <progress max="100" value={row.percent} aria-label={row.name}></progress>
            {/if}
          {/if}
          {#if row.time !== undefined}
            <small>{timestamp(row.time)}</small>
          {/if}
        </div>
      </article>
    {:else}
      <div class="download-empty" role="status">{narrowed ? t('downloads.noMatch') : t('downloads.empty')}</div>
    {/each}
  {/if}
</div>

<style>
  .download-list { background: var(--panel); }
  .download-card { display: flex; gap: 12px; padding: 14px 16px; }
  .download-card + .download-card { border-top: 1px solid var(--line); }
  .download-file-icon { color: var(--accent); font-size: 20px; }
  .download-content { min-width: 0; flex: 1; overflow-wrap: anywhere; }
  .download-detail { font-size: 12px; margin: 4px 0; color: var(--muted); }
  .download-content small { color: var(--muted); }
  .download-empty { padding: 24px; color: var(--muted); text-align: center; }
  summary { cursor: pointer; padding: 7px 6px; color: var(--muted); font-size: 12px; user-select: none; }
  summary:hover { color: var(--text); background: var(--row); }
  progress { display: block; width: 100%; height: 4px; appearance: none; border: 0; background: var(--line); }
  progress::-webkit-progress-bar { background: var(--line); }
  progress::-webkit-progress-value { background: var(--accent); transition: width .2s; }
</style>
