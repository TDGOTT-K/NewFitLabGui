import { expect, test, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalogs } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import { expectedQuitClickInterruption, type QuitConsentProof } from '../helpers/quit-consent'

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'new', 'GUI interaction only') })

// Keep this browser fixture independent of renderer runtime modules: importing
// the rune store's types also pulls its implementation into the Node-only check.
const first = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic {name} $&',
  notes: '', tags: [], characterName: 'Synthetic pilot', request: { schemaVersion: 'fit-eval-v1',
    hullTypeId: fixture.fits[0]!.shipId, modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }
type SyntheticBridge = {
  list(): Promise<unknown>
  save(fit: typeof first): Promise<unknown>
  select(id: string): Promise<unknown>
  delete(): Promise<unknown>
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`draft guard ${locale}/${theme}: same-record cancel, save, failed save and opaque retained state`, async ({ page }, info) => {
    await page.addInitScript(({ first, locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
      let library = { version: 1 as const, fits: [first], selectedId: first.id }
      const harness = window as unknown as { draftSaves: number; rejectDraftSave: boolean; fitlabPersonalFits: SyntheticBridge }
      harness.draftSaves = 0; harness.rejectDraftSave = false
      harness.fitlabPersonalFits = {
        list: async () => ({ ok: true, library: structuredClone(library) }),
        save: async fit => {
          harness.draftSaves++
          if (harness.rejectDraftSave) return { ok: false, code: 'LIBRARY_IO' }
          library = { version: 1, fits: [structuredClone(fit)], selectedId: fit.id }
          return { ok: true, library: structuredClone(library) }
        },
        select: async id => { library.selectedId = id; return { ok: true, library: structuredClone(library) } },
        delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
      }
    }, { first, locale, theme })
    await page.goto('/#library')
    await expect(page.locator('#editor-page h1')).toHaveText(first.name)
    const copy = catalogs[locale]
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill('Unsaved <b>{name} $&</b>')
    await page.locator('.fit-name-input').press('Enter')
    await page.locator('#fit-library').click()
    await page.locator(`[data-fit-id="${first.id}"]`).click()
    const dialog = page.locator('#draft-transition-dialog')
    await expect(dialog).toBeVisible()
    await expect(page).toHaveURL(/#library$/)
    await expect(dialog.getByRole('button', { name: copy['draftGuard.cancel'], exact: true })).toBeFocused()
    const before = await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      const libraryPath = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
      return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
        selectedId: personalLibrary.selectedId, fits: personalLibrary.fits,
        saves: (window as unknown as { draftSaves: number }).draftSaves })
    })
    const bounds = await dialog.evaluate(root => {
      const failures: string[] = [], parent = root.getBoundingClientRect()
      for (const element of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkVisibilityCSS: true })) continue
        const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
        if (rect.left < 0 || rect.right > innerWidth || rect.left < parent.left || rect.right > parent.right || element.scrollWidth > element.clientWidth) failures.push(element.id || element.tagName)
        if (element.textContent?.trim() && (['hidden', 'clip'].includes(style.overflowX) || style.textOverflow === 'ellipsis')) failures.push('masked')
        for (const child of element.childNodes) if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
          const range = document.createRange(); range.selectNodeContents(child)
          for (const text of range.getClientRects()) if (text.left < rect.left || text.right > rect.right) failures.push(`text:${element.id || element.tagName}:${text.left},${text.right} outside ${rect.left},${rect.right}`)
        }
      }
      return failures
    })
    expect(bounds).toEqual([])
    const shot = info.outputPath(`settings-draft-guard-${locale}-${theme}.png`)
    await page.screenshot({ path: shot }); await info.attach('draft guard', { path: shot, contentType: 'image/png' })
    const alternate = locale === 'en' ? 'ja' : 'en'
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
      language.set(locale)
    }, alternate)
    await expect(dialog.locator('h2')).toHaveText(catalogs[alternate]['draftGuard.title'])
    await expect(dialog.locator('#draft-transition-description')).toContainText('Unsaved <b>{name} $&</b>')
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
      language.set(locale)
    }, locale)
    await expect(dialog.locator('h2')).toHaveText(copy['draftGuard.title'])
    await page.keyboard.press('Escape')
    expect(await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      const libraryPath = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
      return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
        selectedId: personalLibrary.selectedId, fits: personalLibrary.fits,
        saves: (window as unknown as { draftSaves: number }).draftSaves })
    })).toBe(before)
    await page.locator(`[data-fit-id="${first.id}"]`).click()
    await page.evaluate(() => { (window as unknown as { rejectDraftSave: boolean }).rejectDraftSave = true })
    await dialog.getByRole('button', { name: copy['draftGuard.save'], exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(page).toHaveURL(/#library$/)
    const failedShot = info.outputPath(`settings-draft-guard-${locale}-${theme}-save-failed.png`)
    await page.screenshot({ path: failedShot }); await info.attach('draft guard save failed', { path: failedShot, contentType: 'image/png' })
    await page.evaluate(() => { (window as unknown as { rejectDraftSave: boolean }).rejectDraftSave = false })
    await dialog.getByRole('button', { name: copy['draftGuard.save'], exact: true }).click()
    await expect(page).toHaveURL(/#fitting$/)
    await expect(page.locator('#editor-page h1')).toHaveText('Unsaved <b>{name} $&</b>')
    expect(await page.evaluate(() => (window as unknown as { draftSaves: number }).draftSaves)).toBe(2)
  })

  test(`draft guard ${locale}/${theme}: metadata-only browser cannot save a full draft`, async ({ page }, info) => {
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await page.goto('/#fitting')
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      await workbench.newPersonal(587, 'Synthetic browser {name} $&')
      void workbench.requestQuit()
    })
    const dialog = page.locator('#draft-transition-dialog'), copy = catalogs[locale]
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('#draft-save-unavailable')).toHaveText(copy['draftGuard.saveUnavailable'])
    await expect(dialog.locator('[data-draft-choice="save"]')).toBeDisabled()
    await expect(dialog.locator('[data-draft-choice="cancel"]')).toBeEnabled()
    await expect(dialog.locator('[data-draft-choice="discard"]')).toBeEnabled()
    expect(await dialog.evaluate(root => [root, ...root.querySelectorAll<HTMLElement>('*')].filter(element =>
      element instanceof HTMLElement && element.checkVisibility({ checkVisibilityCSS: true }) &&
      (element.scrollWidth > element.clientWidth || element.getBoundingClientRect().left < 0 || element.getBoundingClientRect().right > innerWidth)
    ).map(element => element.tagName))).toEqual([])
    const shot = info.outputPath(`settings-draft-guard-${locale}-${theme}-save-unavailable.png`)
    await page.screenshot({ path: shot }); await info.attach('draft guard save unavailable', { path: shot, contentType: 'image/png' })
    await dialog.locator('[data-draft-choice="cancel"]').click()
    expect(await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      return { name: workbench.fit.name, dirty: workbench.dirty, quitApproved: workbench.quitApproved }
    })).toEqual({ name: 'Synthetic browser {name} $&', dirty: true, quitApproved: false })
  })
}

