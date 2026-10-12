<script lang="ts">
  import { tick } from 'svelte'
  import { language, t, renderMessage } from '../../settings/language.svelte'
  import { observationText, overview, sandboxFixture as scene, type SortKey } from '../../sandbox/model'
  import { frigateBracket } from '../../sandbox/bracket'
  import { viewIcons } from '../../sandbox/view-icons'
  import type { Message } from '../../i18n/keyed/messages'
  import { teamLabels, editorTeamLabel, rackLabels, slotLabel, sceneCopy, editorIdentity } from '../../sandbox/presentation'
  import '../../../styles/sandbox.css'

  const initialContact = scene.contacts[0]!
  const bracketImage = `url('${frigateBracket}')`
  const initialTeam = scene.teams[0]!
  let selectedId = $state(initialContact.id)
  let team = $state<string | null>(null)
  let sort = $state<SortKey>('distance')
  let direction = $state(1)
  let folded = $state(false)
  let controls = $state(true)
  let showLog = $state(false)
  let showEditor = $state(false)
  let showGrid = $state(true)
  let view = $state('tactical')
  let editorTeam = $state(initialTeam.id)
  let drafts = $state<Record<string, string>>(Object.fromEntries(scene.teams.map(t => [t.id, scene.script])))
  let debugTab = $state('memory')
  let codePosition = $state(1)
  let editor: HTMLTextAreaElement
  let apiDialog: HTMLDialogElement
  let scriptButton: HTMLButtonElement
  let notice = $state<Message>({ key: 'sandbox.initialNotice', params: {} } satisfies Message)
  const selected = $derived(scene.contacts.find(contact => contact.id === selectedId) ?? initialContact)
  const rows = $derived(overview(scene.contacts, team, sort, direction))
  const columns: { key: SortKey; label: Message; sortLabel: Message }[] = [
    { key: 'distance', label: { key: 'sandbox.distance', params: {} } satisfies Message, sortLabel: { key: 'sandbox.sortDistance', params: {} } satisfies Message },
    { key: 'name', label: { key: 'sandbox.name', params: {} } satisfies Message, sortLabel: { key: 'sandbox.sortName', params: {} } satisfies Message },
    { key: 'type', label: { key: 'sandbox.type', params: {} } satisfies Message, sortLabel: { key: 'sandbox.sortType', params: {} } satisfies Message },
    { key: 'speed', label: { key: 'sandbox.speed', params: {} } satisfies Message, sortLabel: { key: 'sandbox.sortSpeed', params: {} } satisfies Message },
  ]
  const debugTabs = [
    { id: 'memory', label: { key: 'sandbox.memory', params: {} } satisfies Message },
    { id: 'observation', label: { key: 'sandbox.observation', params: {} } satisfies Message },
    { id: 'commands', label: { key: 'sandbox.commands', params: {} } satisfies Message },
    { id: 'diagnostics', label: { key: 'sandbox.diagnostics', params: {} } satisfies Message },
  ]
  const debugText = $derived(debugTab === 'observation' ? JSON.stringify({ mode: scene.mode, sceneId: scene.sceneId, timeLabel: scene.timeLabel,
    contacts: scene.contacts.filter(contact => contact.team === editorTeam) }, null, 2)
    : debugTab === 'memory' ? t('sandbox.memoryEmpty') : debugTab === 'commands' ? t('sandbox.commandsEmpty') : t('sandbox.diagnosticsEmpty'))

  function sortBy(key: SortKey) {
    direction = sort === key ? -direction : 1
    sort = key
  }
  function resetView() {
    selectedId = initialContact.id
    team = null
    sort = 'distance'
    direction = 1
    showGrid = true
    view = 'tactical'
    notice = { key: 'sandbox.resetNotice', params: {} } satisfies Message
  }
  async function toggleEditor() {
    showEditor = !showEditor
    await tick()
    if (showEditor) editor?.focus()
    else scriptButton?.focus()
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && showEditor && !apiDialog?.open) {
      showEditor = false
      scriptButton?.focus()
    }
  }
  function editKey(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      notice = { key: 'sandbox.applyNotice', params: {} } satisfies Message
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end')
      drafts[editorTeam] = editor.value
    }
    codePosition = editor.value.slice(0, editor.selectionStart).split('\n').length
  }
  function debugKey(event: KeyboardEvent, index: number) {
    let next = index
    if (event.key === 'ArrowRight') next = (index + 1) % debugTabs.length
    else if (event.key === 'ArrowLeft') next = (index + debugTabs.length - 1) % debugTabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = debugTabs.length - 1
    else return
    event.preventDefault()
    debugTab = debugTabs[next]!.id
    document.getElementById(`debug-${debugTab}`)?.focus()
  }
