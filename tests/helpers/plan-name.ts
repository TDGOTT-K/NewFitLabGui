import type { Locator } from '@playwright/test'
import { t } from '../../src/lib/i18n/keyed/messages'
import type { Language } from '../../src/lib/i18n/languages'

export async function renamePlan(root: Locator, locale: Language, value: string) {
  await root.getByRole('button', { name: t(locale, 'loadouts.editName'), exact: true }).click()
  const input = root.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true })
  await input.fill(value)
  await input.press('Enter')
}