for (const choice of ['save', 'discard'] as const) {
  test(`leaving fitting retains its sole pending edit until explicit ${choice}`, async ({ page }) => {
    await page.addInitScript(first => {
      let library = { version: 1 as const, fits: [first], selectedId: first.id }
      const harness = window as unknown as { draftSaves: number; fitlabPersonalFits: SyntheticBridge }
      harness.draftSaves = 0
      harness.fitlabPersonalFits = {
        list: async () => ({ ok: true, library: structuredClone(library) }),
        save: async fit => {
          harness.draftSaves++
          library = { version: 1, fits: [structuredClone(fit)], selectedId: fit.id }
          return { ok: true, library: structuredClone(library) }
        },
        select: async id => { library.selectedId = id; return { ok: true, library: structuredClone(library) } },
        delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
      }
    }, first)
    await page.goto('/#library')
    await expect(page.locator('#editor-page h1')).toHaveText(first.name)
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      const gate = new Promise<void>(resolve => {
        ;(window as unknown as { releaseDraftLookup: () => void }).releaseDraftLookup = resolve
      })
      workbench.catalogClient = {
        search: async () => ({ source: 'engine', items: [] }),
        type: async () => { await gate; return { status: 'available', value: {
          typeId: 34, name: 'Synthetic cargo', englishName: 'Synthetic cargo', groupId: 0, path: [],
        } } },
        rack: async () => ({ status: 'unavailable', reason: 'synthetic' }),
        charges: async () => ({ status: 'available', value: [] }),
        requirements: async () => ({ status: 'available', value: [] }),
      }
      void workbench.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    })
    const state = () => page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      return { dirty: workbench.dirty, cargo: workbench.input.cargo, past: workbench.past.length,
        name: workbench.fit.name, saves: (window as unknown as { draftSaves: number }).draftSaves }
    })
    const pending = await state()
    expect(pending).toEqual({ dirty: true, cargo: null, past: 0, name: first.name, saves: 0 })
    await page.locator('#fit-library').click()
    await expect(page.locator('#editor-page')).not.toBeVisible()
    expect(await state()).toEqual(pending)
    await page.locator(`[data-fit-id="${first.id}"]`).click()
    const consent = page.locator('#draft-transition-dialog')
    await expect(consent).toBeVisible()
    await consent.locator('[data-draft-choice="cancel"]').click()
    await expect(page).toHaveURL(/#library$/)
    expect(await state()).toEqual(pending)
    if (choice === 'save') {
      await page.evaluate(() => (window as unknown as { releaseDraftLookup: () => void }).releaseDraftLookup())
      await expect.poll(async () => (await state()).cargo).toEqual([{ typeId: 34, quantity: 1 }])
      expect((await state()).dirty).toBe(true)
    }
    await page.locator(`[data-fit-id="${first.id}"]`).click()
    await expect(consent).toBeVisible()
    await consent.locator(`[data-draft-choice="${choice}"]`).click()
    await expect(page).toHaveURL(/#fitting$/)
    if (choice === 'discard') {
      await page.evaluate(() => (window as unknown as { releaseDraftLookup: () => void }).releaseDraftLookup())
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }
    expect(await state()).toEqual({ dirty: false, cargo: choice === 'save' ? [{ typeId: 34, quantity: 1 }] : null,
      past: choice === 'save' ? 1 : 0, name: first.name, saves: choice === 'save' ? 1 : 0 })
  })
}

