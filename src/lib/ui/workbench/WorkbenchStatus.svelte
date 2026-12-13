<script lang="ts">
  import { language, t } from "../../settings/language.svelte"
  import { desktopHost } from '../../engine/host-contract'
  import { workbench, renderWorkbenchNotice } from '../../workbench/store.svelte'

  const evaluation = $derived(workbench.computation.evaluation)
  const result = $derived(evaluation?.result)
  const fixture = import.meta.env.DEV && !desktopHost()
</script>

<footer class="status">
  <span class="dot" aria-hidden="true"></span>
  <span id="message" role="status">{renderWorkbenchNotice(language.current, workbench.message)}</span>
  <span class="source" class:provenance={!!result}>
    {#if result}
      {#if fixture}<span>{t('inspector.localFixture')}</span>{/if}
      {#if result.engineVersion}<span>{t('fit.engineVersion', { version: result.engineVersion })}</span>{/if}
      {#if result.dataBuild !== undefined}<span>{t('fit.dataBuild', { build: String(result.dataBuild) })}</span>{/if}
      {#if !fixture && !result.engineVersion && result.dataBuild === undefined}{t('fit.sourceUnknown')}{/if}
    {:else}{evaluation ? t('fitting.sourceUnavailable') : t('inspector.calculating')}{/if}
  </span>
</footer>

<style>
  .status { display: flex; align-items: center; gap: 8px; border: 0; padding: 12px 0; font-size: 10px; line-height: 15px; color: var(--muted); flex-shrink: 0; }
  #message { min-width: 0; overflow-wrap: anywhere; }
  .source { margin-left: auto; flex-shrink: 0; }
  .source.provenance { display: flex; flex-wrap: wrap; justify-content: flex-end; column-gap: 10px; flex-shrink: 1; min-width: 0; text-align: right; overflow-wrap: anywhere; }
  .dot { height: 5px; width: 5px; background: var(--accent); box-shadow: 0 0 8px var(--accent); flex-shrink: 0; }
  @media (max-width: 820px) { .source:not(.provenance) { display: none; } }
</style>