</script>

<svelte:window onkeydown={keydown} />

<main id="sandbox-page" class:workbench-open={showEditor} style:--bracket-image={bracketImage} aria-label={t('sandbox.page')}>
  <div id="viewport" class:top-view={view === 'top'}>
    {#if showGrid}<div class="tactical-grid" aria-hidden="true"></div>{/if}
    <div id="labels">
      {#each scene.contacts as contact (contact.id)}
        <button class="scene-contact" class:selected={selectedId === contact.id} class:blue={contact.team === 'blue'}
          style:left={`${contact.screen.x}%`} style:top={`${contact.screen.y}%`}
          aria-pressed={selectedId === contact.id} aria-label={contact.name} onclick={() => selectedId = contact.id}>
          <img src="rifter-render.png" alt="" draggable="false" />
          <span class="bracket ship-class-icon"></span><span>{contact.name}<small>{t('sandbox.contactDemo')}</small></span>
        </button>
      {/each}
    </div>
  </div>
  <div class="sandbox-heading">
    <div class="identity"><span class="emblem">{editorIdentity.emblem}</span><h1><span>{t('shell.sandbox')}</span> <em class="kicker">{t('shell.sandboxKicker')}</em></h1></div>
    <a id="exit" href="#library">{t('sandbox.exit')} ↗</a>
  </div>

  <aside class="fleet panel" class:panel-folded={folded} aria-label={t('sandbox.overview')}>
    <div class="section-title">{t('sandbox.overview')} <span>{t('sandbox.contacts', { count: language.number(scene.contacts.length, { minimumIntegerDigits: 2 }) })}</span>
      <button class="window-fold" aria-label={folded ? t('sandbox.expand') : t('sandbox.fold')} aria-expanded={!folded} aria-controls="overview-content" onclick={() => folded = !folded}>{folded ? '+' : '−'}</button>
    </div>
    <div id="overview-content" hidden={folded}>
      <nav class="overview-tabs" aria-label={t('sandbox.filter')}>
        <button aria-pressed={team === null} onclick={() => team = null}>{t('sandbox.all')}</button>
        {#each scene.teams as faction}<button class:blue={faction.id === 'blue'} class:red={faction.id === 'red'} aria-pressed={team === faction.id} onclick={() => team = faction.id}>{teamLabels[faction.id] ? renderMessage(teamLabels[faction.id]!) : faction.name}</button>{/each}
      </nav>
      <div class="overview-columns"><span></span>{#each columns as column}<button class:sorted={sort === column.key} aria-label={renderMessage(column.sortLabel)} onclick={() => sortBy(column.key)}>{renderMessage(column.label)} <i>{sort === column.key ? direction === 1 ? '▴' : '▾' : ''}</i></button>{/each}</div>
      <div id="roster">
        {#each rows as contact (contact.id)}
          <button class="ship-row" class:blue={contact.team === 'blue'} aria-pressed={selectedId === contact.id} onclick={() => selectedId = contact.id}>
            <span class="ship-class-icon"></span><span class="overview-distance">{observationText(contact.distance)}</span><strong>{contact.name}</strong><small>{contact.type}</small><span class="overview-speed">{observationText(contact.speed)}</span>
          </button>
        {/each}
      </div>
      <div class="overview-status">{t('sandbox.overviewStatus', { visible: rows.length, total: scene.contacts.length })}</div>
      <div class="scope">{t('sandbox.scope')}<details><summary>{t('sandbox.provenanceTitle')}</summary><p>{sceneCopy[scene.sceneId] ? renderMessage(sceneCopy[scene.sceneId]!.provenance) : scene.provenance}</p></details></div>
    </div>
  </aside>

  <button id="battle-log-toggle" aria-expanded={showLog} aria-controls="battle-log-panel" onclick={() => showLog = !showLog}>{t('sandbox.log')} {showLog ? '▴' : '▾'}</button>
  <section id="battle-log-panel" class="panel" hidden={!showLog} aria-label={t('sandbox.log')}>
    <div class="battle-log-heading"><span>{t('sandbox.log')}</span><button aria-label={t('sandbox.foldLog')} onclick={() => showLog = false}>{t('sandbox.collapse')} ▴</button></div>
    <p class="battle-log-note">{t('sandbox.noLog')}</p>
    <div id="events" role="log" aria-label={t('sandbox.logList')}>{#each scene.events as event, index}{@const message = sceneCopy[scene.sceneId]?.events[`${event.time}/${index}`]}<div><time>{event.time}</time><p>{message ? renderMessage(message) : event.text}</p></div>{/each}</div>
  </section>
  <section id="locked-targets" aria-label={t('sandbox.targets')}><span>{t('sandbox.targetsUnavailable')}</span></section>

  <section id="ship-hud" aria-label={t('sandbox.shipStatus')}>
    <div class="hud-action">{t('sandbox.navigationUnavailable')}</div>
    <div class="hud-caption">{t('sandbox.observer')} · <b>{selected.name}</b><small>{t('sandbox.viewFixture')}</small></div>
    <svg viewBox="0 0 300 230" role="img" aria-label={t('sandbox.statsUnavailable')}>
      <circle cx="150" cy="142" r="62" class="hud-center" />
      {#each [120, 101, 82] as radius, i}
        <g><path class="hud-arc-track" d={`M ${150-radius} 142 A ${radius} ${radius} 0 0 1 ${150+radius} 142`} />
          <text class="hud-layer-value" x="150" y={146-radius}>—</text>
          {#each Array.from({length:39}, (_, n) => Math.PI + (n+1)*Math.PI/40) as angle}<line class="hud-segment-divider" x1={150+(radius-7.5)*Math.cos(angle)} y1={142+(radius-7.5)*Math.sin(angle)} x2={150+(radius+7.5)*Math.cos(angle)} y2={142+(radius+7.5)*Math.sin(angle)} />{/each}
          <title>{i === 0 ? t('sandbox.shieldUnavailable') : i === 1 ? t('sandbox.armorUnavailable') : t('sandbox.hullUnavailable')}</title></g>
      {/each}
      {#each Array.from({length:24}, (_, i) => i*15) as angle}<rect class="hud-cap-cell" x="147.5" y="96" width="5" height="10" rx="1" transform={`rotate(${angle} 150 142)`} />{/each}
      <text x="150" y="136" class="hud-cap-label">{t('sandbox.capacitor')}</text><text x="150" y="153" id="hud-cap-value">—</text>
      <path class="hud-speed-track" d="M 97 172 Q 150 216 203 172 L 192 197 Q 150 228 108 197 Z" /><text x="150" y="198" id="hud-speed">{editorIdentity.unavailableSpeed}</text>
    </svg>
    <nav class="view-tools" aria-label={t('sandbox.view')}>
      <button title={t('sandbox.tactical')} aria-label={t('sandbox.tactical')} aria-pressed={view === 'tactical'} onclick={() => view = 'tactical'}><svg viewBox="0 0 32 32" aria-hidden="true">{@html viewIcons.tactical}</svg></button>
      <button title={t('sandbox.top')} aria-label={t('sandbox.top')} aria-pressed={view === 'top'} onclick={() => view = 'top'}><svg viewBox="0 0 32 32" aria-hidden="true">{@html viewIcons.top}</svg></button>
      <button title={t('sandbox.grid')} aria-label={t('sandbox.grid')} aria-pressed={showGrid} onclick={() => showGrid = !showGrid}><svg viewBox="0 0 32 32" aria-hidden="true">{@html viewIcons.grid}</svg></button>
      <button id="script" bind:this={scriptButton} title={t('sandbox.script')} aria-label={t('sandbox.script')} aria-expanded={showEditor} aria-controls="workbench" onclick={toggleEditor}><svg viewBox="0 0 32 32" aria-hidden="true">{@html viewIcons.script}</svg></button>
    </nav>
  </section>
  <section id="ship-modules" aria-label={t('sandbox.modules')}>
    {#each scene.racks as rack}{@const rackLabel = rackLabels[rack.id]}<div class="module-rack" aria-label={rackLabel ? renderMessage(rackLabel) : rack.name}><small>{rackLabel ? renderMessage(rackLabel) : rack.name}</small>
      {#each Array.from({length:rack.slots}) as _, index}{@const label = slotLabel(rack.id, index + 1)}<div class="module-cell" title={label ? renderMessage(label) : rack.name}><span class="module-face">—</span><svg viewBox="0 0 52 52" aria-hidden="true"><circle class="module-ring-track" cx="26" cy="26" r="24" /></svg></div>{/each}
    </div>{/each}
  </section>
  <div class="hint">{t('sandbox.hint')}</div>

  <footer class="panel" class:controls-collapsed={!controls}>
    <div id="simulation-controls" hidden={!controls}>
      <div class="playback"><button id="play" disabled>▶ {t('sandbox.run')}</button><button id="step" disabled>{t('sandbox.step')}</button><button id="restart" onclick={resetView}>↺ {t('sandbox.reset')}</button><strong id="clock">{scene.timeLabel}</strong><select id="speed" aria-label={t('sandbox.simulationSpeed')} disabled><option>{editorIdentity.speed}</option></select><span id="step-count">{t('sandbox.paused')}</span></div>
      <div id="session-status" role="status">{renderMessage(notice)}</div>
    </div>
    <button id="simulation-controls-toggle" aria-label={controls ? t('sandbox.foldControls') : t('sandbox.expandControls')} aria-expanded={controls} aria-controls="simulation-controls" onclick={() => controls = !controls}>{controls ? '▴' : '▾'}</button>
  </footer>

  <section id="workbench" class="panel" hidden={!showEditor} aria-label={t('sandbox.editor')}>
    <div class="workbench-bar"><div class="editor-title"><span class="file-symbol">{editorIdentity.language}</span><b>{editorIdentity.file}</b><select id="team-select" aria-label={t('sandbox.editorTeam')} bind:value={editorTeam} onchange={() => codePosition = 1}>{#each scene.teams as faction}<option value={faction.id}>{editorTeamLabel(faction.id) ? renderMessage(editorTeamLabel(faction.id)!) : faction.name}</option>{/each}</select><small id="draft-state" class:dirty={drafts[editorTeam] !== scene.script}>{drafts[editorTeam] !== scene.script ? t('sandbox.dirty') : t('sandbox.draft')}</small></div>
      <div class="editor-actions"><button id="restore-script" onclick={() => { drafts[editorTeam] = scene.script; codePosition = 1 }}>{t('sandbox.restore')}</button><button id="expand-code" onclick={() => apiDialog.showModal()}>{t('sandbox.api')}</button><button id="apply-script" disabled>{t('sandbox.apply')} <kbd>{editorIdentity.shortcut}</kbd></button></div></div>
    <div class="workbench-content"><div class="editor-pane"><textarea id="source-code" bind:this={editor} bind:value={drafts[editorTeam]} spellcheck="false" maxlength="65536" aria-label={t('sandbox.source')} wrap="off" onkeydown={editKey} onkeyup={() => codePosition = editor.value.slice(0, editor.selectionStart).split('\n').length} onclick={() => codePosition = editor.value.slice(0, editor.selectionStart).split('\n').length}></textarea><div class="editor-status"><span id="code-position">{t('sandbox.position', { line: codePosition, length: drafts[editorTeam]!.length, limit: '65536' })}</span><span>{t('sandbox.memoryOnly')}</span></div></div>
      <div class="watch"><div class="debug-tabs" role="tablist" aria-label={t('sandbox.debug')}>{#each debugTabs as tab, index}<button role="tab" tabindex={debugTab === tab.id ? 0 : -1} aria-selected={debugTab === tab.id} aria-controls="watch-state" id={`debug-${tab.id}`} onclick={() => debugTab = tab.id} onkeydown={event => debugKey(event, index)}>{renderMessage(tab.label)}</button>{/each}</div><div id="decision-time">{t('sandbox.decision')}</div><div id="watch-state" role="tabpanel" aria-labelledby={`debug-${debugTab}`} tabindex="0">{debugText}</div></div></div>
  </section>
  <dialog id="sandbox-api" bind:this={apiDialog} onclose={() => document.getElementById('expand-code')?.focus()}><h2>{t('sandbox.apiUnavailable')}</h2><p>{t('sandbox.apiDescription')}</p><button onclick={() => apiDialog.close()}>{t('sandbox.close')}</button></dialog>
</main>