// Pinned Playwright 1.55 in-process driver instrumentation, not an application
// delay. Deliver the real mouse release, but withhold its protocol acknowledgement
// until target disposal rejects the pending command. All other traffic, including
// trusted-click telemetry, close/exit events and the product IPC, flows normally.
function holdClickCompletion(page: Page, order: string[]) {
  type Message = { id?: number }
  type Session = { send(method: string, params: { type?: string }): Promise<unknown>; _onMessage(message: Message): void;
    _connection: { _lastId: number }; _callbacks: Map<number, unknown> }
  // The offline fixture launcher only exposes launch. Use the live page's connection.
  const connection = (page as unknown as { _connection: {
    toImpl(page: Page): { delegate: { rawMouse: { _client: Session } } }
  } })._connection
  const session = connection.toImpl(page).delegate.rawMouse._client
  const send = session.send, onMessage = session._onMessage
  let releaseId: number | undefined, held: Message | undefined
  session.send = function (method, params) {
    if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') {
      releaseId = this._connection._lastId + 1; order.push('mouse-release-sent')
    }
    return send.call(this, method, params)
  }
  session._onMessage = function (message) {
    if (message.id === releaseId && releaseId !== undefined) {
      held = message; order.push('mouse-release-acknowledgement-held'); return
    }
    onMessage.call(this, message)
  }
  return () => {
    session.send = send; session._onMessage = onMessage
    if (held?.id && session._callbacks.has(held.id)) onMessage.call(session, held)
  }
}

