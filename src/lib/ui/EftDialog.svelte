<script lang="ts">
  import { onMount } from 'svelte'
  import { renderMessage, t } from '../settings/language.svelte'
  import type { Message } from '../i18n/keyed/messages'
  import { workbench } from '../workbench/store.svelte'
  import { FittingUnavailable } from '../workbench/fitting'
  import { exportEft } from '../share/eft'
  import type { PersonalFit } from '../library/personal.svelte'
  import EftImport from './EftImport.svelte'

  let { exporting = false, dismiss, saved }: {
    exporting?: boolean; dismiss: () => void; saved?: (record: PersonalFit) => void
  } = $props()
  let dialog: HTMLDialogElement
  let output: HTMLTextAreaElement
  let text = $state(''), copying = $state(false)
  let notes = $state.raw<Message[]>([])
  let status = $state.raw<Message | null>({ key: 'eft.generating', params: {} })
  const lifetime = new AbortController()
  const route = location.hash, owner = workbench.viewOwner
  const catalog = workbench.catalogClient, engine = workbench.engineClient
  const name = workbench.fit.name
  const current = () => route === location.hash && owner === workbench.viewOwner &&
    catalog === workbench.catalogClient && engine === workbench.engineClient &&
    !workbench.transition && !workbench.quitApproved && (!exporting || !workbench.editorDeleted)
  const owns = () => !lifetime.signal.aborted && dialog?.isConnected && dialog.open && current()

  function close() {
    lifetime.abort()
    if (dialog?.open) dialog.close()
    dismiss()
  }
  $effect(() => { if (!current()) close() })
  onMount(() => {
    dialog.showModal()
    if (exporting) void generate()
    else dialog.querySelector('textarea')?.focus()
    return () => lifetime.abort()
  })
  async function generate() {
    try {
      const result = await exportEft({ name, input: $state.snapshot(workbench.input),
        extended: !!(workbench.fitting.share || workbench.fitting.appliedPlan) }, catalog, lifetime.signal)
      if (!owns()) return
      text = result.text; notes = result.notes; status = null
    } catch (e) {
      if (owns()) status = e instanceof FittingUnavailable ? e.diagnostic : { key: 'eft.catalog', params: {} }
    }
  }
  async function copy() {
    if (!text || !owns() || copying) return
    copying = true
    try {
      await navigator.clipboard.writeText(text)
      if (owns()) status = { key: 'about.copied', params: {} }
    } catch {
      if (!owns()) return
      output.focus(); output.select()
      status = { key: 'eft.manual', params: {} }
    } finally { if (owns()) copying = false }
  }
  function download() {
    if (!owns() || !text || copying) return
    try {
      const link = document.createElement('a')
      link.download = name.replace(/[<>:"/\\|?*]/g, '_') + '.txt'
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
      try {
        link.href = url
        link.click()
        status = { key: 'eft.handoff', params: {} }
      } finally { setTimeout(() => URL.revokeObjectURL(url), 60000) }
    } catch { status = { key: 'eft.downloadFailed', params: {} } }
  }
</script>

<svelte:window onhashchange={close} />

<dialog class="share-dialog" class:text-import-dialog={!exporting} bind:this={dialog} aria-labelledby="eft-title"
  oncancel={event => { event.preventDefault(); close() }} onclose={() => { if (!lifetime.signal.aborted) close() }}>
  <div class="flow-head"><b id="eft-title">{exporting ? t('eft.exportTitle') : t('eft.importTitle')}</b>
    <button aria-label={exporting ? t('eft.closeExport') : t('eft.closeImport')} onclick={close}>×</button></div>
  <div class="image-import-body">
    {#if exporting}
      <p>{t('eft.exportHint')}</p>
      <textarea readonly aria-label={t('eft.output')} rows="14" spellcheck="false" bind:this={output} value={text}></textarea>
      <div><button data-copy disabled={!text || copying} onclick={copy}>{t('eft.copy')}</button><button data-download
        disabled={!text || copying} onclick={download}>{t('eft.download')}</button></div>
      <p role="status">{status ? renderMessage(status) : notes.map(note => renderMessage(note)).join(' ')}</p>
    {:else}
      <EftImport {owns} onsaved={record => { close(); saved?.(record) }} />
    {/if}
  </div>
</dialog>

<style>
  .share-dialog { width: min(760px,94vw); max-width: calc(100vw - 24px); max-height: 94vh; padding: 0; color: var(--text); background: var(--panel); border: 1px solid var(--line); }
  .share-dialog[open] { display: flex; flex-direction: column; }
  .share-dialog::backdrop { background: var(--dialog-backdrop); }
  .flow-head { display: flex; justify-content: space-between; align-items: center; padding: 12px 18px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
  .flow-head b { min-width: 0; overflow-wrap: anywhere; }
  .image-import-body { padding: 18px; overflow: auto; overflow-wrap: anywhere; }
  .image-import-body :global(p) { line-height: 1.8; color: var(--muted); }
  .image-import-body :global(button) { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
  textarea { box-sizing: border-box; width: 100%; resize: vertical; font: 12px/1.5 monospace; }
</style>
