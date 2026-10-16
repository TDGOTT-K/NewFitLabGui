<script lang="ts">
  import { onMount } from 'svelte'
  import { language, languages, t, renderMessage } from '../settings/language.svelte'
  import { accountDiagnostic, accountResult, type AccountBridge, type AccountStatus } from '../providers/accounts'
  import type { Message } from '../i18n/keyed/messages'
  let { bridge, back }: { bridge: AccountBridge; back: () => void } = $props()
  let settings = $state<AccountStatus | null>(null)
  let notice = $state<Message | null>(null)
  let busy = $state(false)
  let alive = true
  async function run(request: () => Promise<unknown>) {
    if (busy) return
    busy = true
    try {
      const result = await accountResult(request)
      if (alive) { settings = result; notice = accountDiagnostic(result.code) }
    } catch { if (alive) notice = accountDiagnostic('PROVIDER_UNAVAILABLE') }
    finally { if (alive) busy = false }
  }
  onMount(() => { void run(() => bridge.status()); return () => { alive = false } })
</script>

<div class="provider-settings" aria-busy={busy}>
  <button type="button" onclick={back}>{t('accounts.back')}</button>
  <label for="provider-language">{t('settings.language')}</label>
  <select id="provider-language" value={language.current} onchange={event => language.set(event.currentTarget.value)}>
    {#each Object.entries(languages) as [value, label]}<option {value} lang={value}>{label}</option>{/each}
  </select>
  <h3>{t('accounts.title')}</h3>
  <p>{t('accounts.privacy')}</p>
  <p data-host-unavailable>{t('accounts.hostUnavailable')}</p>
  <button type="button" data-account-login disabled title={t('accounts.hostUnavailable')}>{t('accounts.login')}</button>
  {#if settings}
    {#if !settings.encryptionAvailable}<p data-encryption-notice role="note">{t('accounts.noEncryption')}</p>{/if}
    {#if settings.characters.length === 0}<p>{t('accounts.empty')}</p>{/if}
    {#each settings.characters as character (character.characterId)}
      <section class="account" data-character-id={character.characterId}>
        <h4 translate="no">{character.name}</h4>
        <p>{t('accounts.identity', { id: String(character.characterId) })}</p>
        <p>{character.lastSync === null ? t('accounts.neverSynced') : t('accounts.lastSync', { time: language.date(new Date(character.lastSync), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) })}</p>
        <div class="actions">
          <button type="button" disabled={busy} onclick={() => run(() => bridge.sync(character.characterId))}>{t('accounts.sync')}</button>
          <button type="button" disabled={busy} onclick={() => run(() => bridge.forget(character.characterId))}>{t('accounts.forget')}</button>
        </div>
        <label class="check">
          <input type="checkbox" checked={settings.startupSyncIds.includes(character.characterId)} disabled={busy || !settings.encryptionAvailable}
            onchange={event => {
              const enabled = event.currentTarget.checked
              event.currentTarget.checked = settings!.startupSyncIds.includes(character.characterId)
              void run(() => bridge.startup(character.characterId, enabled))
            }} />
          <span>{t('accounts.startup')}</span>
        </label>
        {#each settings.errors.filter(e => e.characterId === character.characterId) as error}
          {@const diagnostic = accountDiagnostic(error.code)}
          {#if diagnostic}<p role="status">{renderMessage(diagnostic)}</p>{/if}
        {/each}
      </section>
    {/each}
    <section class="market">
      <h3>{t('accounts.marketTitle')}</h3>
      <p>{t('accounts.marketNote')}</p>
      <label class="check">
        <input data-market-enabled type="checkbox" checked={settings.marketEnabled} disabled={busy}
          onchange={event => {
            const enabled = event.currentTarget.checked
            event.currentTarget.checked = settings!.marketEnabled
            void run(() => bridge.market(enabled))
          }} />
        <span>{t('accounts.marketEnable')}</span>
      </label>
      <p data-market-status>{settings.marketEnabled ? t('accounts.marketOn') : t('accounts.marketOff')}</p>
    </section>
  {/if}
  <p data-account-status role="status">{busy ? t('accounts.loading') : notice ? renderMessage(notice) : ''}</p>
</div>

<style>
  .provider-settings { font-size: 13px; overflow-wrap: anywhere; }
  h3, h4 { font-size: 14px; margin: 14px 0 8px; }
  p { margin: 8px 0; line-height: 1.5; }
  .account, .market { border-top: 1px solid var(--line); margin-top: 16px; padding-top: 6px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  button { white-space: normal; max-width: 100%; }
  .check { display: flex; gap: 8px; align-items: start; margin-top: 12px; }
  .check input { flex: 0 0 auto; width: 16px; height: 16px; padding: 0; margin: 1px 0 0; accent-color: var(--accent); }
  .check span { min-width: 0; }
  select { max-width: 100%; background: var(--bg); color: var(--text); border: 1px solid var(--line); margin: 8px; padding: 6px; }
</style>
