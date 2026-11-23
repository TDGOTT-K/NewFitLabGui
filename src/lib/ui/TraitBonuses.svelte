<script lang="ts">
  import type { TraitBonus } from '../engine/catalog-contract'
  import type { HostNames } from '../catalog/metadata'
  import { language, t } from '../settings/language.svelte'
  let { bonuses }: { bonuses: TraitBonus[] | null } = $props()
</script>
{#if bonuses === null}<p class="profile-note">{t('catalog.metadataUnavailable')}</p>
{:else if !bonuses.length}<p class="profile-note">{t('catalog.noDeclarations')}</p>
{:else}
  {#each bonuses as bonus}
    <div class="trait-bonus" data-declaration-index={bonus.declarationIndex} data-positive={bonus.isPositive}>
      <span>{bonus.bonusText === null ? t('catalog.metadataUnavailable') : language.official(bonus.bonusText as HostNames) ?? t('catalog.metadataUnavailable')}</span>
      {#if bonus.bonus !== null}<b>{t('fit.value', { value: language.number(bonus.bonus, { maximumSignificantDigits: 21 }),
        unit: language.official(bonus.unit?.displayName) ?? t('catalog.metadataUnavailable') })}</b>{/if}
    </div>
  {/each}
{/if}
<style>
  .trait-bonus { display: flex; justify-content: space-between; gap: 18px; padding: 10px 4px; border-bottom: 1px solid var(--line); font-size: 12px; }
  .trait-bonus span { min-width: 0; overflow-wrap: anywhere; white-space: pre-line; }
  .trait-bonus b { min-width: 0; overflow-wrap: anywhere; font-weight: 500; font-variant-numeric: tabular-nums; }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
</style>
