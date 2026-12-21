<script lang="ts">
  import { onMount } from 'svelte'
  import { defaultCatalogClient } from '../catalog/adapter'
  import { ALL_FIVE_NAME, NO_SKILLS_NAME, readCharacters, type GuiCharacter } from '../characters/model'
  import { defaultEngineClient } from '../engine/client'
  import { ALL_FIVE, NO_SKILLS } from '../engine/types'
  import type { Message } from '../i18n/keyed/messages'
  import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
  import { t, renderMessage } from '../settings/language.svelte'
  import { decodeFitCodes, evaluationLimit } from '../share/codec'
  import { shareDiagnostic } from '../share/diagnostics'
  import { IncompleteShare } from '../share/frames'
  import { previewImage, type ImagePreview } from '../share/image-preview'
  import { MAX_BATCH, scanImage } from '../share/image-scan'
  import type { PortableFit } from '../share/types'

  let { origin, blocked, dismiss, saved }: {
    origin: HTMLElement; blocked: boolean; dismiss: () => void; saved: (fit: PersonalFit) => void
  } = $props()
  let dialog: HTMLDialogElement
  let chooser: HTMLInputElement
  let body: HTMLDivElement
  let pilots = $state.raw<GuiCharacter[]>([])
  let rosterError = $state.raw<Message>()
  let selected = $state('')
  let decoded = $state.raw<PortableFit>()
  let preview = $state.raw<ImagePreview>()
  let status = $state.raw<Message>()
  let busy = $state<'scan' | 'save' | null>(null)
  const codes = new Set<string>()
  let live = false, generation = 0
  const route = location.hash
  const owns = (token: number) => live && generation === token && location.hash === route && dialog?.open

  onMount(() => {
    live = true
    dialog.showModal()
    chooser.focus()
    // readCharacters is synchronous and validates a detached storage snapshot.
    const roster = readCharacters({ getItem: key => localStorage.getItem(key), setItem: () => {} })
    if ('data' in roster) {
      pilots = [
        { id: 'all5', name: ALL_FIVE_NAME, folder: 'default', profile: ALL_FIVE },
        { id: 'none', name: NO_SKILLS_NAME, folder: 'default', profile: NO_SKILLS },
        ...roster.data.characters,
      ]
    } else rosterError = roster.status === 'corrupt' ? { key: 'characters.libraryCorrupt', params: {} }
      : { key: 'characters.libraryUnavailable', params: {} }
    return () => { live = false; generation++; codes.clear() }
  })
  function close(restore = true) {
    if (!live) return
    const opener = origin
    live = false; generation++
    if (dialog.open) dialog.close()
    dismiss()
    if (restore && opener.isConnected && opener.checkVisibility()) opener.focus({ preventScroll: true })
  }
  function reset() {
    if (busy || !owns(generation)) return
    generation++; codes.clear(); decoded = undefined; preview = undefined; status = undefined
    chooser.value = ''
    body.scrollTop = 0
    chooser.focus()
  }
  async function calculate() {
    if (!decoded || busy || !owns(generation)) return
    const token = ++generation
    preview = undefined
    const pilot = pilots.find(person => person.id === selected)
    status = evaluationLimit(decoded)
    if (status || !pilot) return
    status = { key: 'equipmentPreview.calculating', params: {} }
    try {
      const result = await previewImage(decoded, pilot, defaultCatalogClient, defaultEngineClient, () => owns(token))
      if (!owns(token) || !result) return
      preview = result
      status = result.status
    } catch {
      if (owns(token)) status = { key: 'inspector.evaluationFailed', params: {} }
    }
  }
  async function read(files: FileList | null | undefined) {
    if (!files?.length || busy || !owns(generation)) return
    const token = ++generation
    decoded = undefined; preview = undefined
    if (files.length > MAX_BATCH) { status = { key: 'imageImport.batch', params: {} } satisfies Message; return }
    busy = 'scan'
    let scanning = true
    try {
      let found = false
      const batch = Array.from(files)
      for (const [i, file] of batch.entries()) {
        status = { key: 'imageImport.scan', params: { index: i + 1, total: batch.length } } satisfies Message
        const parts = await scanImage(file, () => owns(token))
        if (!owns(token)) return
        for (const part of parts) {
          found = true
          if (!codes.has(part) && codes.size >= 48) { status = { key: 'share.errorTooLarge', params: {} }; return }
          codes.add(part)
        }
      }
      if (!found) { status = { key: 'imageImport.noCode', params: {} } satisfies Message; return }
      scanning = false
      const fit = await decodeFitCodes([...codes])
      if (!owns(token)) return
      decoded = fit
    } catch (error) {
      if (owns(token)) status = error instanceof IncompleteShare
        ? { key: 'imageImport.parts', params: { received: error.received, total: error.total } } satisfies Message
        : shareDiagnostic(error, scanning ? { key: 'imageImport.imageError', params: {} } satisfies Message : { key: 'share.errorInvalid', params: {} })
      return
    } finally { if (owns(token)) busy = null }
    if (owns(token)) void calculate()
  }
  async function save() {
    if (!owns(generation) || !preview?.candidate || busy || blocked || !personalLibrary.bridge) return
    const token = ++generation
    busy = 'save'; status = { key: 'personal.pending', params: {} }
    const result = await personalLibrary.insertImage(preview.candidate)
    if (!owns(token)) return
    busy = null
    if ('key' in result) { status = result; return }
    saved(result)
    close()
  }
