<script lang="ts">
  import { t } from '../settings/language.svelte'
  import identity from './public-identity.json'
  import WindowControls from './WindowControls.svelte'

  let { failed }: { failed: boolean } = $props()
</script>

<section id="desktop-startup" aria-labelledby="desktop-startup-title">
  <div class="startup-controls"><WindowControls /></div>
  <div class="startup-message">
    <img src="app-icon.png" alt="" width="96" height="96" />
    <h1 id="desktop-startup-title" translate="no">{identity.application}</h1>
    {#if failed}
      <p role="alert">{t('startup.applicationFailed')}</p>
      <button type="button" onclick={() => location.reload()}>{t('startup.reload')}</button>
    {:else}
      <div class="startup-track" aria-hidden="true"><span></span></div>
      <p role="status">{t('startup.applicationLoading')}</p>
    {/if}
  </div>
</section>

<style>
  section {
    position: fixed; inset: 0; display: grid; place-items: center;
    background: var(--bg); color: var(--text); -webkit-app-region: drag;
  }
  .startup-controls { position: absolute; top: 0; right: 0; display: flex; min-height: var(--header-min-height); }
  .startup-message { box-sizing: border-box; max-width: min(100%, 32rem); padding: 16px; text-align: center; }
  img { display: block; margin: 0 auto; object-fit: contain; }
  h1 { margin: 12px 0; font: 400 30px var(--font-brand); letter-spacing: 5px; text-transform: uppercase; }
  p { margin: 10px 0 0; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
  p[role='alert'] { color: var(--danger); }
  button { margin-top: 10px; -webkit-app-region: no-drag; }
  .startup-track { width: min(100%, 220px); height: 2px; margin: 0 auto; background: var(--line); overflow: hidden; }
  .startup-track span { display: block; width: 80px; height: 100%; background: var(--accent); animation: scan 1.2s linear infinite; }
  @keyframes scan { from { transform: translateX(-100%); } to { transform: translateX(275%); } }
  @media (prefers-reduced-motion: reduce) {
    .startup-track span { margin: 0 auto; animation: none; }
  }
</style>
