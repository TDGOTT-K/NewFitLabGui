import { expect, test, type Page } from '@playwright/test'
import pointSchema from '../../src/lib/engine/contracts/skill-points-v1.schema.json' with { type: 'json' }
import { CHARACTER_KEY } from '../../src/lib/characters/model'

// Isolated SYNTHETIC protocol/display fixtures only; not real Host or numerical parity evidence.
if (process.env.FITLAB_DERIVED_BASE_URL) test.use({ baseURL: process.env.FITLAB_DERIVED_BASE_URL })
async function prepare(page: Page, theme: string) {
  await page.addInitScript(theme => { localStorage.setItem('fitlab.theme', theme) }, theme)
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#library')
  await page.evaluate(async () => {
    const path = '/src/lib/item-info/state.svelte.ts', { itemInfo } = await import(/* @vite-ignore */ path)
    const controls = window as unknown as { metadata: {
      counts: Record<string, number>; open: (id: number, ship: boolean, delayed?: boolean) => void; release: () => void
    } }
    const counts: Record<string, number> = {}, pending: (() => void)[] = []
    const count = (key: string) => { counts[key] = (counts[key] ?? 0) + 1 }
    const available = <T,>(value: T) => ({ status: 'available' as const, value })
    controls.metadata = { counts, release: () => pending.splice(0).forEach(release => release()),
      open: (id, ship, delayed = false) => {
        const identity = { typeId: id, engineVersion: 'SYNTHETIC ONLY', dataBuild: 3503375, dataSourceSha256: 'a'.repeat(64) }
        const receive = async <T,>(key: string, value: T) => {
          count(key)
          if (delayed) await new Promise<void>(resolve => pending.push(resolve))
          if (id === 4 && key === 'effects') throw new Error('PRIVATE FIXTURE DIAGNOSTICS - MUST NOT RENDER')
          return available(value)
        }
        const client = { source: 'engine',
          rack: async () => available(id === 6 ? 'sub' : 'high'),
          type: async (typeId: number) => {
            if (typeId === 3330) throw new Error('No skill name')
            return available({ typeId, name: `SYNTHETIC ${typeId}`, englishName: `SYNTHETIC ${typeId}`,
              names: typeId === 3329 ? { zh: '示例技能 <b>名称</b>', en: 'Sample skill' } : undefined, groupId: 1, path: ['SYNTHETIC'] })
          },
          description: () => receive('description', { ...identity, schemaVersion: 'type-description-v1', source: 'official-sde:types.description', textFormat: 'eve-markup',
            description: id === 2 ? null : id === 3 ? { en: '' } : { en: 'SYNTHETIC <b>not HTML</b> & literal source' } }),
          traits: () => receive('traits', { ...identity, schemaVersion: 'type-traits-v1', source: 'official-sde:typeBonus', semantics: 'display-declarations', textFormat: 'eve-markup',
            traits: { iconId: null, roleBonuses: [{ declarationIndex: 0, importance: null, bonus: 0, unitId: null, unit: null, isPositive: false,
              bonusText: { en: 'SYNTHETIC <img src=x onerror=alert(1)>' } }], types: id === 6 || id === 587 ? [
                { declarationIndex: 0, skillTypeId: 3329, bonuses: [{ declarationIndex: 0, importance: null, bonus: 0,
                  unitId: null, unit: null, isPositive: null, bonusText: { en: 'Per level' } }] },
                { declarationIndex: 1, skillTypeId: 3330, bonuses: [] },
              ] : [], miscBonuses: null } }),
          effects: () => receive('effects', { ...identity, schemaVersion: 'type-effects-v1', source: 'official-sde:typeDogma.dogmaEffects+dogmaEffects', semantics: 'static-declarations',
            effects: id === 2 ? [] : [{ effectId: 1, name: 'SYNTHETIC <b>static effect</b>', isDefault: false, category: 0, isOffensive: false, isAssistance: false,
              durationAttribute: { attributeId: 9999, info: null }, dischargeAttribute: null, rangeAttribute: null, falloffAttribute: null, trackingSpeedAttribute: null,
              resistanceAttribute: null, modifiers: [{ declarationIndex: 0, func: 'ItemModifier', domain: 'shipID', operation: -1,
                modifiedAttribute: null, modifyingAttribute: null, filter: null }] }] }),
          requirements: async () => { count('requirements'); return available([]) },
        }
        itemInfo.open(id, client, document.querySelector('.library-row'), ship)
      } }
  })
}
async function open(page: Page, id: number, ship = false, delayed = false) {
  await page.evaluate(({ id, ship, delayed }) => {
    const controls = window as unknown as { metadata: { open(id: number, ship: boolean, delayed: boolean): void } }
    controls.metadata.open(id, ship, delayed)
  }, { id, ship, delayed })
}
const counts = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { metadata: { counts: Record<string, number> } }).metadata.counts }))

