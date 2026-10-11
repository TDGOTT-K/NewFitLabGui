<script lang="ts">
  import { language } from "../settings/language.svelte"
  // In Electron, desktop/preload.cjs exposes window.fitlabWindow; in a browser the buttons stay inert.
  const api = window.fitlabWindow
  const hint = api ? '' : '（桌面版可用）'
</script>

<div class="web-window-controls" role="group" aria-label={language.text("窗口控件")}>
  <button title={language.text("最小化") + language.text(hint)} aria-label={language.text("最小化") + language.text(hint)} aria-disabled={!api} onclick={() => api?.minimize()}>&#x2212;</button>
  <button title={language.text("最大化") + language.text(hint)} aria-label={language.text("最大化") + language.text(hint)} aria-disabled={!api} onclick={() => api?.toggleMaximize()}>&#x25A1;</button>
  <button class="window-close" title={language.text("关闭") + language.text(hint)} aria-label={language.text("关闭") + language.text(hint)} aria-disabled={!api} onclick={() => api?.close()}>&#x00D7;</button>
</div>

<style>
  .web-window-controls { display: flex; align-self: stretch; flex-shrink: 0; margin-left: 16px; }
  button { width: 46px; padding: 0; border: 0; font: 20px 'Segoe UI', sans-serif; cursor: default; }
  .window-close:hover { background: var(--close-hover); color: var(--on-close-hover); }
</style>
