import type { ElectronApplication, Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export async function hiddenElectronPng(app: ElectronApplication, page: Page, directory: string, file: string) {
  const pngs = resolve('test-results', 'host-catalog-localization')
  await mkdir(pngs, { recursive: true })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  const browserWindow = await app.browserWindow(page)
  const png = await browserWindow.evaluate((window, file) => {
    if (window.isVisible()) throw new Error('Expected the evidence window to stay hidden')
    const contents: Electron.WebContents = window.webContents
    if (!contents.isOffscreen()) throw new Error('Expected offscreen evidence capture')
    return new Promise<string>((resolve, reject) => {
      const paint = (_event: Electron.Event, _dirty: Electron.Rectangle, image: Electron.NativeImage) => {
        if (image.isEmpty()) return
        clearTimeout(deadline)
        contents.off('paint', paint)
        resolve(image.toPNG().toString('base64'))
      }
      const deadline = setTimeout(() => {
        contents.off('paint', paint)
        reject(new Error(`Timed out waiting for evidence: ${file}`))
      }, 5000)
      contents.on('paint', paint)
      contents.invalidate()
    })
  }, file)
  const image = Buffer.from(png, 'base64')
  await writeFile(join(directory, file), image, { flag: 'wx' })
  await writeFile(join(pngs, file), image)
}
