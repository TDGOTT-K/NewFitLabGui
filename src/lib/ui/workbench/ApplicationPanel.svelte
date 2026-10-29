<script lang="ts">
  import { onDestroy } from 'svelte'
  import { language, renderMessage, t } from '../../settings/language.svelte'
  import { workbench } from '../../workbench/store.svelte'
  import type { TargetProfile } from '../../workbench/derived.svelte'
  const readings = $derived(workbench.derived.application)
  const turret = $derived(readings.turret.value)
  const missile = $derived(readings.missile.value)
  const selected = $derived(workbench.selectedTarget && 'rack' in workbench.selectedTarget
    ? `${workbench.selectedTarget.rack}:${workbench.selectedTarget.index}` : null)
  // Empty fields are genuinely unspecified; do not prefill a guessed target.
  let signature = $state<number>(), range = $state<number>(), angular = $state<number>(), speed = $state<number>()
  let invalid = $state(false)
  // Recalculation, fit replacement and navigation can destroy these local fields.
  // Retire their applied target and pending publications in the same lifetime.
  onDestroy(() => workbench.clearApplicationTarget())
  function apply() {
    const target = { signatureRadiusMeters: signature, rangeMeters: range,
      angularSpeedRadPerSecond: angular, speedMetersPerSecond: speed }
    invalid = ![signature, range, angular, speed].every(value => typeof value === 'number' && Number.isFinite(value)) ||
      !(signature! > 0) || range! < 0 || angular! < 0 || speed! < 0
    if (!invalid) workbench.applicationTarget = target as TargetProfile
  }
  const number = (value: number | null | undefined) => value == null ? t('fit.unavailable')
    : t('fit.value', { value: language.number(value, { maximumFractionDigits: 2 }), unit: 'HP/s' })
</script>

<section id="damage-application" aria-label={t('derived.application')}>
  <div class="panel-title">{t('derived.application')}</div>
  <div class="stat-block">
    <p class="profile-note">{t('derived.selectModule')}</p>
    {#if selected}<p class="profile-note" data-application-source>{selected}</p>{/if}
    <form oninput={() => { workbench.clearApplicationTarget(); invalid = false }} onsubmit={event => { event.preventDefault(); apply() }}>
      <label>{t('derived.signature')}<input name="signatureRadiusMeters" type="number" min="0" step="any" required bind:value={signature} /></label>
      <label>{t('derived.range')}<input name="rangeMeters" type="number" min="0" step="any" required bind:value={range} /></label>
      <label>{t('derived.angular')}<input name="angularSpeedRadPerSecond" type="number" min="0" step="any" required bind:value={angular} /></label>
      <label>{t('derived.speed')}<input name="speedMetersPerSecond" type="number" min="0" step="any" required bind:value={speed} /></label>
      <div class="actions"><button type="submit">{t('derived.applyTarget')}</button><button type="button" onclick={() => {
        workbench.clearApplicationTarget(); invalid = false
      }}>{t('derived.clearTarget')}</button></div>
      {#if invalid}<p role="alert" class="profile-note">{t('derived.targetInvalid')}</p>{/if}
    </form>
    {#if workbench.equipmentPreview.current}
      <p class="profile-note">{t('derived.previewUnavailable')}</p>
    {:else}
      <div class="stat-row"><span>{t('derived.turret')}</span><output data-derived="turret-application" data-value={turret?.expectedHpPerSecond?.total}>
        {readings.turret.status === 'pending' ? t('inspector.calculating') : number(turret?.expectedHpPerSecond?.total)}</output></div>
      <div class="stat-row"><span>{t('derived.missile')}</span><output data-derived="missile-application" data-value={missile?.values?.appliedDamagePerSecond}>
        {readings.missile.status === 'pending' ? t('inspector.calculating') : number(missile?.values?.appliedDamagePerSecond)}</output></div>
      {#if turret}<p class="profile-note" data-application-status="turret">{turret.unavailableReason ? `${turret.status} · ${turret.unavailableReason}` : turret.status}</p>{/if}
      {#if missile}<p class="profile-note" data-application-status="missile" data-source-admitted={missile.source !== null}
        data-source-path={missile.source?.modulePath}>{missile.reason ? `${missile.status} · ${missile.reason}` : missile.status}</p>{/if}
      {#each [readings.turret, readings.missile] as reading}
        {#if 'error' in reading && reading.error}<p class="profile-note" role="status">{renderMessage(reading.error)}</p>{/if}
      {/each}
      {#each [...(turret?.issues ?? []), ...(missile?.issues ?? [])] as issue}
        <p class="profile-note">{t('fit.issue', { severity: issue.severity === 'error' ? t('fit.error') : t('fit.warning'), path: issue.path ?? 'ship', code: issue.code, message: issue.message })}</p>
      {/each}
    {/if}
    <p class="profile-note">{t('derived.applicationBoundary')}</p>
  </div>
</section>

<style>
  .panel-title { padding: 13px 16px; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  .stat-block { padding: 8px 16px 12px; }
  form { display: grid; gap: 8px; }
  label { display: grid; grid-template-columns: minmax(0, 1fr) minmax(64px, 96px); gap: 8px; align-items: center; font-size: 11px; overflow-wrap: anywhere; }
  input { width: 100%; min-width: 0; padding: 5px; border: 1px solid var(--line); background: var(--bg); color: var(--text); }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; }
  button { min-width: 0; white-space: normal; overflow-wrap: anywhere; padding: 5px 8px; font-size: 11px; }
  .stat-row { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; margin: 7px 0; }
  .stat-row span, output { min-width: 0; overflow-wrap: anywhere; }
  output { text-align: right; font-variant-numeric: tabular-nums; }
  .profile-note { color: var(--muted); font-size: 10px; line-height: 1.7; overflow-wrap: anywhere; }
</style>
