<script lang="ts">
  import { t } from '../../settings/language.svelte'
  import type { PlanAnalysisObservation } from '../../loadouts/analysis-observation'
  import type { PlanPilotSnapshot } from '../../loadouts/model'

  let { pilot, supported, observation }: {
    pilot: PlanPilotSnapshot | undefined; supported: boolean; observation: PlanAnalysisObservation | null
  } = $props()
  const result = $derived(pilot && observation?.phase === 'ready' ? observation.result : null)
  const prerequisiteLabel = $derived.by(() => {
    if (!result) return null
    if (result.prerequisiteStatus === 'satisfied' && result.coverage.status === 'complete' &&
      result.coverage.requestedSlots === 0 && !result.prerequisites.length)
      return t('loadouts.analysisNoRequirements')
    if (result.prerequisiteStatus === 'unknown') return t('loadouts.analysisPrerequisitesUnknown')
    if (result.prerequisiteStatus === 'unsatisfied') return t('loadouts.analysisPrerequisitesUnmet')
    return result.coverage.status === 'partial'
      ? t('loadouts.analysisEvaluatedRequirementsMet')
      : t('loadouts.analysisPrerequisitesMet')
  })

</script>

  <section class="plan-analysis" aria-label={t('loadouts.analysis')}>
    <div class="analysis-status" role="status" aria-atomic="true">
      {#if !pilot}
        <strong>{t('loadouts.analysisNeedsPilot')}</strong>
      {:else if !supported}
        <strong>{t('loadouts.analysisUnsupported')}</strong>
      {:else if observation?.phase === 'unavailable' || result?.coverage.status === 'unavailable'}
        <strong>{t('loadouts.analysisUnavailable')}</strong>
      {:else if observation?.phase === 'error'}
        <strong>{t('loadouts.analysisError')}</strong>
      {:else if !result}
        <strong>{t('loadouts.analysisQuerying')}</strong>
      {:else if result.coverage.status === 'partial'}
        <strong>{t('loadouts.analysisPartial', { evaluated: result.coverage.evaluatedSlots, requested: result.coverage.requestedSlots })}</strong>
      {:else}
        <strong>{t('loadouts.analysisComplete', { evaluated: result.coverage.evaluatedSlots, requested: result.coverage.requestedSlots })}</strong>
      {/if}
      {#if prerequisiteLabel}
        <span class="analysis-prerequisites">{prerequisiteLabel}</span>
      {/if}
    </div>
    {#if result && pilot}
      <p class="analysis-scope">
        {result.pilot.mode === 'untrained'
          ? t('loadouts.analysisUntrainedScope', { version: result.engineVersion })
          : t('loadouts.analysisPilotScope', { version: result.engineVersion, name: pilot.name })}
      </p>
    {/if}
    <p class="analysis-scope">{t('loadouts.analysisSimulation')}</p>
    {#if result?.issues.length}
      <ul class="analysis-issues" aria-label={t('loadouts.analysisIssues')}>
        {#each result.issues as issue}
          <li class:error={issue.severity === 'error'}><code>{issue.code}</code> {issue.message}</li>
        {/each}
      </ul>
    {/if}
  </section>

<style>
  .plan-analysis {
    min-width: 0;
    margin: 10px 0;
    padding: 8px 10px;
    border: 1px solid var(--line);
    background: var(--row);
    color: var(--text);
    font-size: 12px;
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  .analysis-status { display: grid; gap: 2px; }
  .analysis-scope { color: var(--muted); margin: 4px 0 0; }
  .analysis-issues { margin: 4px 0 0; padding-inline-start: 18px; }
  .analysis-issues .error { color: var(--danger); }
</style>
