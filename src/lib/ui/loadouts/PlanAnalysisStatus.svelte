<script lang="ts">
  import { t } from '../../settings/language.svelte'
  import type { EngineClient } from '../../engine/client'
  import { makePlanAnalysisRequest } from '../../engine/plan-analysis'
  import type { SkillProfile } from '../../engine/types'
  import { observePlanAnalysis, type PlanAnalysisObservation } from '../../loadouts/analysis-observation'
  import type { LoadoutPlan } from '../../loadouts/model'

  type Draft = Pick<LoadoutPlan, 'id' | 'name' | 'items'> & {
    pilot?: { name: string; profile: SkillProfile; untrained?: true }
  }
  let { draft, engine, active }: { draft: Draft | null; engine: EngineClient; active: boolean } = $props()
  const context = $derived(active && draft ? { draft: $state.snapshot(draft), engine } : null)
  const request = $derived(context?.draft.pilot
    ? makePlanAnalysisRequest(context.draft.items, context.draft.pilot.untrained ? 'untrained' : 'profile', context.draft.pilot.profile)
    : null)
  let observation = $state.raw<{ owner: NonNullable<typeof context>; state: PlanAnalysisObservation } | null>(null)
  const state = $derived(observation?.owner === context ? observation.state : null)
  const result = $derived(state?.phase === 'ready' ? state.result : null)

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
      {:else if state?.phase === 'unavailable' || result?.coverage.status === 'unavailable'}
        <strong>{t('loadouts.analysisUnavailable')}</strong>
      {:else if state?.phase === 'error'}
        <strong>{t('loadouts.analysisError')}</strong>
      {:else if !result}
        <strong>{t('loadouts.analysisQuerying')}</strong>
      {:else if result.coverage.status === 'partial'}
        <strong>{t('loadouts.analysisPartial', { evaluated: result.coverage.evaluatedSlots, requested: result.coverage.requestedSlots })}</strong>
      {:else if result.prerequisiteStatus === 'satisfied'}
        <strong>{t('loadouts.analysisPrerequisitesMet')}</strong>
      {:else if result.prerequisiteStatus === 'unsatisfied'}
        <strong>{t('loadouts.analysisPrerequisitesUnmet')}</strong>
      {:else}
        <strong>{t('loadouts.analysisPrerequisitesUnknown')}</strong>
      {/if}
      {#if result?.coverage.status === 'partial' && result.prerequisiteStatus === 'unsatisfied'}
        <span>{t('loadouts.analysisPrerequisitesUnmet')}</span>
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
