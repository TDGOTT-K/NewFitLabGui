<script lang="ts">
  import { onDestroy } from 'svelte'
  import { ALL_FIVE_NAME, NO_SKILLS_NAME, copyProfile, readCharacters, type GuiCharacter } from '../characters/model'
  import { HOST_SCHEMA } from '../engine/host-contract'
  import { ALL_FIVE, NO_SKILLS, type FitResult } from '../engine/types'
  import type { Message } from '../i18n/keyed/messages'
  import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
  import { renderMessage, t } from '../settings/language.svelte'
  import { parseEft, type EftIssue } from '../share/eft'
  import { workbench } from '../workbench/store.svelte'

  let { owns, onsaved }: { owns: () => boolean; onsaved: (record: PersonalFit) => void } = $props()
  // Same synchronous, local roster and built-in profiles as the pilot picker.
  // Read once per dialog; a later roster edit cannot change this snapshot.
  const roster = readCharacters({ getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) })
  const untrained: GuiCharacter = { id: 'none', name: NO_SKILLS_NAME, folder: 'default', profile: NO_SKILLS }
  const pilots: GuiCharacter[] = 'data' in roster ? [
    { id: 'all5', name: ALL_FIVE_NAME, folder: 'default', profile: ALL_FIVE }, untrained, ...roster.data.characters,
  ] : [untrained]
  let selected = $state(pilots.find(p => p.id === 'all5')?.id ?? pilots[0]!.id)
  let text = $state('')
  let busy = $state<'read' | 'parse' | 'save' | null>(null)
  let status = $state.raw<Message | null>({ key: 'data' in roster ? 'eft.initial' : 'eft.fallback', params: {} })
  let issues = $state.raw<EftIssue[]>([])
  let candidate = $state.raw<PersonalFit | null>(null)
  let notes = $state.raw<Message[]>([])
  let report = $state.raw<FitResult | null>(null)
  let failure = $state('')
  let preview: HTMLDivElement
  let generation = new AbortController()
  const active = (signal: AbortSignal) => !signal.aborted && owns()
  onDestroy(() => generation.abort())

  function reset() {
    generation.abort(); generation = new AbortController()
    busy = null; candidate = null; notes = []; issues = []; report = null; failure = ''
    preview.scrollTop = 0
    status = { key: 'eft.changed', params: {} }
    return generation.signal
  }
  async function read(file: File | undefined) {
    if (!file || busy === 'save' || !owns()) return
    const signal = reset()
    if (file.size > 400000) { status = { key: 'eft.tooBig', params: {} }; return }
    busy = 'read'; status = { key: 'eft.reading', params: {} }
    try {
      const value = await file.text()
      if (active(signal)) { text = value; reset() }
    } catch {
      if (active(signal)) { busy = null; status = { key: 'eft.readFailed', params: {} } }
    }
  }
  async function parse() {
    if (busy || !owns()) return
    const signal = reset()
    const pilot = pilots.find(p => p.id === selected)!
    const skills = copyProfile(pilot.profile)
    busy = 'parse'; status = { key: 'eft.parsing', params: {} }
    try {
      const result = await parseEft(text, workbench.catalogClient, signal)
      if (!active(signal)) return
      if (!result.fit) {
        issues = result.issues
        status = { key: 'eft.rejected', params: {} }
        return
      }
      const input = { ...result.fit.input, skills }
      let evaluation: FitResult | null = null
      try { evaluation = await workbench.engineClient.evaluateFit(structuredClone(input)) }
      catch (error) {
        if (active(signal) && error instanceof Error) failure = error.message
      }
      if (!active(signal)) return
      report = evaluation
      candidate = { id: 'personal-' + crypto.randomUUID(), name: result.fit.name, tags: [], notes: '',
        characterId: pilot.id, characterName: pilot.name, request: { ...input, schemaVersion: HOST_SCHEMA } }
      notes = result.fit.notes
      status = null
    } catch { if (active(signal)) status = { key: 'eft.catalog', params: {} } }
    finally { if (active(signal)) busy = null }
  }
  function analysis() {
    if (!report || report.issues.some(i => i.code === 'ENGINE_UNAVAILABLE')) return t('eft.unavailable')
    const legality = report.issues.some(i => i.severity === 'error') ? t('eft.errors') : t('eft.noErrors')
    return report.unsupported?.length ? legality + ' · ' + t('eft.partial') : legality
  }
  async function save() {
    if (!candidate || busy || !owns() || workbench.saving || workbench.deletingId) return
    const record = candidate, signal = generation.signal
    busy = 'save'; status = { key: 'eft.saving', params: {} }
    const problem = await personalLibrary.saveImported(record)
    if (!active(signal)) return
    if (problem) { status = problem; busy = null }
    else onsaved(record)
  }
