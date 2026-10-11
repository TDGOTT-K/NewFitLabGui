<script lang="ts">
  import { language } from '../settings/language.svelte'
  import { tick } from 'svelte'
  import { decodeFitCodes, evaluationLimit, exportV2 } from '../share/codec'
  import { splitCodes } from '../share/frames'
  import type { PortableFit } from '../share/types'
  import { workbench } from '../workbench/store.svelte'

  let { open = $bindable(false), mode = 'import' }: { open?: boolean; mode?: 'import' | 'export' } = $props()
  let dialog: HTMLDialogElement
  let textarea: HTMLTextAreaElement
  let origin: HTMLElement | null = null
  let codes = $state('')
  let status = $state('')
  let statusParams = $state({ format: '', limit: '' })
  let candidate = $state.raw<PortableFit | null>(null)
  let busy = $state(false)
  let generation = 0
  $effect(() => {
    if (open && !dialog.open) {
      origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
      codes = ''; candidate = null; status = ''; busy = false; generation++
      dialog.showModal()
      void tick().then(() => textarea.focus())
      if (mode === 'export') void generate()
    } else if (!open && dialog.open) dialog.close()
  })
  function close() { generation++; busy = false; candidate = null; open = false; origin?.focus() }
  function reset() { generation++; candidate = null; busy = false; status = '分享码已变化，请重新解析。' }
  async function parse() {
    const current = ++generation; candidate = null; busy = true; status = '正在解析…'
    try {
      const fit = await decodeFitCodes(splitCodes(codes))
      if (current !== generation || !dialog.open) return
      candidate = fit
      statusParams = { format: fit.format, limit: evaluationLimit(fit) ?? '物品身份和装配合法性待 Host 校验' }
      status = '{format} 结构解析完成；{limit}。未写入存档。'
    } catch (error) { if (current === generation) status = error instanceof Error ? error.message : '分享码无效' }
    finally { if (current === generation) busy = false }
  }
  async function generate() {
    const current = ++generation; busy = true
    try {
      const result = await exportV2($state.snapshot(workbench.fit), $state.snapshot(workbench.fitting), workbench.fit.characterName)
      if (current === generation && dialog.open) { codes = result.join('\n'); status = '已生成 EVF2（文本前缀 EVFB:），包含名称、备注、标签和技能快照；可选择文本复制。' }
    } catch (error) { if (current === generation) status = error instanceof Error ? error.message : '导出失败' }
    finally { if (current === generation) busy = false }
  }
  function apply() {
    if (!candidate || busy) return
    workbench.importShare(candidate)
    dialog.close(); open = false
    window.location.hash = '#fitting'
  }
</script>

<dialog class="share-dialog" bind:this={dialog} aria-label={mode === 'import' ? language.text("导入分享码") : language.text("导出 EVF2 分享码")} onclose={close}>
  <div class="heading"><b>{mode === 'import' ? language.text("导入分享码") : language.text("导出 EVF2 分享码")}</b><button aria-label={language.text("关闭分享码")} onclick={() => dialog.close()}>×</button></div>
  {#if mode === 'import'}
    <p>{language.text("粘贴 EVF4、EVFL1 或 EVFB:（EVF2 / EVF3）码；多片用换行分隔。图片扫描尚未接入。")}</p>
    <p>{language.text("解析仅检查传输与便携数据结构，不保证引擎兼容。导入创建本窗口新草稿，装备快照只读；名称、标签与备注可编辑，可撤销。不读取或写入个人存档。选择另一装配、关闭或重新载入会丢失导入草稿。")}</p>
  {:else}
    <p>{language.text("明确导出 EVF2，仅支持基础槽位、无人机、货舱与技能快照。无法表达的方案、变异、晶体、舰载机或规则绑定会拒绝导出，不会降级。图片 / EVF4 导出尚未接入。")}</p>
  {/if}
  <textarea aria-label={language.text("分享码")} maxlength="60000" spellcheck="false" readonly={mode === 'export'} bind:this={textarea} bind:value={codes} oninput={reset}></textarea>
  {#if mode === 'import'}<button disabled={busy || !codes.trim()} onclick={parse}>{language.text("解析分享码")}</button>{/if}
  <p role="status">{status ? language.t(status, { format: statusParams.format, limit: language.text(statusParams.limit) }) : language.text("仅保留于本窗口，关闭或重新载入会丢失导入草稿。")}</p>
  {#if candidate}
    <section aria-label={language.text("分享码预览")}><h3>{candidate.name}</h3><p>{language.text("舰船 ID")} {candidate.hullTypeId} · {candidate.slots.filter(s => s.typeId !== null).length} {language.text("件装备 ·")} {candidate.drones.length} {language.text("项无人机 ·")} {candidate.cargo?.length ?? language.text("未声明")} {language.text("项货舱")}</p><p>{candidate.notes}</p></section>
    <button onclick={apply}>{language.text("导入为本窗口新草稿")}</button>
  {/if}
</dialog>

<style>
  dialog { width: min(640px, calc(100vw - 40px)); max-height: calc(100vh - 60px); overflow: auto; padding: 20px; border: 1px solid var(--line); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--dialog-backdrop); }
  .heading { display: flex; justify-content: space-between; align-items: center; }
  p { font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; white-space: pre-wrap; }
  textarea { display: block; width: 100%; min-height: 180px; margin: 12px 0; padding: 10px; border: 1px solid var(--line); color: var(--text); background: var(--bg); resize: vertical; }
  section { border-top: 1px solid var(--line); }
</style>
