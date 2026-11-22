<script lang="ts">
  import type { EffectDeclaration, AttributeReference } from '../engine/catalog-contract'
  import { language, t } from '../settings/language.svelte'
  let { effects }: { effects: EffectDeclaration[] } = $props()
  const reference = (value: AttributeReference | null) => value === null ? t('catalog.metadataUnavailable')
    : language.official(value.info?.displayName) ?? t('catalog.attributeIdentity', { id: value.attributeId })
</script>
<p class="profile-note">{t('catalog.staticDeclarations')}</p>
{#if !effects.length}<p class="profile-note">{t('catalog.noDeclarations')}</p>{/if}
{#each effects as effect}
  <details data-effect-id={effect.effectId}>
    <summary>{effect.name}</summary>
    <dl>
      <dt>{t('catalog.effectIdentity')}</dt><dd>{effect.effectId}</dd>
      <dt>{t('catalog.durationAttribute')}</dt><dd>{reference(effect.durationAttribute)}</dd>
      <dt>{t('catalog.dischargeAttribute')}</dt><dd>{reference(effect.dischargeAttribute)}</dd>
      <dt>{t('catalog.rangeAttribute')}</dt><dd>{reference(effect.rangeAttribute)}</dd>
    </dl>
    {#each effect.modifiers as modifier}
      <div class="modifier" data-declaration-index={modifier.declarationIndex}>
        <p>{modifier.func} · {modifier.domain}</p>
        <dl><dt>{t('catalog.operation')}</dt><dd>{modifier.operation === null ? t('catalog.metadataUnavailable') : modifier.operation}</dd>
          <dt>{t('catalog.modifiedAttribute')}</dt><dd>{reference(modifier.modifiedAttribute)}</dd>
          <dt>{t('catalog.modifyingAttribute')}</dt><dd>{reference(modifier.modifyingAttribute)}</dd></dl>
      </div>
    {/each}
  </details>
{/each}
<style>
  details { margin-top: 10px; border-bottom: 1px solid var(--line); font-size: 11px; }
  summary { padding: 8px 0; cursor: pointer; overflow-wrap: anywhere; }
  dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 6px 12px; }
  dt { color: var(--muted); }
  dd { margin: 0; }
  dt, dd, p { overflow-wrap: anywhere; }
  .modifier { padding-left: 12px; border-left: 1px solid var(--line); }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
</style>
