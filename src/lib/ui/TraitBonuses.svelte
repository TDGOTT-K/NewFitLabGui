<script lang="ts">
  import type { TraitBonus } from '../engine/catalog-contract'
  import type { HostNames } from '../catalog/metadata'
  import { language, t } from '../settings/language.svelte'
  let { bonuses }: { bonuses: TraitBonus[] | null } = $props()
</script>
{#if bonuses === null}<p class="profile-note">{t('catalog.metadataUnavailable')}</p>
{:else if !bonuses.length}<p class="profile-note">{t('catalog.noDeclarations')}</p>
{:else}
  <ul>
    {#each bonuses as bonus}
      <li class="trait-bonus" data-declaration-index={bonus.declarationIndex} data-positive={bonus.isPositive}>
        {#if bonus.bonus !== null}<b>{t('fit.value', { value: language.number(bonus.bonus, { maximumSignificantDigits: 21 }),
          unit: language.official(bonus.unit?.displayName) ?? t('catalog.metadataUnavailable') })}</b> {/if}
        <span>{bonus.bonusText === null ? t('catalog.metadataUnavailable') : language.official(bonus.bonusText as HostNames) ?? t('catalog.metadataUnavailable')}</span>
      </li>
    {/each}
  </ul>
{/if}
<style>
  ul { list-style: none; padding: 0; margin: 0; }
  .trait-bonus { padding: 7px 10px; margin: 4px 0; background: var(--row); line-height: 1.65; font-size: 12px; border-left: 2px solid var(--line); overflow-wrap: anywhere; }
  .trait-bonus span { white-space: pre-line; }
  .trait-bonus b { color: var(--accent); font-variant-numeric: tabular-nums; }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
</style>
