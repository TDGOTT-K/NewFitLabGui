import { expect, test } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import packageInfo from '../../package.json' with { type: 'json' }

const expectedAppearance: Record<Language, string[]> = {
  'zh-CN': ['设置', '界面语言', '界面主题', '夜间', '日间'],
  'zh-TW': ['設定', '界面語言', '界面主題', '夜間', '日間'],
  en: ['Settings', 'Interface language', 'Interface theme', 'Night', 'Day'],
  ja: ['設定', '表示言語', '表示テーマ', '夜間', '昼間'],
  de: ['Einstellungen', 'Oberflächensprache', 'Oberflächendesign', 'Nacht', 'Tag'],
  ru: ['Настройки', 'Язык интерфейса', 'Тема интерфейса', 'Ночь', 'День'],
  fr: ['Paramètres', 'Langue de l’interface', 'Thème de l’interface', 'Nuit', 'Jour'],
}

for (const locale of Object.keys(languages) as Language[]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`keyed settings ${locale}/${theme}: copy, reactivity, boundaries and no overflow`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'new', 'Review screenshots are not frozen references')
      await page.goto('/#library')
      const fixture = await page.locator('.library-fit-identity b').textContent()
      await page.getByRole('link', { name: '设置', exact: true }).click()
      const before = await page.evaluate(() => ({ ...localStorage }))
      await page.locator('#settings-language').selectOption(locale)
      await page.locator('#settings-theme').selectOption(theme)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await expect(page.locator('html')).toHaveClass(theme === 'light' ? /light/ : /^(?!.*light)/)
      const [title, language, appearance, dark, light] = expectedAppearance[locale]
      await expect(page.locator('#settings-title')).toHaveText(title!)
      await expect(page.locator('label[for=settings-language]')).toHaveText(language!)
      await expect(page.locator('label[for=settings-theme]')).toHaveText(appearance!)
      await expect(page.locator('#settings-theme option')).toHaveText([dark!, light!])
      await expect(page.locator('#settings-language option')).toHaveText(Object.values(languages))
      const catalog = catalogs[locale]
      const selectors = {
        'settings.storage.title': '#storage-title', 'settings.storage.note': '.storage-settings .profile-note >> nth=0',
        'settings.storage.open': '#storage-open', 'settings.storage.migrate': '#storage-migrate',
        'settings.updates.title': '#update-title',
        'settings.updates.unavailable': '[data-update-status]', 'settings.updates.check': '[data-update-check]',
        'settings.updates.download': '[data-update-center]', 'settings.updates.note': '#app-update-settings .profile-note',
        'settings.announcements.title': '#announcements-title', 'settings.announcements.unavailable': '[data-announcement-status]',
        'settings.announcements.view': '.storage-settings:last-of-type button',
      } as const
      for (const [key, selector] of Object.entries(selectors)) {
        await expect(page.locator(selector)).toHaveText(catalog[key as keyof typeof selectors])
      }
      await expect(page.locator('[data-update-version]')).toHaveText(t(locale, 'settings.updates.currentVersion', { version: packageInfo.version }))
      await expect(page.locator('#storage-directory')).toHaveValue(catalog['settings.unavailable'])
      await expect(page.locator('#storage-status')).toHaveText(catalog['settings.storage.unavailable'])
      await expect(page.locator('#storage-open')).toHaveAttribute('title', catalog['settings.storage.unavailable'])
      await expect(page.locator('#flow-dialog .storage-settings:last-of-type button')).toHaveAttribute('title', catalog['settings.announcements.disconnected'])
      await expect(page.locator('#flow-dialog .flow-head button')).toHaveAttribute('aria-label', catalog['settings.close'])
      await expect(page.locator('#settings-language-summary')).toContainText(languages[locale])
      await expect(page.locator('#settings-language-summary')).toContainText(new Intl.NumberFormat(locale).format(7))
      await expect(page.locator('#settings-language-summary')).not.toContainText('{count')
      await expect(page.locator('[data-update-center]')).toBeEnabled()
      for (const selector of ['#storage-directory', '#storage-open', '#storage-migrate', '[data-update-check]', '.storage-settings:last-of-type button']) {
        await expect(page.locator(selector)).toBeDisabled()
      }
      const overflow = await page.locator('#flow-dialog').evaluate(dialog => {
        const body = dialog.querySelector<HTMLElement>('.flow-body')!
        const bounds = body.getBoundingClientRect()
        return [...dialog.querySelectorAll<HTMLElement>('.flow-body, .app-settings-row, label, select, h3, .profile-note, .storage-actions, .storage-actions button, [data-update-version], [data-update-status], [data-announcement-status]')]
          .filter(element => element.getBoundingClientRect().width > 0)
          .filter(element => element.scrollWidth > element.clientWidth + 1 || element.getBoundingClientRect().right > bounds.right + 1 || element.getBoundingClientRect().left < bounds.left - 1)
          .map(element => element.id || element.className || element.tagName)
      })
      expect(overflow).toEqual([])
      await page.locator('#flow-dialog .flow-body').evaluate(body => { body.scrollTop = 0 })
      const screenshot = testInfo.outputPath(`settings-${locale}-${theme}.png`)
      await page.locator('#flow-dialog').screenshot({ path: screenshot })
      await testInfo.attach(`settings-${locale}-${theme}`, { path: screenshot, contentType: 'image/png' })
      const scrolled = await page.locator('#flow-dialog .flow-body').evaluate(body => {
        if (body.scrollHeight <= body.clientHeight) return false
        body.scrollTop = body.scrollHeight
        return true
      })
      if (scrolled) {
        const bottom = testInfo.outputPath(`settings-${locale}-${theme}-bottom.png`)
        await page.locator('#flow-dialog').screenshot({ path: bottom })
        await testInfo.attach(`settings-${locale}-${theme}-bottom`, { path: bottom, contentType: 'image/png' })
      }
      const after = await page.evaluate(() => ({ ...localStorage }))
      expect({ ...after, 'fitlab-language': before['fitlab-language'], 'fitlab.theme': before['fitlab.theme'] }).toEqual({ ...before, 'fitlab-language': before['fitlab-language'], 'fitlab.theme': before['fitlab.theme'] })
      await expect(page.locator('.library-fit-identity b')).toHaveText(fixture ?? '')
      await page.keyboard.press('Escape')
      await page.reload()
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await page.getByRole('link', { name: catalog['header.settings'], exact: true }).click()
      await expect(page.locator('#settings-title')).toHaveText(title!)
      await expect(page.locator('#settings-theme')).toHaveValue(theme)
    })
  }
}
