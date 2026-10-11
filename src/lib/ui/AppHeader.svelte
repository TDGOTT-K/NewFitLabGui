<script lang="ts">
  import { language } from "../settings/language.svelte"
  import { tick } from 'svelte'
  import { route, type Route } from '../router.svelte'
  import { theme } from '../theme.svelte'
  import WindowControls from './WindowControls.svelte'
  import SettingsDialog from './SettingsDialog.svelte'
  import AboutDialog from './AboutDialog.svelte'

  let settings = $state<SettingsDialog>()
  let about = $state<AboutDialog>()
  let showingAbout = $state(false)

  async function openSettings() {
    showingAbout = false
    await tick()
    settings?.open()
  }
  async function openAbout(opener: HTMLElement) {
    showingAbout = true
    await tick()
    about?.open(opener)
  }

  const primary: { route: Route; label: string }[] = [
    { route: 'characters', label: '角色管理' },
    { route: 'library', label: '装配库' },
    { route: 'sandbox', label: '战斗沙盒' },
  ]
</script>

<header>
  <div class="brand">
    <img class="mark" src="app-icon.png" alt="" width="30" height="30" />
    EVE <b>FITLAB</b>
    <a class="official-site" href="https://imfishman.com/" target="_blank" rel="noopener noreferrer">
      <span>{language.text("官网下载")}</span> · <span translate="no">imfishman.com</span> ↗
    </a>
  </div>
  <nav class="main-navigation" aria-label={language.text("主导航")}>
    {#each primary as item (item.route)}
      <a href="#{item.route}" aria-current={route.current === item.route ||
        (route.current === 'fitting' && item.route === 'library') ? 'page' : undefined}>{language.text(item.label)}</a>
    {/each}
  </nav>
  <nav class="main-navigation utility-navigation" aria-label={language.text("设置与介绍")}>
    <button class="download-entry" type="button" aria-label={language.text("下载中心")} title={language.text("下载中心")}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" /></svg>
    </button>
    <!-- A modal is not navigation: keep the fallback URL on the current page, including unsaved characters. -->
    <a href="#{route.current}" aria-haspopup="dialog" onclick={event => { event.preventDefault(); void openSettings() }}>{language.text("设置")}</a>
    <a href="#{route.current}" aria-haspopup="dialog" onclick={event => { event.preventDefault(); void openAbout(event.currentTarget) }}>{language.text("开发者介绍")}</a>
  </nav>
  <div class="head-actions">
    <button onclick={() => theme.toggle()}>{theme.light ? language.text("☾ 夜间") : language.text("☼ 日间")}</button>
  </div>
  <WindowControls />
</header>
{#if showingAbout}
  <AboutDialog bind:this={about} />
{:else}
  <SettingsDialog bind:this={settings} />
{/if}

<style>
  header {
    display: flex;
    align-items: center;
    height: var(--header-min-height);
    padding: 0 0 0 16px;
    box-sizing: border-box;
    border-bottom: 1px solid var(--line);
    background: var(--bg);
    -webkit-app-region: drag;
  }
  header a, header button { -webkit-app-region: no-drag; }

  .brand {
    position: relative;
    padding-bottom: 15px;
    font: 25px var(--font-brand);
    letter-spacing: 3px;
    white-space: nowrap;
  }
  .brand b { color: var(--accent); }
  .mark { width: 30px; height: 30px; object-fit: contain; vertical-align: middle; margin: -3px 8px 0 0; }
  .official-site {
    position: absolute;
    left: 0;
    bottom: -2px;
    white-space: nowrap;
    font: 600 12px/1.4 var(--font-ui);
    letter-spacing: .2px;
    color: var(--accent);
    text-decoration: none;
  }
  .official-site:hover { text-decoration: underline; color: var(--text); }

  .main-navigation { display: flex; align-items: center; align-self: stretch; margin-left: 32px; }
  .main-navigation a {
    position: relative;
    display: inline-flex;
    align-items: center;
    padding: 0 20px;
    color: var(--text);
    font-size: 15px;
    letter-spacing: .3px;
    text-decoration: none;
    white-space: nowrap;
    transition: color .15s;
  }
  .main-navigation a + a { margin-left: -1px; }
  /* Skewed slashes between and around nav items. */
  .main-navigation a::before, .main-navigation a::after {
    content: '';
    position: absolute;
    top: 50%;
    width: 1px;
    height: var(--nav-slash-height);
    background: var(--muted);
    opacity: .65;
    transform: translateY(-50%) skewX(-22deg);
    transition: background .18s, opacity .18s, box-shadow .18s, height .18s;
  }
  .main-navigation a::before { left: 0; }
  .main-navigation a::after { right: 0; }
  .main-navigation a + a::before { display: none; }
  .main-navigation a:hover, .main-navigation a:focus-visible, .main-navigation a[aria-current='page'] { color: var(--accent); }
  .main-navigation a:hover, .main-navigation a:focus-visible {
    text-shadow: 0 0 12px color-mix(in srgb, var(--accent) 65%, transparent);
  }
  .main-navigation a:hover::before, .main-navigation a:hover::after,
  .main-navigation a:focus-visible::before, .main-navigation a:focus-visible::after {
    height: var(--nav-slash-height-hover);
    background: var(--accent);
    opacity: 1;
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 65%, transparent);
  }
  .main-navigation a[aria-current='page']::before, .main-navigation a[aria-current='page']::after {
    background: var(--accent);
    opacity: 1;
  }
  .main-navigation a:focus-visible { outline: 1px solid var(--accent); outline-offset: 5px; }

  .utility-navigation { margin: 0 12px 0 auto; flex-shrink: 0; }
  .download-entry { display: block; height: 34px; padding: 7px; border-color: transparent; line-height: 0; }
  .download-entry svg { width: 20px; height: 20px; }
  .utility-navigation a { font-size: 12px; padding: 0 12px; }

  .head-actions { display: flex; align-items: center; gap: 6px; }
  .head-actions button { white-space: nowrap; }
</style>
