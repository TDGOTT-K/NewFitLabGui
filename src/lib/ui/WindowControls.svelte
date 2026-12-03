<script lang="ts">
  import { t } from "../settings/language.svelte"
  // In Electron, desktop/preload.cjs exposes window.fitlabWindow; in a browser the buttons stay inert.
  const api = window.fitlabWindow
</script>

<div class="web-window-controls" role="group" aria-label={t('window.group')}>
  <button data-window-action="minimize" title={api ? t('window.minimize') : t('window.browserMinimize')} aria-label={api ? t('window.minimize') : t('window.browserMinimize')} aria-disabled={!api} onclick={() => api?.minimize()}>&#x2212;</button>
  <button data-window-action="maximize" title={api ? t('window.maximize') : t('window.browserMaximize')} aria-label={api ? t('window.maximize') : t('window.browserMaximize')} aria-disabled={!api} onclick={() => api?.toggleMaximize()}>&#x25A1;</button>
  <button data-window-action="close" class="window-close" title={api ? t('window.close') : t('window.browserClose')} aria-label={api ? t('window.close') : t('window.browserClose')} aria-disabled={!api} onclick={() => api?.close()}>&#x00D7;</button>
</div>

<style>
  .web-window-controls, .web-window-controls button {
    -webkit-app-region: no-drag;
  }
  .web-window-controls { display: flex; align-self: stretch; flex-shrink: 0; margin-left: 16px; }
  button { width: 46px; padding: 0; border: 0; font: 20px 'Segoe UI', sans-serif; cursor: default; }
  .window-close:hover { background: var(--close-hover); color: var(--on-close-hover); }
</style>
