<script lang="ts">
  import { language, renderMessage, t } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import type { BoosterReceipt, BoosterVerification } from '../../engine/booster-plan-roll'

  let { receipt, hasBoosters, supported, canRoll, hasPilot, canVerify, disabled, phase, notice, onroll, onverify }: {
    receipt?: BoosterReceipt; hasBoosters: boolean; supported: boolean; canRoll: boolean; hasPilot: boolean
    canVerify: boolean; disabled: boolean; phase?: 'roll' | 'verify'
    notice?: { message?: Message; verification?: BoosterVerification } | null
    onroll: () => void; onverify: () => void
  } = $props()
  const replayLabel = $derived.by(() => {
    switch (notice?.verification?.status) {
      case 'verified': return t('loadouts.rollReplayVerified')
      case 'stale': return notice.verification.reason === 'dataMismatch' ? t('loadouts.rollDataChanged') : t('loadouts.rollRulesChanged')
      case 'invalid': return t('loadouts.rollReplayInvalid')
      case 'unsupported': return t('loadouts.rollReplayUnsupported')
    }
  })
  const matchLabel = $derived.by(() => {
    switch (notice?.verification?.currentPlanMatch) {
      case 'matches': return t('loadouts.rollMatches')
      case 'differs': return t('loadouts.rollDiffers')
      case 'notProvided': return t('loadouts.rollMatchUnavailable')
      case 'notChecked': return t('loadouts.rollMatchUnchecked')
    }
  })
</script>

<section class="booster-roll" aria-label={t('loadouts.rollHeading')}>
  <div class="roll-actions">
    <strong>{t('loadouts.rollHeading')}</strong>
    {#if hasBoosters}
      <button type="button" disabled={disabled || !canRoll || !supported} onclick={onroll}>{t('loadouts.rollAll')}</button>
    {/if}
    {#if receipt}
      <button type="button" disabled={disabled || !canVerify} onclick={onverify}>{t('loadouts.rollVerify')}</button>
    {/if}
  </div>
  {#if hasBoosters && (!supported || !hasPilot || !canRoll)}
    <p>{!supported ? t('loadouts.rollUnavailable') : !hasPilot ? t('loadouts.analysisNeedsPilot') : t('loadouts.analysisUnsupported')}</p>
  {/if}
  {#if receipt}
    <details>
      <summary>{t('loadouts.rollReceipt')}</summary>
      <p><code>{receipt.receiptHash}</code></p>
      {#each receipt.payload.doses as dose (dose.item.slot)}
        <p>{t('loadouts.rollDose', {
          slot: dose.item.slot, typeId: language.number(dose.item.typeId, { useGrouping: false }),
          seconds: language.number(dose.durationSeconds, { maximumFractionDigits: 3 }),
        })}</p>
        {#if dose.rolls.length}
          <ul>
            {#each dose.rolls as roll (roll.effectId)}
              <li>{t('loadouts.rollEffect', {
                effectId: language.number(roll.effectId, { useGrouping: false }),
                chance: language.number(roll.probability, { style: 'percent', maximumFractionDigits: 2 }),
              })} · {roll.applied ? t('loadouts.rollEffectApplied') : t('loadouts.rollEffectSkipped')}</li>
            {/each}
          </ul>
        {:else}
          <p>{t('loadouts.effectsEmpty')}</p>
        {/if}
      {/each}
    </details>
    {#if !canVerify}<p>{t('loadouts.rollUnavailable')}</p>{/if}
  {/if}
  <div class="roll-status" role="status" aria-atomic="true">
    {#if phase}<span>{phase === 'roll' ? t('loadouts.rollBusy') : t('loadouts.rollVerifyBusy')}</span>
    {:else if notice?.message}<span>{renderMessage(notice.message)}</span>
    {:else if replayLabel}<span>{replayLabel}</span>{/if}
    {#if matchLabel}<span>{matchLabel}</span>{/if}
  </div>
  <p class="roll-scope">{t('loadouts.rollScope')}</p>
</section>

<style>
  .booster-roll { margin: 10px 0; padding: 8px 10px; border: 1px solid var(--line); background: var(--row); font-size: 12px; }
  .roll-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  p { margin: 4px 0 0; overflow-wrap: anywhere; }
  details { margin-top: 6px; }
  summary { cursor: pointer; }
  ul { margin: 4px 0; padding-inline-start: 18px; }
  .roll-status { display: grid; gap: 2px; }
  .roll-status:not(:empty) { margin-top: 4px; }
  .roll-scope { color: var(--muted); }
</style>
