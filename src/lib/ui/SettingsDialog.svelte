<script lang="ts">
  import { theme } from '../theme.svelte'
  import { language, languages, t, renderMessage } from '../settings/language.svelte'
  import type { Message } from '../i18n/keyed/messages'
  import ProviderSettings from './ProviderSettings.svelte'
  import type { AccountBridge } from '../providers/accounts'
  import { version } from '../../../package.json'

  let { announcementStatus, announcementReadFailed, viewAnnouncements, viewDownloads }: {
    announcementStatus: Message; announcementReadFailed: boolean;
    viewDownloads: () => void;
    viewAnnouncements: (trigger: HTMLButtonElement, dialog: HTMLDialogElement, owns: () => boolean) => void;
  } = $props()
  const accountBridge: AccountBridge | undefined = typeof window === 'undefined' ? undefined : window.fitlabAccounts
  let providers = $state(false)

  let dialog: HTMLDialogElement
  let opener: HTMLElement | null = null
  type StorageBridge = NonNullable<Window['fitlabGuiStorage']>
  let storageSession = 0
  let storageHash = ''
  let storageBridge: StorageBridge | undefined
  let storagePath = $state<string | null>(null)
  const storageUnavailable = { key: 'settings.storage.unavailable', params: {} } satisfies Message
  let storageStatus = $state<Message>(storageUnavailable)
  let openingFolder = $state(false)

  export function open() {
    if (dialog.open) return
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    providers = false
    dialog.showModal()
    startStorageSession()
  }
  function restoreFocus() {
    // The native close event is queued and can run after a reopen.
    if (!dialog?.isConnected || dialog.open) return
    storageSession++
    const target = opener
    opener = null
    const active = document.activeElement
    if (target?.isConnected && (active === document.body || dialog.contains(active))) target.focus()
  }
  function dismissOnNavigation() {
    if (!dialog?.open) return
    storageSession++
    opener = null
    dialog.close()
  }
  function ownsStorage(session: number, bridge: StorageBridge) {
    return storageSession === session && location.hash === storageHash && dialog?.open && dialog.isConnected && !providers &&
      storageBridge === bridge && window.fitlabGuiStorage === bridge
  }
  function startStorageSession() {
    const session = ++storageSession
    storageHash = location.hash
    storageBridge = window.fitlabGuiStorage
    storagePath = null
    openingFolder = false
    storageStatus = storageUnavailable
    if (storageBridge) void loadStorageLocation(session, storageBridge)
  }
  async function loadStorageLocation(session: number, bridge: StorageBridge) {
    storageStatus = { key: 'settings.storage.loading', params: {} } satisfies Message
    let directory: string | null = null
    try { directory = await bridge.location() } catch { /* No private error or fallback path. */ }
    if (!ownsStorage(session, bridge)) return
    storagePath = typeof directory === 'string' && directory.trim() ? directory : null
    storageStatus = storagePath === null
      ? ({ key: 'settings.storage.readFailed', params: {} } satisfies Message)
      : ({ key: 'settings.storage.available', params: {} } satisfies Message)
  }
  async function openStorageFolder() {
    const bridge = storageBridge, session = storageSession
    if (!bridge || storagePath === null || openingFolder || !ownsStorage(session, bridge)) return
    openingFolder = true
    storageStatus = { key: 'settings.storage.opening', params: {} } satisfies Message
    let accepted = false
    try { accepted = await bridge.openFolder() === true } catch { /* No private OS error string. */ }
    if (!ownsStorage(session, bridge)) return
    openingFolder = false
    storageStatus = accepted
      ? ({ key: 'settings.storage.openAccepted', params: {} } satisfies Message)
      : ({ key: 'settings.storage.openFailed', params: {} } satisfies Message)
  }

  function openDownloads() {
    if (!dialog?.isConnected || !dialog.open || providers || !dialog.contains(document.activeElement)) return
    dismissOnNavigation()
    viewDownloads()
  }

  function viewPublicAnnouncements(trigger: HTMLButtonElement) {
    const owner = dialog, session = storageSession, hash = location.hash
    viewAnnouncements(trigger, owner, () => owner === dialog && owner.open && owner.isConnected &&
      trigger.isConnected && session === storageSession && hash === location.hash && !providers)
  }
  function keepFocusInside(event: KeyboardEvent) {
    if (event.key !== 'Tab') return
    const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled):not([hidden]), select:not(:disabled), input:not(:disabled)')]
    const first = controls[0], last = controls.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }
  const updatesUnavailable = { key: 'settings.updates.unavailable', params: {} } satisfies Message
</script>

