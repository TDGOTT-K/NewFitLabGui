<script lang="ts">
  import { language, renderMessage, t } from "../../settings/language.svelte"
  import { workbench } from '../../workbench/store.svelte'
</script>

<footer class="status">
  <span class="dot" aria-hidden="true"></span>
  <span id="message" role="status">{typeof workbench.message === 'string' ? language.text(workbench.message) : renderMessage(workbench.message)}</span>
  <span class="source">{workbench.evaluation?.schemaVersion ? t('fit.available') : language.text("数据源未连接 · 装配工作台")}</span>
</footer>

<style>
  .status { display: flex; align-items: center; gap: 8px; border: 0; padding: 12px 0; font-size: 10px; line-height: 15px; color: var(--muted); flex-shrink: 0; }
  .source { margin-left: auto; white-space: nowrap; }
  .dot { height: 5px; width: 5px; background: var(--accent); box-shadow: 0 0 8px var(--accent); flex-shrink: 0; }
  @media (max-width: 820px) { .source { display: none; } }
</style>
