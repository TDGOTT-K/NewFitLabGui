<script lang="ts">
  import { t, renderMessage } from "../settings/language.svelte"
  import type { Message } from '../i18n/keyed/messages'
  import identity from './public-identity.json'
  import { tick } from 'svelte'
  import { route, type Route } from '../router.svelte'
  import { workbench } from '../workbench/store.svelte'
  import { theme } from '../theme.svelte'
  import WindowControls from './WindowControls.svelte'
  import SettingsDialog from './SettingsDialog.svelte'
  import AboutDialog from './AboutDialog.svelte'
  import Announcements from './Announcements.svelte'
  import DownloadCenter from './DownloadCenter.svelte'

  let downloads = $state<DownloadCenter>()
  let downloadEntry = $state<HTMLButtonElement>()
  let recentOpen = $state(false)

  let { initialRouteReady }: { initialRouteReady: boolean } = $props()
  let settings = $state<SettingsDialog>()
  let about = $state<AboutDialog>()
  let showingAbout = $state(false)
  let announcements = $state<Announcements>()
  let announcementStatus = $state<Message>({ key: 'settings.announcements.unavailable', params: {} })
  let announcementReadFailed = $state(false)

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

  const primary: { route: Route; label: Message }[] = [
    { route: 'characters', label: { key: 'shell.characters', params: {} } satisfies Message },
    { route: 'library', label: { key: 'shell.library', params: {} } satisfies Message },
    { route: 'sandbox', label: { key: 'shell.sandbox', params: {} } satisfies Message },
  ]
  const libraryTarget = $derived(
    route.current === 'characters' && !workbench.editorDeleted ? route.lastWorkPage : 'library'
  )
</script>

<header>
  <div class="brand">
    <img class="mark" src="app-icon.png" alt="" width="30" height="30" />
    <span translate="no">{identity.brandPrefix} <b>{identity.brandName}</b></span>
    <a class="official-site" href={identity.website} target="_blank" rel="noopener noreferrer">
      <span>{t('header.download')}</span> · <span translate="no">{identity.domain}</span> ↗
    </a>
  </div>
  <nav class="main-navigation" aria-label={t('header.navigation')}>
    {#each primary as item (item.route)}
      <a href="#{item.route === 'library' ? libraryTarget : item.route}" aria-current={route.current === item.route ||
        (route.current === 'fitting' && item.route === 'library') ? 'page' : undefined}>{renderMessage(item.label)}</a>
    {/each}
  </nav>
  <nav class="main-navigation utility-navigation" aria-label={t('header.utilities')}>
    <button bind:this={downloadEntry} id="download-entry" class="download-entry" type="button"
      aria-label={t('header.downloadCenter')} title={t('header.downloadCenter')}
      aria-haspopup="dialog" aria-expanded={recentOpen} popovertarget="download-popover">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" /></svg>
    </button>
    <!-- A modal is not navigation: keep the fallback URL on the current page, including unsaved characters. -->
    <a href="#{route.current}" aria-haspopup="dialog" onclick={event => { event.preventDefault(); void openSettings() }}>{t('header.settings')}</a>
    <a href="#{route.current}" aria-haspopup="dialog" onclick={event => { event.preventDefault(); void openAbout(event.currentTarget) }}>{t('header.about')}</a>
  </nav>
  <div class="head-actions">
    <button onclick={() => theme.toggle()}>{theme.light ? t('header.dark') : t('header.light')}</button>
  </div>
  <WindowControls />
</header>
<DownloadCenter bind:this={downloads} entry={downloadEntry} bind:expanded={recentOpen} />
{#if showingAbout}
  <AboutDialog bind:this={about} />
{:else}
  <SettingsDialog bind:this={settings} {announcementStatus} {announcementReadFailed}
    viewDownloads={() => downloads?.open()}
    viewAnnouncements={(trigger, dialog, owns) => announcements?.view(trigger, dialog, owns)} />
{/if}
<Announcements bind:this={announcements} bind:status={announcementStatus} bind:readFailed={announcementReadFailed} {initialRouteReady} />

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
    flex-shrink: 0;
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
  /* Keep the frozen Chinese geometry. Longer localized downloads reserve space
     instead of painting over the navigation when its full labels wrap. */
  header:not(:lang(zh)) .brand { min-width: 280px; }

  .main-navigation { display: flex; align-items: center; align-self: stretch; margin-left: 32px; min-width: 0; }
  .main-navigation a {
    position: relative;
    display: inline-flex;
    align-items: center;
    padding: 0 20px;
    color: var(--text);
    font-size: 15px;
    letter-spacing: .3px;
    text-decoration: none;
    white-space: normal;
    text-align: center;
    justify-content: center;
    min-width: 0;
    overflow-wrap: anywhere;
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
