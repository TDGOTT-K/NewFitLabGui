<script lang="ts">
  import { theme } from '../theme.svelte'
  import { language, languages } from '../settings/language.svelte'

  let dialog: HTMLDialogElement
  let opener: HTMLElement | null = null
  export function open() {
    if (dialog.open) return
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.showModal()
  }
  function restoreFocus() { opener?.focus() }
  function keepFocusInside(event: KeyboardEvent) {
    if (event.key !== 'Tab') return
    const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled):not([hidden]), select:not(:disabled)')]
    const first = controls[0], last = controls.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }
  const storageUnavailable = '存储后端尚未接入；不会读取、打开或迁移当前目录。'
  const updatesUnavailable = '更新后端尚未接入，暂不能检查、下载或安装更新。'
</script>

<dialog bind:this={dialog} id="flow-dialog" aria-labelledby="settings-title" onclose={restoreFocus} onkeydown={keepFocusInside}>
  <div class="flow-head">
    <b id="settings-title" lang={language.current}>{language.text('设置')}</b>
    <button type="button" lang={language.current} aria-label={language.text('关闭')} onclick={() => dialog.close()}>×</button>
  </div>
  <div class="flow-body">
    <div class="app-settings-row">
      <label for="settings-language" lang={language.current}>{language.text('界面语言')}</label>
      <select id="settings-language" translate="no" value={language.current}
        onchange={event => language.set(event.currentTarget.value)}>
        {#each Object.entries(languages) as [value, label] (value)}
          <option {value} lang={value}>{label}</option>
        {/each}
      </select>
    </div>
    <div class="app-settings-row">
      <label for="settings-theme" lang={language.current}>{language.text('界面主题')}</label>
      <select id="settings-theme" lang={language.current} value={theme.light ? 'light' : 'dark'}
        onchange={event => theme.setLight(event.currentTarget.value === 'light')}>
        <option value="dark">{language.text('夜间')}</option>
        <option value="light">{language.text('日间')}</option>
      </select>
    </div>
    <section class="storage-settings" aria-labelledby="storage-title">
      <h3 id="storage-title" lang={language.current}>{language.text('数据存储目录')}</h3>
      <p class="profile-note">{language.text("装配、角色、授权配置和计算引擎状态存放于此。浏览器缓存由浏览器管理。")}</p>
      <div id="storage-settings-form" title={language.text(storageUnavailable)}>
        <input id="storage-directory" aria-labelledby="storage-title" aria-describedby="storage-status"
          value={language.text("暂不可用")} disabled />
        <div class="storage-actions">
          <button type="button" id="storage-choose" hidden disabled>{language.text("选择文件夹")}</button>
          <button type="button" id="storage-open" disabled title={language.text(storageUnavailable)}>{language.text("在文件浏览器中打开")}</button>
          <button type="button" id="storage-migrate" disabled title={language.text(storageUnavailable)}>{language.text("迁移到此目录")}</button>
        </div>
      </div>
      <p id="storage-status" class="sr-only">{language.text(storageUnavailable)}</p>
    </section>
    <section class="storage-settings" id="app-update-settings" aria-labelledby="update-title">
      <h3 id="update-title" lang={language.current}>{language.text('应用更新')}</h3>
      <p data-update-version>{language.text("版本暂不可用")}</p>
      <p data-update-status role="status">{language.text(updatesUnavailable)}</p>
      <ul data-update-notes></ul>
      <div class="storage-actions">
        <button type="button" data-update-check disabled title={language.text(updatesUnavailable)}>{language.text("检查更新")}</button>
        <button type="button" data-update-center disabled title={language.text(updatesUnavailable)}>{language.text("前往下载中心")}</button>
      </div>
      <p class="profile-note">{language.text("更新和备份尚未接入；不会下载、安装或修改数据。")}</p>
    </section>
    <section class="storage-settings" aria-labelledby="announcements-title">
      <h3 id="announcements-title" lang={language.current}>{language.text('公告')}</h3>
      <p class="announcement-status" data-announcement-status role="status">{language.text("公告暂不可用，未读取公告或未读状态")}</p>
      <div class="storage-actions">
        <button type="button" disabled title={language.text("公告后端尚未接入")}>{language.text("查看公告")}</button>
      </div>
    </section>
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