</script>

<svelte:window onhashchange={() => close(false)} />

<dialog id="image-import-dialog" class="share-dialog" aria-labelledby="image-import-title" bind:this={dialog}
  oncancel={event => { event.preventDefault(); close() }} onclose={() => close()}
  ondragover={event => event.preventDefault()}
  ondrop={event => { event.preventDefault(); void read(event.dataTransfer?.files) }}
  onpaste={event => {
    const files = event.clipboardData?.files
    if (files?.length) { event.preventDefault(); void read(files) }
  }}>
  <div class="flow-head">
    <b id="image-import-title">{t('library.importImage')}</b>
    <button type="button" aria-label={t('inspector.close')} onclick={() => close()}>×</button>
  </div>
  <div class="image-import-body" bind:this={body}>
    <p>{t('imageImport.note')}</p>
    <input type="file" accept="image/png,image/jpeg,image/webp,image/bmp" multiple aria-label={t('library.importImage')}
      disabled={busy === 'save'} bind:this={chooser} onclick={event => { if (busy) event.preventDefault() }} onchange={event => read(event.currentTarget.files)} />
    <p><label>{t('workbenchTitle.pilot')}
      <select required value={selected} disabled={!!busy || !!rosterError}
        onchange={event => {
          if (busy || !owns(generation)) { event.currentTarget.value = selected; return }
          selected = event.currentTarget.value
          void calculate()
        }}>
        <option value="">{t('pilotSelection.title')}</option>
        {#each pilots as pilot (pilot.id)}
          <option value={pilot.id}>{pilot.id === 'all5' ? t('characters.allFive') : pilot.id === 'none' ? t('characters.none') : pilot.name}</option>
        {/each}
      </select>
    </label></p>
    {#if rosterError}<p role="alert">{renderMessage(rosterError)}</p>{/if}
    <div class="image-import-summary">
      {#if decoded}
        <p><b translate="no">{decoded.name}</b><br />
          {t('imageImport.summary', { hull: decoded.hullTypeId, modules: decoded.slots.filter(s => s.typeId !== null).length, drones: decoded.drones.length })}</p>
      {/if}
      <p role="status">{status ? renderMessage(status) : decoded && !rosterError ? t('pilotSelection.title') : ''}</p>
      {#if preview?.report}
        {#each preview.report.issues as issue}
          <p translate="no">{issue.severity} · {issue.code} {issue.path ?? ''} {issue.message}</p>
        {/each}
        {#each preview.report.unsupported ?? [] as key}
          <p>{t('fit.unavailable')} · <span translate="no">{key}</span></p>
        {/each}
      {/if}
      {#if preview?.candidate && !personalLibrary.bridge}<p>{t('imageImport.noLibrary')}</p>{/if}
    </div>
  </div>
  <div class="share-actions">
    <button type="button" disabled={!!busy} onclick={reset}>{t('imageImport.reset')}</button>
    <button type="button" disabled={!!busy || blocked || !preview?.candidate || !personalLibrary.bridge}
      onclick={save}>{t('imageImport.import')}</button>
  </div>
</dialog>

<style>
  dialog, dialog :global(*) { box-sizing: border-box; }
  .share-dialog { width: min(760px, 94vw); max-width: calc(100vw - 24px); max-height: 94vh; padding: 0; color: var(--text); background: var(--panel); border: 1px solid var(--line); overflow-wrap: anywhere; }
  .share-dialog[open] { display: flex; flex-direction: column; }
  .share-dialog::backdrop { background: var(--dialog-backdrop); }
  .flow-head { display: flex; justify-content: space-between; align-items: center; padding: 12px 18px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
  .image-import-body { padding: 18px; overflow: auto; min-height: 0; }
  .image-import-body p { line-height: 1.8; color: var(--muted); }
  input, select, button { max-width: 100%; }
  .image-import-summary { border-top: 1px solid var(--line); }
  .share-actions { display: flex; gap: 16px; flex-wrap: wrap; padding: 12px 18px; flex-shrink: 0; border-top: 1px solid var(--line); justify-content: flex-end; }
  button { white-space: normal; overflow-wrap: anywhere; }
</style>
