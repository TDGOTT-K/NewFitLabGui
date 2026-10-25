<script lang="ts">
  import { language, renderMessage, t } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import { workbench } from '../../workbench/store.svelte'
  const preview = $derived(workbench.equipmentPreview.current)
  const rackLabels = {
    high: { key: 'slots.high', params: {} } satisfies Message,
    med: { key: 'slots.med', params: {} } satisfies Message,
    low: { key: 'slots.low', params: {} } satisfies Message,
    rig: { key: 'slots.rig', params: {} } satisfies Message,
    sub: { key: 'slots.sub', params: {} } satisfies Message,
  }
  const errors = $derived(preview?.evaluation?.result?.issues.filter(issue => issue.severity === 'error') ?? [])
</script>

{#if preview && preview.phase !== 'queued'}
  <div class="fit-install-preview" role="status">
    <b>{#if preview.target && 'rack' in preview.target}{t('slots.slotLabel', { rack: renderMessage(rackLabels[preview.target.rack]), index: preview.target.index + 1 })}{' · '}{preview.previousItem ? language.item(preview.previousItem) : preview.previousTypeId ? t('catalog.itemUnavailable', { typeId: preview.previousTypeId }) : t('slots.empty')}{' → '}{/if}{preview.item ? language.item(preview.item) : t('catalog.itemUnavailable', { typeId: preview.typeId })}</b>
    {#if errors.length}{#each errors as issue}<small>{t('fit.issue', { severity: t('fit.error'), path: issue.path ?? 'ship', code: issue.code, message: issue.message })}</small>{/each}
    {:else}<small>{preview.phase === 'waiting' ? t('equipmentPreview.waiting') : preview.phase === 'calculating' ? t('equipmentPreview.calculating')
        : preview.phase === 'unavailable' ? t('equipmentPreview.unavailable')
        : preview.source === 'drag' ? t('equipmentPreview.dragHint') : t('equipmentPreview.hoverHint')}</small>{/if}
  </div>
{/if}

<style>
  /* Active old style.css:452–454. This is an overlay, never a layout replacement. */
  .fit-install-preview { position: absolute; right: 0; top: calc(100% + 5px); z-index: 110; width: 360px; max-width: calc(100vw - 24px); padding: 8px 12px; background: var(--panel); border: 1px solid var(--hot); box-shadow: 0 4px 18px var(--preview-shadow); color: var(--hot); font-size: 11px; line-height: 1.5; pointer-events: none; }
  b { display: block; font-weight: 500; overflow-wrap: anywhere; }
  small { display: block; color: var(--muted); font-size: 10px; margin-top: 3px; }
</style>