for (const theme of ['dark', 'light']) test(`catalog metadata stays lazy, literal, independently unavailable and scoped (${theme})`, async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New behavior, no reference capture')
  await prepare(page, theme)
  await open(page, 1)
  const panel = page.locator('#info-window')
  await expect(panel.locator('.info-description')).toHaveText('SYNTHETIC <b>not HTML</b> & literal source')
  await expect(panel.locator('.info-description b')).toHaveCount(0)
  expect(await counts(page)).toEqual({ description: 1 })
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  await expect(panel.locator('[data-effect-id] summary')).toHaveText('SYNTHETIC <b>static effect</b>')
  await panel.locator('[data-effect-id] summary').click()
  await expect(panel.locator('[data-effect-id]')).toContainText('9,999')
  await expect(panel.locator('.modifier dd').first()).toHaveText('-1')
  await panel.getByRole('button', { name: '基础属性', exact: true }).click()
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  expect(await counts(page)).toEqual({ description: 1, effects: 1 })
  await open(page, 1, true)
  await expect(panel.locator('.trait-bonus')).toHaveAttribute('data-positive', 'false')
  await expect(panel.locator('.trait-bonus b')).toContainText('0')
  await expect(panel.locator('.trait-bonus img')).toHaveCount(0)
  await expect(panel.locator('.trait-bonus span')).toHaveText('SYNTHETIC <img src=x onerror=alert(1)>')
  await panel.screenshot({ path: info.outputPath(`settings-derived-${theme}-traits.png`) })
  for (const id of [587, 6]) {
    await open(page, id, id === 587)
    await expect(panel.locator('h2')).toHaveText(`SYNTHETIC ${id}`)
    const groups = panel.locator('.ship-info-group')
    await expect(groups).toHaveCount(4)
    const skill = groups.nth(1)
    await expect(skill.locator('h3')).toHaveText('示例技能 <b>名称</b> · 每级收益')
    await expect(skill.locator('h3 b')).toHaveCount(0)
    await expect(skill.locator('ul li > b:first-child')).toContainText('0')
    await expect(skill.locator('ul li > b + span')).toHaveText('Per level')
    await expect(groups.nth(2).locator('h3')).toContainText('3330')
    await expect(groups.nth(2)).toContainText('源数据无声明')
    await expect(panel.locator('[data-info-tab="computed"]')).toHaveCount(0)
  }
  // Late responses cannot repopulate a replacement item or reopen a closed window.
  await open(page, 99, true, true)
  await open(page, 2)
  await expect(panel.locator('h2')).toHaveText('SYNTHETIC 2')
  await page.evaluate(() => (window as unknown as { metadata: { release(): void } }).metadata.release())
  await expect(panel.locator('h2')).toHaveText('SYNTHETIC 2')
  await expect(panel.locator('.info-description')).toHaveCount(0)
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  await expect(panel.locator('[data-info-pane=effects]')).toContainText('源数据无声明')
  await open(page, 3)
  await expect(panel.locator('[data-description-state=present]')).toHaveText('')
  await open(page, 99, true, true)
  await panel.locator('#info-close').click()
  await page.evaluate(() => (window as unknown as { metadata: { release(): void } }).metadata.release())
  await expect(panel).toHaveCount(0)
})

