import { expect, test, type Page } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import pointSchema from '../../src/lib/engine/contracts/skill-points-v1.schema.json' with { type: 'json' }
import { t } from '../../src/lib/i18n/keyed/messages'

type Skill = { typeId: number; level: number }
type Outcome = 'incomplete' | 'rejected'
type Request = { id: number; skills: Skill[] }
type Control = { requests: Request[]; finish(id: number, outcome: Outcome): void }
const original = JSON.stringify({ folders: [], characters: [
  { id: 'fixture-0', name: 'Alpha', folder: '', profile: { defaultLevel: 0, levels: { 3300: 3, 3311: 1 } } },
  { id: 'fixture-1', name: 'Beta', folder: '', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
] })
const note = 'catalog.minimumPointsNote'
const pending = 'characters.pointsLoading'
const unavailable = 'characters.pointsUnavailable'
const error = 'characters.pointsFailed'

async function setup(page: Page) {
  const rule = Object.fromEntries(Object.entries(pointSchema.$defs.rule.properties).map(([key, field]) => [key, field.const]))
  await page.addInitScript(({ key, original, rule }) => {
    localStorage.setItem(key, original)
    localStorage.setItem('fitlab-language', 'zh-CN')
    const requests: Request[] = [], open = new Map<number, (outcome: Outcome) => void>()
    const control: Control = { requests, finish(id, outcome) {
      const resolve = open.get(id)
      if (!resolve) throw new Error('No matching synthetic projection request')
      open.delete(id); resolve(outcome)
    } }
    Object.assign(window, { pointControl: control })
    const ok = (result: unknown) => ({ ok: true, result })
    const identity = { engineVersion: 'synthetic-negative-only', dataBuild: 3503375, dataSourceSha256: 'synthetic' }
    Object.defineProperty(window, 'fitlabEngine', { value: {
      engineInfo: async () => ok({ ...identity, schemaVersion: 'fit-eval-v1', unsupported: [], categories: [{ categoryId: 16,
        groups: [{ groupId: 1, name: 'Synthetic group A', published: true }, { groupId: 2, name: 'Synthetic group B', published: true }] }] }),
      searchCatalog: async () => ok({ offset: 0, total: 2, types: [
        { typeId: 3300, name: 'Synthetic A', categoryId: 16, groupId: 1, published: true },
        { typeId: 3311, name: 'Synthetic B', categoryId: 16, groupId: 2, published: true },
      ] }),
      projectSkillPoints: async ({ skills }: { skills: Skill[] }) => {
        const id = requests.length
        requests.push({ id, skills: structuredClone(skills) })
        const outcome = await new Promise<Outcome>(resolve => open.set(id, resolve))
        if (outcome === 'rejected') throw new Error('<b>synthetic transport detail must stay private</b>')
        // Negative protocol fixture; the known subtotal must not be displayed as the missing total.
        return ok({ ...identity, schemaVersion: 'skill-points-v1', rule, skillPointSemantics: 'minimumAtRequestedLevels',
          complete: false, minimumTotal: null, knownMinimumSubtotal: 0,
          skills: skills.map(skill => ({ ...skill, thresholds: [0, null, null, null, null, null], minimumSkillPoints: null,
            unavailableReason: 'missingSkillTimeConstant', reportedSkillPoints: null, projectedLevel: null })) })
      },
    } })
  }, { key: CHARACTER_KEY, original, rule })
  await page.goto('/#characters')
}

const requests = (page: Page) => page.evaluate(() => (window as unknown as { pointControl: Control }).pointControl.requests)
async function requestId(page: Page, skills: Skill[], after = -1) {
  const matching = async () => (await requests(page)).filter(request => request.id > after &&
    JSON.stringify(request.skills) === JSON.stringify(skills)).at(-1)?.id ?? -1
  await expect.poll(matching).toBeGreaterThan(after)
  return matching()
}

async function finish(page: Page, id: number, outcome: Outcome) {
  await page.evaluate(async ({ id, outcome }) => {
    (window as unknown as { pointControl: Control }).pointControl.finish(id, outcome)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, { id, outcome })
}

test('skill-point feedback owns total and group requests across replacement and cancellation', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI-only negative projection checks')
  await setup(page)
  const total = page.locator('#character-skill-points')
  const summary = (id: number) => page.locator(`[data-skill-group="${id}"] > summary`)
  const group = (id: number) => summary(id).locator('.group-skill-sp')
  const alpha = [{ typeId: 3300, level: 3 }, { typeId: 3311, level: 1 }]
  const beta = [{ typeId: 3300, level: 0 }, { typeId: 3311, level: 5 }]
  const hint = (key: typeof pending | typeof unavailable | typeof error) => `${t('zh-CN', note)}\n${t('zh-CN', key)}`
  await page.locator('[data-id="fixture-0"]').click()
  const alphaTotal = await requestId(page, alpha)
  const alphaA = await requestId(page, [alpha[0]!])
  const alphaB = await requestId(page, [alpha[1]!])
  await expect(total.locator('> span')).toHaveText(t('zh-CN', 'catalog.minimumSkillPoints'))
  await expect(total.locator('strong')).toHaveText('—')
  await expect(total).toHaveAttribute('title', hint(pending))
  await expect(total).toHaveRole('status')
  await expect(total).toHaveAccessibleDescription(t('zh-CN', pending))
  await expect(page.locator('#character-points-description')).toHaveCSS('display', 'none')
  await expect(group(1)).toHaveAttribute('title', hint(pending))
  await expect(summary(1)).toHaveAccessibleDescription(t('zh-CN', pending))
  await expect(page.locator('[data-skill-group="1"] > [hidden]')).toHaveCSS('display', 'none')
  await finish(page, alphaA, 'incomplete')
  await expect(group(1)).toHaveText(t('zh-CN', 'characters.groupPoints', { points: '—' }))
  await expect(group(1)).toHaveAttribute('title', hint(unavailable))
  await expect(summary(1)).toHaveAccessibleDescription(t('zh-CN', unavailable))
  await expect(group(2)).toHaveAttribute('title', hint(pending))
  await expect(total).toHaveAccessibleDescription(t('zh-CN', pending))
  await finish(page, alphaTotal, 'rejected')
  await expect(total).toHaveAttribute('title', hint(error))
  await expect(total).toHaveAccessibleDescription(t('zh-CN', error))
  await expect(total.locator('strong')).toHaveText('—')

  const count = (await requests(page)).length
  await page.evaluate(async () => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set('en')
  })
  await expect(total).toHaveAccessibleDescription(t('en', error))
  await expect(group(1)).toHaveAttribute('title', `${t('en', note)}\n${t('en', unavailable)}`)
  expect(await requests(page)).toHaveLength(count)

  await page.locator('[data-id="fixture-1"]').click()
  await page.locator('#skills-learned').uncheck()
  const betaTotal = await requestId(page, beta)
  const betaB = await requestId(page, [beta[1]!])
  await finish(page, betaB, 'incomplete')
  await finish(page, alphaB, 'rejected')
  await expect(group(2)).toHaveAttribute('title', `${t('en', note)}\n${t('en', unavailable)}`)
  await expect(total).toHaveAccessibleDescription(t('en', pending))

  // Leaving to another tab cancels this read even when the same profile comes back.
  await page.locator('#plans-tab').click()
  await expect(page.locator('#plans-panel')).toBeVisible()
  await finish(page, betaTotal, 'rejected')
  await page.locator('#skills-tab').click()
  const nextTotal = await requestId(page, beta, betaTotal)
  await expect(total).toHaveAccessibleDescription(t('en', pending))
  await expect(group(2)).toHaveAttribute('title', `${t('en', note)}\n${t('en', pending)}`)
  await finish(page, nextTotal, 'incomplete')
  await expect(total).toHaveAccessibleDescription(t('en', unavailable))
  await expect(total.locator('strong')).toHaveText('—')
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(original)
})