<svelte:window onhashchange={dismissOnNavigation} />
<dialog bind:this={dialog} id="flow-dialog" aria-labelledby="settings-title" onclose={restoreFocus} onkeydown={keepFocusInside}>
  <div class="flow-head">
    <b id="settings-title" lang={language.current}>{t('settings.title')}</b>
    <button type="button" lang={language.current} aria-label={t('settings.close')} onclick={() => dialog.close()}>×</button>
  </div>
  <div class="flow-body">
    {#if providers && accountBridge}
      <ProviderSettings bridge={accountBridge} back={() => { providers = false; startStorageSession() }} />
    {:else}
    <div class="app-settings-row">
      <label for="settings-language" lang={language.current}>{t('settings.language')}</label>
      <select id="settings-language" translate="no" value={language.current} aria-describedby="settings-language-summary"
        onchange={event => language.set(event.currentTarget.value)}>
        {#each Object.entries(languages) as [value, label] (value)}
          <option {value} lang={value}>{label}</option>
        {/each}
      </select>
    </div>
    <p id="settings-language-summary" class="sr-only" role="status">{t('settings.languageSummary', { count: Object.keys(languages).length, name: languages[language.current] })}</p>
    <div class="app-settings-row">
      <label for="settings-theme" lang={language.current}>{t('settings.theme')}</label>
      <select id="settings-theme" lang={language.current} value={theme.light ? 'light' : 'dark'}
        onchange={event => theme.setLight(event.currentTarget.value === 'light')}>
        <option value="dark">{t('settings.dark')}</option>
        <option value="light">{t('settings.light')}</option>
      </select>
    </div>
    <section class="storage-settings" aria-labelledby="storage-title">
      <h3 id="storage-title" lang={language.current}>{t('settings.storage.title')}</h3>
      <p class="profile-note">{t('settings.storage.note')}</p>
      <div id="storage-settings-form" title={storagePath === null ? renderMessage(storageStatus) : undefined}>
        <input id="storage-directory" aria-labelledby="storage-title" aria-describedby="storage-status" translate="no" dir="ltr"
          value={storagePath ?? (storageStatus.key === 'settings.storage.loading' ? renderMessage(storageStatus) : t('settings.unavailable'))} readonly disabled={storagePath === null} />
        <div class="storage-actions">
          <button type="button" id="storage-choose" hidden disabled>{t('settings.storage.choose')}</button>
          <button type="button" id="storage-open" disabled={storagePath === null} aria-disabled={openingFolder || undefined}
            title={storagePath === null ? renderMessage(storageStatus) : undefined} onclick={openStorageFolder}>{t('settings.storage.open')}</button>
          <button type="button" id="storage-migrate" disabled title={t('settings.unavailable')}>{t('settings.storage.migrate')}</button>
        </div>
      </div>
      <p id="storage-status" class:sr-only={storageStatus.key === 'settings.storage.unavailable'} role="status">{renderMessage(storageStatus)}</p>
    </section>
    <section class="storage-settings" id="app-update-settings" aria-labelledby="update-title">
      <h3 id="update-title" lang={language.current}>{t('settings.updates.title')}</h3>
      <p data-update-version lang={language.current}>{t('settings.updates.currentVersion', { version })}</p>
      <p data-update-status role="status">{renderMessage(updatesUnavailable)}</p>
      <ul data-update-notes></ul>
      <div class="storage-actions">
        <button type="button" data-update-check disabled title={renderMessage(updatesUnavailable)}>{t('settings.updates.check')}</button>
        <button type="button" data-update-center onclick={openDownloads}>{t('settings.updates.download')}</button>
      </div>
      <p class="profile-note">{t('settings.updates.note')}</p>
    </section>
    <section class="storage-settings" aria-labelledby="announcements-title">
      <h3 id="announcements-title" lang={language.current}>{t('settings.announcements.title')}</h3>
      <p class="announcement-status" data-announcement-status role="status">{renderMessage(announcementStatus)}</p>
      {#if announcementReadFailed}<p class="announcement-status" role="status">{t('settings.announcements.readFailed')}</p>{/if}
      <div class="storage-actions">
        <button type="button" disabled={!window.fitlabAnnouncements}
          title={window.fitlabAnnouncements ? undefined : t('settings.announcements.disconnected')}
          onclick={event => viewPublicAnnouncements(event.currentTarget)}>{t('settings.announcements.view')}</button>
      </div>
    </section>
    {#if accountBridge}
      <button type="button" data-provider-settings onclick={() => { storageSession++; providers = true }}>{t('accounts.open')}</button>
    {/if}
    {/if}
  </div>
  <p id="flow-error"></p>
</dialog>

<style>
  #flow-dialog {
    box-sizing: border-box; width: 620px; max-width: calc(100vw - 30px); max-height: 85vh; padding: 0;
    border: 1px solid var(--accent); background: var(--panel); color: var(--text);
    box-shadow: 0 20px 90px var(--dialog-shadow);
  }
  #flow-dialog::backdrop { background: var(--shadow); }
  .flow-head { display: flex; justify-content: space-between; align-items: center; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  .flow-body { box-sizing: border-box; padding: 16px; max-height: 65vh; overflow: auto; scrollbar-width: thin; }
  .flow-body input { box-sizing: border-box; width: 100%; padding: 10px; margin: 0 0 12px; background: var(--bg); color: var(--text); border: 1px solid var(--line); }
  .app-settings-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
  .app-settings-row select { max-width: 60%; background: var(--bg); color: var(--text); border: 1px solid var(--line); padding: 7px 12px; font: 13.3333px Arial; }
  select:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
  .storage-settings { border-top: 1px solid var(--line); margin-top: 18px; padding-top: 10px; }
  .storage-settings h3 { font-size: 13px; font-weight: 500; }
  .storage-actions { display: flex; gap: 8px; justify-content: space-between; }
  .storage-actions button { font-size: 11px; }
  .storage-actions button:disabled:hover { background: transparent; border-color: var(--line); }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
  #storage-status:not(.sr-only) { color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
  .announcement-status { opacity: .7; font-size: 13px; }
  #flow-error { color: var(--danger); padding: 0 16px; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