test('metadata effect requests stay isolated across failure, replacement and closed-window lifetimes', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New behavior only, not native/Host acceptance')
  await prepare(page, 'dark')
  const panel = page.locator('#info-window')
  await open(page, 4)
  await expect(panel.locator('.info-description')).toContainText('SYNTHETIC <b>not HTML</b>')
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  await expect(panel.locator('[data-info-pane=effects]')).toContainText('暂不可用')
  await expect(panel).not.toContainText('PRIVATE FIXTURE DIAGNOSTICS')
  await panel.getByRole('button', { name: '基础属性', exact: true }).click()
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  expect(await counts(page)).toEqual({ description: 1, effects: 1 })
  await panel.locator('#info-close').click()
  await open(page, 4)
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  await expect(panel.locator('[data-info-pane=effects]')).toContainText('暂不可用')
  expect(await counts(page)).toEqual({ description: 2, effects: 2 })

  await open(page, 99, false, true)
  await expect(panel.locator('h2')).toHaveText('SYNTHETIC 99')
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  await expect.poll(async () => (await counts(page)).effects).toBe(3)
  await open(page, 2)
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  await expect(panel.locator('[data-info-pane=effects]')).toContainText('源数据无声明')
  await page.evaluate(() => (window as unknown as { metadata: { release(): void } }).metadata.release())
  await expect(panel.locator('h2')).toHaveText('SYNTHETIC 2')
  await expect(panel.locator('[data-effect-id]')).toHaveCount(0)
  await open(page, 99, false, true)
  await panel.getByRole('button', { name: '效果定义', exact: true }).click()
  await expect.poll(async () => (await counts(page)).effects).toBe(5)
  await panel.locator('#info-close').click()
  await page.evaluate(() => (window as unknown as { metadata: { release(): void } }).metadata.release())
  await expect(panel).toHaveCount(0)
})

test('Host skill minima label follows independent explicit-zero/default profiles and never account SP', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New behavior only')
  const rule = Object.fromEntries(Object.entries(pointSchema.$defs.rule.properties).map(([key, schema]) => [key, schema.const]))
  await page.addInitScript(({ key, rule }) => {
    localStorage.setItem(key, JSON.stringify({ folders: [], characters: [
      { id: 'synthetic-zero', name: 'SYNTHETIC ZERO OVERRIDE', folder: '', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
      { id: 'synthetic-default', name: 'SYNTHETIC DEFAULT', folder: '', profile: { defaultLevel: 5, levels: {} } },
    ] }))
    const state = window as unknown as { minimumCalls: unknown[] }
    state.minimumCalls = []
    const ok = (result: unknown) => Promise.resolve({ ok: true, result })
    Object.defineProperty(window, 'fitlabEngine', { value: {
      engineInfo: () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic', dataBuild: 3503375,
        dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 16, groups: [{ groupId: 1, name: 'SYNTHETIC', published: true }] }] }),
      searchCatalog: () => ok({ offset: 0, total: 1, types: [{ typeId: 3300, name: 'SYNTHETIC SKILL', categoryId: 16, groupId: 1, published: true }] }),
      projectSkillPoints: (params: { skills: { typeId: number; level: number }[] }) => {
        state.minimumCalls.push(structuredClone(params))
        const row = params.skills[0]!
        const minimum = row.level === 0 ? 0 : 500 // Fixed inert fixture responses, not game math.
        return ok({ schemaVersion: 'skill-points-v1', engineVersion: 'synthetic', dataBuild: 3503375, dataSourceSha256: 'synthetic',
          rule, skillPointSemantics: 'minimumAtRequestedLevels', complete: true, minimumTotal: minimum, knownMinimumSubtotal: minimum,
          skills: [{ ...row, thresholds: [0, 100, 200, 300, 400, 500], minimumSkillPoints: minimum,
            unavailableReason: null, reportedSkillPoints: null, projectedLevel: null }] })
      },
    } })
  }, { key: CHARACTER_KEY, rule })
  await page.goto('/#characters')
  const saved = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  await page.locator('.character-person[data-id=synthetic-zero]').click()
  await expect(page.locator('#character-skill-points')).toContainText('选定等级最低技能点')
  await expect(page.locator('#character-skill-points strong')).toHaveText('0')
  await expect(page.locator('#skills-panel')).toContainText('不是账户进度或训练结果')
  await page.locator('.character-person[data-id=synthetic-default]').click()
  await expect(page.locator('#character-skill-points strong')).toHaveText('500')
  await page.locator('.character-person[data-id=synthetic-zero]').click()
  await expect(page.locator('#character-skill-points strong')).toHaveText('0')
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(saved)
  const calls = await page.evaluate(() => (window as unknown as { minimumCalls: unknown[] }).minimumCalls)
  expect(calls).toContainEqual({ schemaVersion: 'skill-points-v1', skills: [{ typeId: 3300, level: 0 }] })
  expect(calls).toContainEqual({ schemaVersion: 'skill-points-v1', skills: [{ typeId: 3300, level: 5 }] })
})

