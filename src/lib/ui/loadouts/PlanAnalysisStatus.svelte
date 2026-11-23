<script lang="ts">
  import { t } from '../../settings/language.svelte'
  import type { EngineClient } from '../../engine/client'
  import { makePlanAnalysisRequest } from '../../engine/plan-analysis'
  import { observePlanAnalysis, type PlanAnalysisObservation } from '../../loadouts/analysis-observation'
  import type { LoadoutPlan } from '../../loadouts/model'

  let { draft, engine, active }: { draft: LoadoutPlan | null; engine: EngineClient; active: boolean } = $props()
  type Context = { draft: LoadoutPlan; engine: EngineClient }
  let observation = $state.raw<{ owner: Context; state: PlanAnalysisObservation } | null>(null)
  const context: Context | null = $derived(active && draft ? { draft: $state.snapshot(draft), engine } : null)
  const request = $derived(context?.draft.pilot
    ? makePlanAnalysisRequest(context.draft.items, context.draft.pilot.untrained ? 'untrained' : 'profile', context.draft.pilot.profile)
    : null)
  const analysisState = $derived(observation && observation.owner === context ? observation.state : null)
  const result = $derived(analysisState?.phase === 'ready' ? analysisState.result : null)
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

  $effect(() => {
    const owner = context
    const input = request
    if (!owner || !input) {
      observation = null
      return
    }
    return observePlanAnalysis(owner.engine, input, () => context === owner, state => { observation = { owner, state } })
  })
</script>

{#if context}
  <section class="plan-analysis" aria-label={t('loadouts.analysis')}>
    <div class="analysis-status" role="status" aria-atomic="true">
      {#if !context.draft.pilot}
        <strong>{t('loadouts.analysisNeedsPilot')}</strong>
      {:else if !request}
        <strong>{t('loadouts.analysisUnsupported')}</strong>
      {:else if analysisState?.phase === 'unavailable' || result?.coverage.status === 'unavailable'}
        <strong>{t('loadouts.analysisUnavailable')}</strong>
      {:else if analysisState?.phase === 'error'}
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
    {#if result && context.draft.pilot}
      <p class="analysis-scope">
        {result.pilot.mode === 'untrained'
          ? t('loadouts.analysisUntrainedScope', { version: result.engineVersion })
          : t('loadouts.analysisPilotScope', { version: result.engineVersion, name: context.draft.pilot.name })}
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
{/if}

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