for (const action of ['window-close', 'app-quit'] as const) for (const choice of ['cancel', 'discard', 'save'] as const)
for (const heldCompletion of action === 'app-quit' && choice === 'discard' ? [false, true] : [false]) {
  test(`real Electron ${action}: draft ${choice} before close, synthetic disk/restart proof${heldCompletion ? ' with held mouse-release acknowledgement' : ''}`, async ({ baseURL }, info) => {
    const directory = await mkdtemp(join(tmpdir(), 'newfitlab-draft-quit-'))
    const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))
    delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_ENGINE_DLL; delete env.FITLAB_MARKET_CONSENT
    env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory
    env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_draft_guard_engine__'
    let app = await _electron.launch({ args: ['.'], env })
    try {
      const initialProcess = app.process()
      let page = await app.firstWindow()
      await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
      await expect(page.locator('#new-personal-fit')).toBeVisible()
      expect(await page.evaluate(first => (window as unknown as { fitlabPersonalFits: SyntheticBridge }).fitlabPersonalFits.save(first), first)).toMatchObject({ ok: true })
      await page.reload(); await expect(page.locator('#editor-page h1')).toHaveText(first.name)
      await page.locator('#rename-fit').click(); await page.locator('.fit-name-input').fill('Quit synthetic edited')
      await page.locator('.fit-name-input').press('Enter')
      // Observe only: retain the actual main guard and its sender/id checks.
      // Stdout survives renderer disposal; it is not an alternative IPC route.
      let mainOutput = ''
      initialProcess.stdout!.on('data', data => { mainOutput += data.toString() })
      await app.evaluate(({ BrowserWindow, ipcMain }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents, send = contents.send
        const record = (value: unknown) => process.stdout.write(`QUIT-CONSENT-PROOF ${JSON.stringify(value)}\n`)
        contents.send = function (channel, ...args) {
          if (channel === 'fitlab:draft-close-request') record({ request: args[0] })
          send.call(this, channel, ...args)
        }
        ipcMain.on('fitlab:draft-close-reply', (event, reply) => {
          if (event.sender === contents && reply?.approved === true) record({ approval: reply.id })
        })
      })
      if (action === 'window-close') await page.locator('.window-close').click()
      else await app.evaluate(({ app }) => { app.quit() })
      await expect(page.locator('#draft-transition-dialog')).toBeVisible()
      if (choice === 'cancel') {
        await page.locator('[data-draft-choice="cancel"]').click()
        await expect(page.locator('#editor-page h1')).toHaveText('Quit synthetic edited')
        expect(JSON.parse(await readFile(join(directory, 'newfitlab-gui', 'personal-fits.v1.json'), 'utf8')).fits[0]).toEqual(first)
        await page.locator('#save-fit').click(); await expect(page.locator('#save')).toHaveText(catalogs['zh-CN']['personal.saved'])
        await app.close()
      } else {
        const order: string[] = [], activations: { choice: string; trusted: boolean; active: boolean }[] = []
        await page.exposeFunction('recordQuitConsent', (activation: typeof activations[number]) => {
          activations.push(activation); order.push('trusted-consent-delivered')
        })
        await page.evaluate(() => document.addEventListener('click', event => {
          const button = (event.target as Element).closest<HTMLButtonElement>('[data-draft-choice]')
          if (button) void (window as unknown as { recordQuitConsent(value: unknown): Promise<void> }).recordQuitConsent({
            choice: button.dataset.draftChoice, trusted: event.isTrusted, active: navigator.userActivation.isActive,
          })
        }, { capture: true }))
        let crashed = false
        page.once('crash', () => { crashed = true; order.push('renderer-crashed') })
        page.once('close', () => order.push('page-closed'))
        initialProcess.once('exit', (code, signal) => order.push(`process-exit:${code}:${signal}`))
        const closed = app.waitForEvent('close')
        void closed.then(() => order.push('application-closed'))
        const restore = heldCompletion ? holdClickCompletion(page, order) : () => {}
        let clickError: unknown
        try {
          await page.locator(`[data-draft-choice="${choice}"]`).click()
          order.push('click-completed')
        } catch (error) {
          clickError = error; order.push('click-rejected')
          if (!(error instanceof Error) || !/^locator\.click: Target page, context or browser has been closed(?:\r?\n|$)/.test(error.message)) throw error
        } finally { restore() }
        await closed
        await expect.poll(() => initialProcess.exitCode).toBe(0)
        const mainEvents = mainOutput.split(/\r?\n/).filter(line => line.startsWith('QUIT-CONSENT-PROOF '))
          .map(line => JSON.parse(line.slice('QUIT-CONSENT-PROOF '.length)) as { request?: { id: string; kind: string }; approval?: string })
        const proof: QuitConsentProof = { choice, activations, closed: true, crashed,
          requests: mainEvents.flatMap(event => event.request ? [event.request] : []),
          approvals: mainEvents.flatMap(event => event.approval ? [event.approval] : []),
          exitCode: initialProcess.exitCode, signalCode: initialProcess.signalCode }
        console.log('Consent close event order:', { action, heldCompletion, order, proof, clickError: clickError instanceof Error ? clickError.message : null })
        await info.attach('consent-close-event-order', { body: JSON.stringify({ order, proof }), contentType: 'application/json' })
        if (clickError && !expectedQuitClickInterruption(clickError, proof)) throw clickError
        expect(activations).toEqual([{ choice, trusted: true, active: true }])
        expect(proof.requests).toEqual([{ id: expect.any(String), kind: action === 'app-quit' ? 'quit' : 'close' }])
        expect(proof.approvals).toEqual([proof.requests[0]!.id])
        expect(proof.crashed).toBe(false); expect(proof.signalCode).toBeNull()
        if (heldCompletion) {
          // A response may already be lost on the wire when the target closes;
          // either way this actual release remains unacknowledged until disposal.
          expect(order).toContain('mouse-release-sent')
          expect(order).toContain('click-rejected')
          expect(order.indexOf('trusted-consent-delivered')).toBeLessThan(order.indexOf('page-closed'))
          expect(order.indexOf('page-closed')).toBeLessThan(order.indexOf('click-rejected'))
        }
      }
      await expect.poll(() => initialProcess.exitCode).toBe(0)
      app = await _electron.launch({ args: ['.'], env }); page = await app.firstWindow()
      await expect(page.locator('#editor-page h1')).toHaveText(choice === 'discard' ? first.name : 'Quit synthetic edited')
      const disk = JSON.parse(await readFile(join(directory, 'newfitlab-gui', 'personal-fits.v1.json'), 'utf8'))
      expect(disk.fits[0]).toEqual({ ...first, name: choice === 'discard' ? first.name : 'Quit synthetic edited' })
    } finally { await app.close(); await rm(directory, { recursive: true, force: true }) }
  })
}

