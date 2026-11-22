<script lang="ts">
  import { language, renderMessage, t } from '../../settings/language.svelte'
  import { workbench } from '../../workbench/store.svelte'
  const readings = $derived(workbench.derived.capacitor)
  const usage = $derived(readings.usage.value)
  const average = $derived(readings.average.value)
  const discrete = $derived(readings.discrete.value)
  const rateUnit = 'GJ/s'
  const number = (value: number | null | undefined, unit: string) => value == null ? t('fit.unavailable')
    : t('fit.value', { value: language.number(value, { maximumFractionDigits: 2 }), unit })
</script>

<section id="capacitor-derived" aria-label={t('derived.capacitor')}>
  <div class="panel-title"><span>{t('derived.capacitor')}</span></div>
  {#if workbench.equipmentPreview.current}
    <p class="profile-note">{t('derived.previewUnavailable')}</p>
  {:else}
    <div class="stat-block">
      <div class="stat-row"><span>{t('derived.usage')}</span><output data-derived="usage" data-value={usage?.totalOwnUsageGjPerSecond}>
        {readings.usage.status === 'pending' ? t('inspector.calculating') : number(usage?.totalOwnUsageGjPerSecond, rateUnit)}</output></div>
      {#if usage && !usage.complete}
        <div class="stat-row"><span>{t('derived.subtotal')}</span><output data-derived="known-usage">{number(usage.knownOwnUsageSubtotalGjPerSecond, rateUnit)}</output></div>
      {/if}
      <div class="stat-row"><span>{t('derived.peak')}</span><output data-derived="peak">{number(average?.peakRechargeGjPerSecond, rateUnit)}</output></div>
      <div class="stat-row"><span>{t('derived.average')}</span><output data-derived="average">
        {#if readings.average.status === 'pending'}{t('inspector.calculating')}
        {:else if average?.stableFromFullInAverageModel === true && average.stableFraction !== null}
          {t('derived.averageStable', { value: language.number(average.stableFraction, { style: 'percent', maximumFractionDigits: 2 }) })}
        {:else if average?.stableFromFullInAverageModel === false}{t('derived.averageUnstable')}
        {:else}{t('fit.unavailable')}{/if}</output></div>
      <div class="stat-row"><span>{t('derived.discrete')}</span><output data-derived="discrete">
        {#if readings.discrete.status === 'pending'}{t('inspector.calculating')}
        {:else if discrete?.outcome.modelStable === true && discrete.outcome.modelStablePercent !== null}
          {t('derived.discreteStable', { value: language.number(discrete.outcome.modelStablePercent, { maximumFractionDigits: 2 }) })}
        {:else if discrete?.outcome.modelStable === false && discrete.outcome.depletionTimeSeconds !== null}
          {t('derived.discreteFailure', { seconds: language.number(discrete.outcome.depletionTimeSeconds, { maximumFractionDigits: 2 }) })}
        {:else}{t('fit.unavailable')}{/if}</output></div>
      {#if discrete}<p class="profile-note" data-derived="termination">{discrete.outcome.termination}</p>{/if}
      {#each [readings.usage, readings.average, readings.discrete] as reading}
        {#if 'error' in reading && reading.error}<p class="profile-note" role="status">{renderMessage(reading.error)}</p>{/if}
      {/each}
      {#each usage?.modules ?? [] as module}
        <div class="stat-row" data-cap-module={module.path}><span>{module.path}</span><output>{number(module.ownUsageGjPerSecond, rateUnit)}</output></div>
        {#if module.unavailableReason}<p class="profile-note">{module.unavailableReason}</p>{/if}
      {/each}
      {#each [...(usage?.unavailableReasons ?? []), ...(average?.unavailableReasons.map(reason => reason.reason) ?? []), ...(discrete?.unavailableReasons ?? [])] as reason}
        <p class="profile-note" role="status">{reason}</p>
      {/each}
      {#each [...(usage?.issues ?? []), ...(average?.usage.issues ?? []), ...(discrete?.issues ?? [])] as issue}
        <p class="profile-note">{t('fit.issue', { severity: issue.severity === 'error' ? t('fit.error') : t('fit.warning'), path: issue.path ?? 'ship', code: issue.code, message: issue.message })}</p>
      {/each}
      <p class="profile-note">{t('derived.capBoundary')}</p>
      <p class="profile-note" data-derived="curve-unavailable">{t('derived.curvePending')}</p>
    </div>
  {/if}
</section>

<style>
  .panel-title { padding: 13px 16px; display: flex; gap: 10px; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  .stat-block { padding: 8px 16px 12px; }
  .stat-row { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; margin: 7px 0; }
  .stat-row span, output { min-width: 0; overflow-wrap: anywhere; }
  output { text-align: right; font-variant-numeric: tabular-nums; }
  .profile-note { color: var(--muted); font-size: 10px; line-height: 1.7; overflow-wrap: anywhere; }
</style>
