<script lang="ts">
  import { tick } from 'svelte'
  import { language } from '../../settings/language.svelte'
  import { observationText, overview, sandboxFixture as scene, type SortKey } from '../../sandbox/model'
  import { frigateBracket } from '../../sandbox/bracket'
  import { viewIcons } from '../../sandbox/view-icons'
  import '../../../styles/sandbox.css'

  const initialContact = scene.contacts[0]!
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
  let notice = $state('固定样例 · 已暂停 · 未连接战斗引擎；运行、单步和策略应用不可用。')
  const selected = $derived(scene.contacts.find(contact => contact.id === selectedId) ?? initialContact)
  const rows = $derived(overview(scene.contacts, team, sort, direction))
  const columns: { key: SortKey; label: string }[] = [
    { key: 'distance', label: '距离' }, { key: 'name', label: '名称' },
    { key: 'type', label: '类型' }, { key: 'speed', label: '速度' },
  ]
  const debugTabs = [{ id: 'memory', name: 'Memory' }, { id: 'observation', name: '观察' }, { id: 'commands', name: '命令' }, { id: 'diagnostics', name: '诊断' }]
  const debugText = $derived(debugTab === 'observation' ? JSON.stringify({ mode: scene.mode, sceneId: scene.sceneId, timeLabel: scene.timeLabel,
    contacts: scene.contacts.filter(contact => contact.team === editorTeam) }, null, 2)
    : language.text(debugTab === 'memory' ? '无引擎 Memory；此处仅为 GUI 草稿。' : debugTab === 'commands' ? '无指令或执行回执；草稿不会运行。' : '未连接战斗/script Host；不使用旧脚本契约。'))

  function sortBy(key: SortKey) {
    direction = sort === key ? -direction : 1
    sort = key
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
      notice = '策略应用不可用；草稿未执行，也未发送至任何引擎。'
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

<main id="sandbox-page" class:workbench-open={showEditor} style:--bracket-image={`url('${frigateBracket}')`} aria-label={language.text('战斗沙盒 · 固定样例')}>
  <div id="viewport" class:top-view={view === 'top'}>
    {#if showGrid}<div class="tactical-grid" aria-hidden="true"></div>{/if}
    <div id="labels">
      {#each scene.contacts as contact (contact.id)}
        <button class="scene-contact" class:selected={selectedId === contact.id} class:blue={contact.team === 'blue'}
          style:left={`${contact.screen.x}%`} style:top={`${contact.screen.y}%`}
          aria-pressed={selectedId === contact.id} aria-label={contact.name} onclick={() => selectedId = contact.id}>
          <img src="rifter-render.png" alt="" draggable="false" />
          <span class="bracket ship-class-icon"></span><span>{contact.name}<small>{language.text('固定样例 · 非实时')}</small></span>
        </button>
      {/each}
    </div>
  </div>
  <div class="sandbox-heading">
    <div class="identity"><span class="emblem">F /</span><h1>{language.text('战斗沙盒')} <em>FIXTURE / DEMO</em></h1></div>
    <a id="exit" href="#library">{language.text('返回 FitLab')} ↗</a>
  </div>

  <aside class="fleet panel" class:panel-folded={folded} aria-label={language.text('战场总览')}>
    <div class="section-title">{language.text('战场总览')} <span>{scene.contacts.length.toString().padStart(2, '0')} CONTACTS</span>
      <button class="window-fold" aria-label={language.text(folded ? '展开窗口' : '折叠窗口')} aria-expanded={!folded} aria-controls="overview-content" onclick={() => folded = !folded}>{folded ? '+' : '−'}</button>
    </div>
    <div id="overview-content" hidden={folded}>
      <nav class="overview-tabs" aria-label={language.text('按阵营筛选总览')}>
        <button aria-pressed={team === null} onclick={() => team = null}>{language.text('全部')}</button>
        {#each scene.teams as faction}<button class:blue={faction.id === 'blue'} class:red={faction.id === 'red'} aria-pressed={team === faction.id} onclick={() => team = faction.id}>{language.text(faction.name)}</button>{/each}
      </nav>
      <div class="overview-columns"><span></span>{#each columns as column}<button class:sorted={sort === column.key} aria-label={`${language.text(column.label)} · ${language.text('排序')}`} onclick={() => sortBy(column.key)}>{language.text(column.label)} <i>{sort === column.key ? direction === 1 ? '▴' : '▾' : ''}</i></button>{/each}</div>
      <div id="roster">
        {#each rows as contact (contact.id)}
          <button class="ship-row" class:blue={contact.team === 'blue'} aria-pressed={selectedId === contact.id} onclick={() => selectedId = contact.id}>
            <span class="ship-class-icon"></span><span class="overview-distance">{observationText(contact.distance)}</span><strong>{contact.name}</strong><small>{language.text(contact.type)}</small><span class="overview-speed">{observationText(contact.speed)}</span>
          </button>
        {/each}
      </div>
      <div class="overview-status">{rows.length} / {scene.contacts.length} {language.text('艘 · 速度 m/s')}</div>
      <div class="scope">{language.text('固定样例 · 非实时战斗')}<details><summary>{language.text('场景来源与范围')}</summary><p>{language.text(scene.provenance)}</p></details></div>
    </div>
  </aside>

  <button id="battle-log-toggle" aria-expanded={showLog} aria-controls="battle-log-panel" onclick={() => showLog = !showLog}>{language.text('战斗记录')} {showLog ? '▴' : '▾'}</button>
  <section id="battle-log-panel" class="panel" hidden={!showLog} aria-label={language.text('战斗记录')}>
    <div class="battle-log-heading"><span>{language.text('战斗记录')}</span><button aria-label={language.text('收起战斗记录')} onclick={() => showLog = false}>{language.text('收起')} ▴</button></div>
    <p class="battle-log-note">{language.text('固定样例 · 无战斗记录')}</p>
    <div id="events" role="log" aria-label={language.text('战斗记录列表')}>{#each scene.events as event}<div><time>{event.time}</time><p>{language.text(event.text)}</p></div>{/each}</div>
  </section>
  <section id="locked-targets" aria-label={language.text('观察舰的锁定目标')}><span>{language.text('锁定目标不可用 · 固定样例')}</span></section>

  <section id="ship-hud" aria-label={language.text('观察舰状态')}>
    <div class="hud-action">{language.text('固定样例 · 导航状态不可用')}</div>
    <div class="hud-caption">{language.text('观察舰')} · <b>{selected.name}</b><small>{language.text('固定观察视角 · 非引擎结果')}</small></div>
    <svg viewBox="0 0 300 230" role="img" aria-label={language.text('护盾、装甲、结构、电容和航速不可用')}>
      <circle cx="150" cy="142" r="62" class="hud-center" />
      {#each [120, 101, 82] as radius, i}
        <g><path class="hud-arc-track" d={`M ${150-radius} 142 A ${radius} ${radius} 0 0 1 ${150+radius} 142`} />
          <text class="hud-layer-value" x="150" y={146-radius}>—</text>
          {#each Array.from({length:39}, (_, n) => Math.PI + (n+1)*Math.PI/40) as angle}<line class="hud-segment-divider" x1={150+(radius-7.5)*Math.cos(angle)} y1={142+(radius-7.5)*Math.sin(angle)} x2={150+(radius+7.5)*Math.cos(angle)} y2={142+(radius+7.5)*Math.sin(angle)} />{/each}
          <title>{language.text(['护盾', '装甲', '结构'][i])} · {language.text('不可用')}</title></g>
      {/each}
      {#each Array.from({length:24}, (_, i) => i*15) as angle}<rect class="hud-cap-cell" x="147.5" y="96" width="5" height="10" rx="1" transform={`rotate(${angle} 150 142)`} />{/each}
      <text x="150" y="136" class="hud-cap-label">{language.text('电容')}</text><text x="150" y="153" id="hud-cap-value">—</text>
      <path class="hud-speed-track" d="M 97 172 Q 150 216 203 172 L 192 197 Q 150 228 108 197 Z" /><text x="150" y="198" id="hud-speed">— m/s</text>
    </svg>
    <nav class="view-tools" aria-label={language.text('战场视角')}>
      <button title={language.text('战术视角')} aria-label={language.text('战术视角')} aria-pressed={view === 'tactical'} onclick={() => view = 'tactical'}><svg viewBox="0 0 32 32" aria-hidden="true">{@html viewIcons.tactical}</svg></button>
      <button title={language.text('俯视')} aria-label={language.text('俯视')} aria-pressed={view === 'top'} onclick={() => view = 'top'}><svg viewBox="0 0 32 32" aria-hidden="true">{@html viewIcons.top}</svg></button>
      <button title={language.text('战术网格')} aria-label={language.text('战术网格')} aria-pressed={showGrid} onclick={() => showGrid = !showGrid}><svg viewBox="0 0 32 32" aria-hidden="true">{@html viewIcons.grid}</svg></button>
      <button id="script" bind:this={scriptButton} title={language.text('策略脚本')} aria-label={language.text('策略脚本')} aria-expanded={showEditor} aria-controls="workbench" onclick={toggleEditor}><svg viewBox="0 0 32 32" aria-hidden="true">{@html viewIcons.script}</svg></button>
    </nav>
  </section>
  <section id="ship-modules" aria-label={language.text('观察舰装备 · 固定空装配')}>
    {#each scene.racks as rack}<div class="module-rack" aria-label={language.text(rack.name)}><small>{language.text(rack.name)}</small>
      {#each Array.from({length:rack.slots}) as _, index}<div class="module-cell" title={`${language.text(rack.name)} ${index+1} · ${language.text('固定空装配')}`}><span class="module-face">—</span><svg viewBox="0 0 52 52" aria-hidden="true"><circle class="module-ring-track" cx="26" cy="26" r="24" /></svg></div>{/each}
    </div>{/each}
  </section>
  <div class="hint">{language.text('固定样例 · 点击舰船选中 · 策略草稿仅在内存中保留')}</div>

  <footer class="panel" class:controls-collapsed={!controls}>
    <div id="simulation-controls" hidden={!controls}>
      <div class="playback"><button id="play" disabled>▶ {language.text('运行')}</button><button id="step" disabled>{language.text('单步 +1s')}</button><button id="restart" onclick={() => { selectedId = initialContact.id; team = null; sort = 'distance'; direction = 1; showGrid = true; view = 'tactical'; notice = '固定样例视图已重置；草稿保留，未运行战斗。' }}>↺ {language.text('重置视图')}</button><strong id="clock">{scene.timeLabel}</strong><select id="speed" aria-label={language.text('目标模拟速度')} disabled><option>1×</option></select><span id="step-count">FIXTURE · PAUSED</span></div>
      <div id="session-status" role="status">{language.text(notice)}</div>
    </div>
    <button id="simulation-controls-toggle" aria-label={language.text(controls ? '收起运行控制' : '展开运行控制')} aria-expanded={controls} aria-controls="simulation-controls" onclick={() => controls = !controls}>{controls ? '▴' : '▾'}</button>
  </footer>

  <section id="workbench" class="panel" hidden={!showEditor} aria-label={language.text('策略脚本 · GUI 草稿')}>
    <div class="workbench-bar"><div class="editor-title"><span class="file-symbol">JS</span><b>strategy.js</b><select id="team-select" aria-label={language.text('编辑哪一方策略')} bind:value={editorTeam} onchange={() => codePosition = 1}>{#each scene.teams as faction}<option value={faction.id}>{language.text(faction.name)} · {faction.id}</option>{/each}</select><small id="draft-state" class:dirty={drafts[editorTeam] !== scene.script}>{language.text(drafts[editorTeam] !== scene.script ? '草稿 · 未应用' : '固定样例草稿')}</small></div>
      <div class="editor-actions"><button id="restore-script" onclick={() => { drafts[editorTeam] = scene.script; codePosition = 1 }}>{language.text('载入示例')}</button><button id="expand-code" onclick={() => apiDialog.showModal()}>{language.text('API 参考')}</button><button id="apply-script" disabled>{language.text('应用策略')} <kbd>Ctrl ↵</kbd></button></div></div>
    <div class="workbench-content"><div class="editor-pane"><textarea id="source-code" bind:this={editor} bind:value={drafts[editorTeam]} spellcheck="false" maxlength="65536" aria-label={language.text('JavaScript 舰队策略')} wrap="off" onkeydown={editKey} onkeyup={() => codePosition = editor.value.slice(0, editor.selectionStart).split('\n').length} onclick={() => codePosition = editor.value.slice(0, editor.selectionStart).split('\n').length}></textarea><div class="editor-status"><span id="code-position">{codePosition} {language.text('行')} · {drafts[editorTeam]!.length} / 65536</span><span>{language.text('JavaScript · 仅内存草稿 · 不执行')}</span></div></div>
      <div class="watch"><div class="debug-tabs" role="tablist" aria-label={language.text('调试数据')}>{#each debugTabs as tab, index}<button role="tab" tabindex={debugTab === tab.id ? 0 : -1} aria-selected={debugTab === tab.id} aria-controls="watch-state" id={`debug-${tab.id}`} onclick={() => debugTab = tab.id} onkeydown={event => debugKey(event, index)}>{language.text(tab.name)}</button>{/each}</div><div id="decision-time">FIXTURE · T+12s · {language.text('未连接')}</div><div id="watch-state" role="tabpanel" aria-labelledby={`debug-${debugTab}`} tabindex="0">{debugText}</div></div></div>
  </section>
  <dialog id="sandbox-api" bind:this={apiDialog} onclose={() => document.getElementById('expand-code')?.focus()}><h2>{language.text('脚本 API 不可用')}</h2><p>{language.text('本页仅为固定 GUI 样例。草稿不会执行或自动保存；Memory、命令和诊断没有引擎数据。真实战斗与脚本 API 由后续 NewFitlab Host 接入提供，不使用旧脚本契约。')}</p><button onclick={() => apiDialog.close()}>{language.text('关闭')}</button></dialog>
</main>