for (const mode of ['unavailable', 'partial', 'failed'] as const) {
  test(`isolated negative skill projection ${mode} preserves unavailable display and the saved original`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'New behavior only')
    const rule = Object.fromEntries(Object.entries(pointSchema.$defs.rule.properties).map(([key, schema]) => [key, schema.const]))
    await page.addInitScript(({ key, rule, mode }) => {
      localStorage.setItem(key, JSON.stringify({ folders: [], characters: [
        { id: 'negative-projection', name: 'SYNTHETIC NEGATIVE ONLY', folder: '', profile: { defaultLevel: 0, levels: { 3300: 5 } } },
      ] }))
      const state = window as unknown as { negativeMinimumCalls: unknown[] }
      state.negativeMinimumCalls = []
      const ok = (result: unknown) => Promise.resolve({ ok: true, result })
      Object.defineProperty(window, 'fitlabEngine', { value: {
        engineInfo: () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'SYNTHETIC NEGATIVE ONLY', dataBuild: 3503375,
          dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 16, groups: [{ groupId: 1, name: 'SYNTHETIC', published: true }] }] }),
        searchCatalog: () => ok({ offset: 0, total: 1, types: [{ typeId: 3300, name: 'SYNTHETIC SKILL', categoryId: 16, groupId: 1, published: true }] }),
        ...(mode === 'unavailable' ? {} : {
          projectSkillPoints: (params: { skills: { typeId: number; level: number }[] }) => {
            state.negativeMinimumCalls.push(structuredClone(params))
            if (mode === 'failed' || params.skills.some(row => row.level === 0)) {
              return Promise.resolve({ ok: false, error: { code: -32601, message: 'SYNTHETIC projection rejection' } })
            }
            // Honest negative protocol fixture: no positive minima and no complete
            // total. The known zero subtotal must never become a displayed total.
            return ok({ schemaVersion: 'skill-points-v1', engineVersion: 'SYNTHETIC NEGATIVE ONLY', dataBuild: 3503375,
              dataSourceSha256: 'synthetic', rule, skillPointSemantics: 'minimumAtRequestedLevels',
              complete: false, minimumTotal: null, knownMinimumSubtotal: 0,
              skills: params.skills.map(row => ({ ...row, thresholds: [0, null, null, null, null, null],
                minimumSkillPoints: null, unavailableReason: 'missingSkillTimeConstant', reportedSkillPoints: null, projectedLevel: null })) })
          },
        }),
      } })
    }, { key: CHARACTER_KEY, rule, mode })
    await page.goto('/#characters')
    const fitting = () => page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      return JSON.stringify({ fit: workbench.fit, input: workbench.input, past: workbench.past,
        future: workbench.future, revision: workbench.revision, dirty: workbench.dirty })
    })
    const fitBefore = await fitting()
    const original = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
    await page.locator('.character-person[data-id=negative-projection]').click()
    await page.locator('.character-person[data-id=negative-projection]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '编辑角色', exact: true }).click()
    await page.locator('#skill-search').fill('SYNTHETIC SKILL')
    await expect(page.locator('[data-skill-type-id="3300"] .skill-level-box')).toHaveCount(5)
    await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(2).click()
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
    if (mode !== 'unavailable') {
      await expect(page.locator('#character-skill-points > span')).toHaveText('选定等级最低技能点')
      await expect.poll(() => page.evaluate(() => (window as unknown as { negativeMinimumCalls: unknown[] }).negativeMinimumCalls))
        .toContainEqual({ schemaVersion: 'skill-points-v1', skills: [{ typeId: 3300, level: 3 }] })
    } else {
      expect(await page.evaluate(() => (window as unknown as { negativeMinimumCalls: unknown[] }).negativeMinimumCalls)).toEqual([])
    }
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(original)
    await expect(page.locator('#character-save')).toBeEnabled()
    await page.locator('a[href="#library"]').first().click()
    const consent = page.locator('.character-action-dialog[open]')
    await expect(consent).toBeVisible()
    await consent.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.locator('#character-skills')).toBeVisible()
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(original)
    expect(await fitting()).toBe(fitBefore)
  })
}