test('real Electron fitting consent does not bypass Characters veto or approve a later close', async ({ baseURL }) => {
  const directory = await mkdtemp(join(tmpdir(), 'newfitlab-draft-character-veto-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_ENGINE_DLL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_draft_guard_engine__'
  let app = await _electron.launch({ args: ['.'], env })
  try {
    const initialProcess = app.process()
    let page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await expect(page.locator('#new-personal-fit')).toBeVisible()
    expect(await page.evaluate(first => (window as unknown as { fitlabPersonalFits: SyntheticBridge }).fitlabPersonalFits.save(first), first)).toMatchObject({ ok: true })
    await page.reload(); await expect(page.locator('#editor-page h1')).toHaveText(first.name)
    await page.locator('#rename-fit').click(); await page.locator('.fit-name-input').fill('Both editors synthetic')
    await page.locator('.fit-name-input').press('Enter')
    await page.locator('a[href="#characters"]').click()
    await page.getByRole('button', { name: '新增角色或文件夹' }).click()
    await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
    await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('Unsaved synthetic pilot')
    await page.getByRole('button', { name: '创建', exact: true }).click()
    await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeVisible()
    // Electron owns the unload veto. Do not attempt to dismiss a nonexistent
    // Chromium dialog or call preventDefault on will-prevent-unload in main.
    page.on('dialog', () => {})
    await app.evaluate(({ BrowserWindow }) => {
      Object.assign(globalThis, { draftCharacterVetoes: 0 })
      BrowserWindow.getAllWindows()[0]!.webContents.on('will-prevent-unload', () => {
        const state = globalThis as unknown as { draftCharacterVetoes: number }
        state.draftCharacterVetoes++
      })
    })
    await page.locator('.window-close').click()
    await expect(page.locator('#draft-transition-dialog')).toBeVisible()
    await page.locator('[data-draft-choice="discard"]').click()
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { draftCharacterVetoes: number }).draftCharacterVetoes)).toBe(1)
    expect(initialProcess.exitCode).toBeNull()
    await expect.poll(() => page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      return { name: workbench.fit.name, dirty: workbench.dirty, quitApproved: workbench.quitApproved }
    })).toEqual({ name: 'Both editors synthetic', dirty: true, quitApproved: false })
    expect(JSON.parse(await readFile(join(directory, 'newfitlab-gui', 'personal-fits.v1.json'), 'utf8')).fits[0]).toEqual(first)
    expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.characters.v1'))).toBeNull()
    await page.getByRole('button', { name: '保存修改', exact: true }).click()
    await page.locator('.window-close').click()
    await expect(page.locator('#draft-transition-dialog')).toBeVisible()
    const closed = app.waitForEvent('close')
    await page.locator('[data-draft-choice="save"]').click(); await closed
    await expect.poll(() => initialProcess.exitCode).toBe(0)
    app = await _electron.launch({ args: ['.'], env }); page = await app.firstWindow()
    await expect(page.locator('#editor-page h1')).toHaveText('Both editors synthetic')
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('newfitlab.gui.characters.v1')))!)).toMatchObject({
      characters: [{ name: 'Unsaved synthetic pilot', profile: { defaultLevel: 0, levels: {} } }], folders: [],
    })
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }) }
})
