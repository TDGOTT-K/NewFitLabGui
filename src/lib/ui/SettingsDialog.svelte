<script lang="ts">
  import { theme } from '../theme.svelte'
  import { language, languages, t, renderMessage } from '../settings/language.svelte'
  import type { Message } from '../i18n/keyed/messages'
  import ProviderSettings from './ProviderSettings.svelte'
  import type { AccountBridge } from '../providers/accounts'

  const accountBridge: AccountBridge | undefined = typeof window === 'undefined' ? undefined : window.fitlabAccounts
  let providers = $state(false)

  let dialog: HTMLDialogElement
  let opener: HTMLElement | null = null
  export function open() {
    if (dialog.open) return
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    providers = false
    dialog.showModal()
  }
  function restoreFocus() {
    // Native close already restores focus synchronously. Its queued notification
    // must not reclaim focus from the destination or a newer Settings session.
    if (dialog.open) return
    const target = opener
    opener = null
    const active = document.activeElement
    if (target?.isConnected && (active === document.body || dialog.contains(active))) target.focus()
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
  const storageUnavailable = { key: 'settings.storage.unavailable', params: {} } satisfies Message
  const updatesUnavailable = { key: 'settings.updates.unavailable', params: {} } satisfies Message
</script>

<svelte:window onhashchange={() => { if (dialog.open) dialog.close() }} />

<dialog bind:this={dialog} id="flow-dialog" aria-labelledby="settings-title" onclose={restoreFocus} onkeydown={keepFocusInside}>
  <div class="flow-head">
    <b id="settings-title" lang={language.current}>{t('settings.title')}</b>
    <button type="button" lang={language.current} aria-label={t('settings.close')} onclick={() => dialog.close()}>×</button>
  </div>
  <div class="flow-body">
    {#if providers && accountBridge}
      <ProviderSettings bridge={accountBridge} back={() => { providers = false }} />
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
      <div id="storage-settings-form" title={renderMessage(storageUnavailable)}>
        <input id="storage-directory" aria-labelledby="storage-title" aria-describedby="storage-status"
          value={t('settings.unavailable')} disabled />
        <div class="storage-actions">
          <button type="button" id="storage-choose" hidden disabled>{t('settings.storage.choose')}</button>
          <button type="button" id="storage-open" disabled title={renderMessage(storageUnavailable)}>{t('settings.storage.open')}</button>
          <button type="button" id="storage-migrate" disabled title={renderMessage(storageUnavailable)}>{t('settings.storage.migrate')}</button>
        </div>
      </div>
      <p id="storage-status" class="sr-only">{renderMessage(storageUnavailable)}</p>
    </section>
    <section class="storage-settings" id="app-update-settings" aria-labelledby="update-title">
      <h3 id="update-title" lang={language.current}>{t('settings.updates.title')}</h3>
      <p data-update-version>{t('settings.updates.versionUnavailable')}</p>
      <p data-update-status role="status">{renderMessage(updatesUnavailable)}</p>
      <ul data-update-notes></ul>
      <div class="storage-actions">
        <button type="button" data-update-check disabled title={renderMessage(updatesUnavailable)}>{t('settings.updates.check')}</button>
        <button type="button" data-update-center disabled title={renderMessage(updatesUnavailable)}>{t('settings.updates.download')}</button>
      </div>
      <p class="profile-note">{t('settings.updates.note')}</p>
    </section>
    <section class="storage-settings" aria-labelledby="announcements-title">
      <h3 id="announcements-title" lang={language.current}>{t('settings.announcements.title')}</h3>
      <p class="announcement-status" data-announcement-status role="status">{t('settings.announcements.unavailable')}</p>
      <div class="storage-actions">
        <button type="button" disabled title={t('settings.announcements.disconnected')}>{t('settings.announcements.view')}</button>
      </div>
    </section>
    {#if accountBridge}
      <button type="button" data-provider-settings onclick={() => { providers = true }}>{t('accounts.open')}</button>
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
  .announcement-status { opacity: .7; font-size: 13px; }
  #flow-error { color: var(--danger); padding: 0 16px; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
