<script module lang="ts">
  import type { LoadoutPlan } from '../../loadouts/model'

  export type PlanExchange = { current: () => boolean } & (
    | { mode: 'import' }
    | { mode: 'text' | 'image'; snapshot: Pick<LoadoutPlan, 'name' | 'items'> }
  )
</script>

<script lang="ts">
  import { onMount } from 'svelte'
  import { language, renderMessage, t } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import { shareDiagnostic } from '../../share/diagnostics'
  import { parsePlanText, readPlanFiles } from '../../share/plan-import'

  let { request, onclose }: { request: PlanExchange; onclose: () => void } = $props()
  let dialog: HTMLDialogElement
  let field: HTMLTextAreaElement | undefined
  let input = $state('')
  let status = $state.raw<Message | null>(null)
  let progress = $state.raw<{ count: number; total: number } | null>(null)
  let codes: string[] = []
  let generation = 0
  const title = $derived(request.mode === 'import' ? t('planShare.importTitle')
    : request.mode === 'text' ? t('planShare.text') : t('planShare.image'))

  onMount(() => {
    if (!request.current()) { onclose(); return }
    dialog.showModal()
    field?.focus()
    return () => { generation++ }
  })

  function reset(value: string) {
    generation++
    input = value
    codes = []
    progress = null
    status = null
  }
  // The pinned Host exposes pilot-plan analysis, not a portable document
  // producer or a verifier for the frozen rule/index source binding.
  function check() {
    reset(input)
    try {
      parsePlanText(input)
      status = { key: 'planShare.unverified', params: {} }
    } catch (error) {
      status = shareDiagnostic(error, { key: 'share.errorStructure', params: {} })
    }
  }

  async function acquire(list: FileList) {
    if (!list.length || request.mode !== 'import') return
    const token = ++generation
    const current = () => token === generation && dialog?.isConnected && dialog.open && request.current()
    progress = null
    status = { key: 'planShare.reading', params: {} } satisfies Message
    try {
      const result = await readPlanFiles(Array.from(list), codes, current)
      if (!current() || !result) return
      if (result.codes !== undefined) {
        input = ''
        codes = result.codes
        progress = { count: result.count, total: result.total }
        status = result.count === result.total ? { key: 'planShare.unverified', params: {} }
          : { key: 'share.errorIncomplete', params: {} }
      } else {
        input = result.text ?? ''
        check()
      }
    } catch (error) {
      if (current()) status = shareDiagnostic(error, { key: 'planShare.readFailed', params: {} } satisfies Message)
    }
  }
</script>

<dialog class="plan-share-dialog" bind:this={dialog} aria-label={title}
  onclose={onclose}
  ondragover={event => event.preventDefault()}
  ondrop={event => {
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) void acquire(event.dataTransfer.files)
  }}
  onpaste={event => {
    if (request.mode !== 'import' || !event.clipboardData?.files.length) return
    event.preventDefault()
    event.stopPropagation()
    void acquire(event.clipboardData.files)
  }}>
  <div class="plan-share-head">
    <strong>{title}</strong>
    <button type="button" aria-label={t('share.close')} onclick={() => dialog.close()}>×</button>
  </div>
  <div class="plan-share-body">
    {#if request.mode === 'import'}
      <textarea bind:this={field} value={input} aria-label={t('share.codeLabel')} placeholder={t('planShare.header')}
        spellcheck="false" oninput={event => reset(event.currentTarget.value)}></textarea>
      <input type="file" multiple accept=".txt,.json,text/plain,application/json,image/*" aria-label={t('planShare.importTitle')}
        onchange={event => {
          const picker = event.currentTarget
          if (picker.files) void acquire(picker.files)
          picker.value = ''
        }} />
      <button type="button" onclick={check}>{t('planShare.check')}</button>
      <button type="button" onclick={() => { reset(''); field?.focus() }}>{t('planShare.clear')}</button>
      <p role="status">
        {#if progress}{language.number(progress.count)} / {language.number(progress.total)} · {/if}
        {status ? renderMessage(status) : t('planShare.unverified')}
      </p>
      <button type="button" disabled>{t('planShare.importAsNew')}</button>
    {:else}
      <strong translate="no">{request.snapshot.name}</strong>
      <p role="status">{t('planShare.exportUnavailable')}</p>
    {/if}
  </div>
</dialog>

<style>
  .plan-share-dialog { max-width: calc(100vw - 24px); max-height: 90vh; padding: 0; color: var(--text); background: var(--panel); border: 1px solid var(--line); overflow-wrap: anywhere; }
  .plan-share-dialog[open] { display: flex; flex-direction: column; }
  .plan-share-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  .plan-share-body { padding: 12px 18px; overflow: auto; min-height: 0; }
  .plan-share-body textarea { display: block; box-sizing: border-box; width: 100%; min-height: 200px; resize: vertical; background: var(--bg); color: var(--text); border: 1px solid var(--line); padding: 10px; font: 12px/1.5 monospace; }
  .plan-share-body input[type=file] { display: block; margin: 12px 0; max-width: 100%; }
  .plan-share-body > p { font-size: 12px; color: var(--muted); line-height: 1.6; }
  .plan-share-body > button { margin: 4px 6px 4px 0; }
</style>