</script>

<p>{t('eft.importHint')}</p>
<textarea aria-label={t('eft.input')} spellcheck="false" maxlength="100000" bind:value={text} oninput={reset} disabled={busy === 'save'}
  placeholder={t('eft.example')}></textarea>
<div class="text-import-options">
  <label>{t('eft.open')} <input aria-label={t('eft.file')} type="file" accept=".txt,.eft,.cfg,.fit,text/plain"
    disabled={busy === 'save'} onchange={event => void read(event.currentTarget.files?.[0])} /></label>
  <label>{t('workbenchTitle.pilot')} <select aria-label={t('eft.pilot')} bind:value={selected} onchange={reset} disabled={busy === 'save'}>
    {#each pilots as person (person.id)}
      <option value={person.id}>{person.id === 'all5' ? t('characters.allFive') : person.id === 'none' ? t('characters.none') : person.name}</option>
    {/each}
  </select></label>
</div>
<button data-parse disabled={!!busy} onclick={parse}>{t('eft.parse')}</button>
<p role="status">{status ? renderMessage(status) : t('eft.done', { result: analysis() })}</p>
<div data-preview bind:this={preview}>
  {#if issues.length}
    <ul>{#each issues as issue (issue.line)}
      <li>{t('eft.line', { line: issue.line, message: renderMessage(issue.problem) })}<pre translate="no">{issue.text}</pre></li>
    {/each}</ul>
  {:else if candidate}
    {@const fit = candidate.request}
    <h3 translate="no">{candidate.name}</h3>
    <p>{t('eft.counts', { modules: fit.modules.length, drones: fit.drones.reduce((n,d) => n + d.count, 0), cargo: fit.cargo!.length })}</p>
    {#each notes as note}<p class="profile-note">{renderMessage(note)}</p>{/each}
    {#if failure || report?.issues.length || report?.unsupported?.length}
      <details open><summary>{t('eft.checks')}</summary>
        {#if failure}<p>{failure}</p>{/if}
        {#each report?.issues ?? [] as issue}<p>{issue.code === 'ENGINE_UNAVAILABLE' ? t('eft.unavailable') : issue.message}</p>{/each}
        {#each report?.unsupported ?? [] as code}<p>{code}</p>{/each}
      </details>
    {/if}
    {#if !personalLibrary.bridge}<p>{t('eft.noSave')}</p>{/if}
  {/if}
</div>
<button data-save disabled={!candidate || !!busy || !personalLibrary.bridge || workbench.saving || !!workbench.deletingId}
  onclick={save}>{t('eft.save')}</button>

<style>
  textarea { box-sizing: border-box; width: 100%; min-height: 260px; max-height: 48vh; resize: vertical; padding: 12px; background: var(--panel); color: var(--text); border: 1px solid var(--line); font: 13px/1.6 Consolas,"Microsoft YaHei",monospace; }
  .text-import-options { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin: 12px 0; }
  label { display: flex; gap: 8px; align-items: center; min-width: 0; max-width: 100%; }
  input, select { min-width: 0; max-width: 100%; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--muted); }
  [data-preview] { max-height: 30vh; overflow: auto; }
</style>
