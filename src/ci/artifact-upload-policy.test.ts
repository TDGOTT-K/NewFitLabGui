import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import unitConfig from '../../vite.config'

const require = createRequire(import.meta.url)
const { selectReviewUploads, changedPaths, evidenceReport } = require('../../tools/ci-review-policy.cjs') as {
  selectReviewUploads(eventName: string, event: unknown, cwd?: string): { upload: boolean; reason: string; paths: string[] }
  changedPaths(base: string, head: string, cwd?: string): string[]
  evidenceReport(env: Record<string, string>): string
}
const workflow = readFileSync(resolve('.github/workflows/ci.yml'), 'utf8').replaceAll('\r\n', '\n')
const steps = workflow.split(/^      - /m).slice(1)
const uploads = steps.filter(step => step.startsWith('uses: actions/upload-artifact@v4'))
const reviews = uploads.filter(step => !step.includes('name: visual-failures'))
const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })))

function repository() {
  const root = mkdtempSync(join(tmpdir(), 'gui-upload-policy-')); roots.push(root)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '--quiet')
  const file = (name: string) => {
    mkdirSync(join(root, name, '..'), { recursive: true })
    writeFileSync(join(root, name), name)
  }
  const commit = () => {
    git('add', '--all')
    git('-c', 'user.name=Policy Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  file('README.md'); const base = commit()
  const event = (head: string) => ({ repository: { id: 1 }, pull_request: {
    base: { sha: base }, head: { sha: head, repo: { id: 1, fork: false } },
  } })
  return { root, git, file, commit, base, event }
}

describe('review upload selection from exact Git commits', () => {
  it('does not upload archives for docs, workflow or other non-renderer policy changes', () => {
    const r = repository()
    r.file('docs/review.md'); r.file('.github/workflows/ci.yml'); r.file('tools/ci-review-policy.cjs')
    r.file('src/ci/artifact-upload-policy.test.ts')
    expect(selectReviewUploads('pull_request', r.event(r.commit()), r.root).upload).toBe(false)
  })

  for (const file of ['src/App.svelte', 'src/lib/i18n/en.ts', 'public/font.woff2', 'desktop/preload.cjs',
    'tests/visual/example.spec.ts', 'tests/host/example.integration.ts', 'reference/fixture.json',
    'package-lock.json', 'playwright.config.ts', 'tools/generate-locales.mjs']) {
    it(`uploads review archives for ${file}`, () => {
      const r = repository(); r.file(file)
      expect(selectReviewUploads('pull_request', r.event(r.commit()), r.root).upload).toBe(true)
    })
  }

  it('covers deleted UI paths and both sides of renames without a provider pagination limit', () => {
    const r = repository(); r.file('src/removed.svelte'); r.file('src/moved-out.svelte')
    r.file('docs/moved.md'); const base = r.commit()
    r.git('rm', 'src/removed.svelte'); mkdirSync(join(r.root, 'src'), { recursive: true })
    r.git('mv', 'docs/moved.md', 'src/added.svelte')
    mkdirSync(join(r.root, 'docs'), { recursive: true })
    r.git('mv', 'src/moved-out.svelte', 'docs/moved-out.md')
    for (let i = 0; i < 310; i++) r.file(`docs/${i}.md`)
    const head = r.commit(), paths = changedPaths(base, head, r.root)
    expect(paths).toContain('src/removed.svelte')
    expect(paths).toContain('docs/moved.md')
    expect(paths).toContain('src/added.svelte')
    expect(paths).toContain('src/moved-out.svelte')
    expect(paths).toContain('docs/moved-out.md')
    expect(paths).toHaveLength(315)
    const event = r.event(head); event.pull_request.base.sha = base
    expect(selectReviewUploads('pull_request', event, r.root).upload).toBe(true)
  })

  it('checks all PR commits, not just the last commit', () => {
    const r = repository(); r.file('src/first.svelte'); r.commit(); r.file('docs/last.md')
    expect(selectReviewUploads('pull_request', r.event(r.commit()), r.root).paths).toContain('src/first.svelte')
  })

  it('ignores unrelated UI additions on main after a docs-only PR diverged', () => {
    const r = repository()
    r.git('checkout', '--quiet', '-b', 'fixture-main'); r.file('src/main-only.svelte'); const main = r.commit()
    r.git('checkout', '--quiet', '-b', 'fixture-docs', r.base); r.file('docs/pr-only.md'); const head = r.commit()
    const event = r.event(head); event.pull_request.base.sha = main
    expect(selectReviewUploads('pull_request', event, r.root)).toMatchObject({ upload: false, paths: ['docs/pr-only.md'] })
    r.file('src/pr-only.svelte'); r.commit(); r.file('docs/last.md'); event.pull_request.head.sha = r.commit()
    const result = selectReviewUploads('pull_request', event, r.root)
    expect(result.upload).toBe(true)
    expect(result.paths).toContain('src/pr-only.svelte')
    expect(result.paths).not.toContain('src/main-only.svelte')
  })

  it('fails closed for histories without a common ancestor', () => {
    const r = repository()
    r.git('checkout', '--quiet', '--orphan', 'fixture-unrelated')
    r.file('docs/other.md')
    expect(() => changedPaths(r.base, r.commit(), r.root)).toThrow()
  })

  it('rejects fork/missing metadata, invalid SHAs and missing Git objects instead of declaring no UI changes', () => {
    const r = repository(), event = r.event(r.base)
    event.pull_request.head.repo.fork = true
    expect(() => selectReviewUploads('pull_request', event, r.root)).toThrow(/same-repository/)
    expect(() => selectReviewUploads('pull_request', {}, r.root)).toThrow()
    expect(() => changedPaths('--output=unsafe', r.base, r.root)).toThrow(/SHA/)
    expect(() => changedPaths(r.base, 'f'.repeat(40), r.root)).toThrow()
  })

  it('conservatively uploads on main push without requiring PR metadata or API permissions', () => {
    expect(selectReviewUploads('push', {})).toEqual({ upload: true, reason: 'non-PR event: conservative review upload', paths: [] })
  })

  it('writes the real selector output for a docs-only PR without network calls', () => {
    const r = repository(); r.file('docs/changed.md'); const event = r.event(r.commit())
    const eventFile = join(r.root, 'event.json'), output = join(r.root, 'github-output')
    writeFileSync(eventFile, JSON.stringify(event))
    const result = spawnSync(process.execPath, [resolve('tools/ci-review-policy.cjs'), 'select'], {
      cwd: r.root, encoding: 'utf8', env: { ...process.env, GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output },
    })
    expect(result.status).toBe(0)
    expect(readFileSync(output, 'utf8')).toBe('upload=false\n')
    expect(result.stdout).toContain('no UI/renderer/locale')
  })
})

describe('actual workflow failure policy', () => {
  it('makes only the four transports non-blocking and folds three-day retention', () => {
    expect(uploads).toHaveLength(4)
    expect(workflow.match(/continue-on-error: true/g)).toHaveLength(4)
    for (const upload of uploads) {
      expect(upload).toContain('continue-on-error: true')
      expect(upload).toContain('retention-days: 3')
    }
    expect(steps.filter(step => step.includes('continue-on-error:'))).toEqual(uploads)
    expect(workflow).toContain('persist-credentials: false')
    expect(workflow).toContain('fetch-depth: 0')
    expect(workflow).not.toContain('pull-requests: write')
    expect(workflow).toContain('!github.event.pull_request.head.repo.fork')
  })

  it('keeps all original product gates and evidence packaging blocking and unchanged', () => {
    // No timeout override: pinned Vitest 3.2.4 retains its 5000ms unit default.
    expect(unitConfig.test).toEqual({
      include: ['src/**/*.test.ts'],
      poolOptions: { forks: { minForks: 1, maxForks: 2 } },
    })
    // Exact normalized configs: Host includes issue 170's native-only scheduling fix;
    // visual confines output cleanup to its designated directory. Neither gate may silently drift.
    for (const [file, sha256] of [
      ['vitest.host.config.ts', '72ecb734f047688ca08da49d6347ea0a843efd100e0d10020a6d8cacfcf3461f'],
      ['playwright.config.ts', '345566427bd54501b80fcf4c8048077d000993dc4e58c2b0d18e0ddbcc04e97e'],
    ] as const) {
      expect(createHash('sha256').update(readFileSync(resolve(file), 'utf8').replaceAll('\r\n', '\n')).digest('hex'), file).toBe(sha256)
    }
    expect(workflow).toContain('    timeout-minutes: 75\n')
    expect(workflow).not.toMatch(/VITEST_(?:MIN|MAX)_FORKS/)
    const selector = steps.findIndex(step => step.startsWith('name: Select visual workers once'))
    const visual = steps.findIndex(step => step.startsWith('run: npm.cmd run test:visual'))
    expect(selector).toBeGreaterThan(0)
    expect(selector).toBe(visual - 1)
    expect(steps[selector]).toContain('[Environment]::ProcessorCount -ge 4 -and $freeKiB -ge 3145728')
    expect(steps[selector]).toContain('{ 2 } else { 1 }')
    expect(steps[selector]).toContain('FITLAB_VISUAL_WORKERS=$workers')
    for (const command of ['npm ci', 'npx playwright install chromium', 'npm run ci', 'npm.cmd run test:visual -- --reporter=list']) {
      expect(steps.find(step => step.startsWith(`run: ${command}\n`))).toBeDefined()
    }
    const host = steps.find(step => step.startsWith('name: Test reviewed real Host'))!
    const pack = steps.find(step => step.startsWith('name: Package and verify lossless'))!
    expect(host).toContain('npm.cmd run test:host')
    expect(host).toContain('node tools/verify-host-artifact.cjs')
    expect(pack).toContain('if: always()')
    expect(pack).toContain('node tools/review-evidence.cjs pack test-results output/review-evidence "$env:EVIDENCE_HEAD"')
    expect(pack).toContain('if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }')
  })

  it('skips all three archives for non-UI PRs and leaves visual-failures on failure()', () => {
    expect(reviews).toHaveLength(3)
    for (const review of reviews) expect(review).toContain("if: always() && steps.review_uploads.outputs.upload == 'true'")
    expect(uploads.find(step => step.includes('name: visual-failures'))).toContain('if: failure()')
  })

  it('test-pass/upload-fail is green, while every real gate failure remains red', () => {
    // Model Actions outcome -> conclusion using the actual workflow's per-step flags.
    // No production failure or upload is manufactured by this offline regression.
    const failedJob = (failed: string[]) => steps.some(step => failed.some(key => step.includes(key)) &&
      !step.includes('continue-on-error: true'))
    expect(failedJob(['uses: actions/upload-artifact@v4'])).toBe(false)
    for (const gate of ['run: npm run ci', 'run: npm.cmd run test:visual', 'name: Test reviewed real Host',
      'name: Package and verify lossless', 'name: Check local review retention capacity',
      'name: Report local review evidence']) expect(failedJob([gate, 'uses: actions/upload-artifact@v4'])).toBe(true)
  })

  it('checks retention capacity under the lease before expensive work and always closes storage', () => {
    const index = (name: string) => steps.findIndex(step => step.startsWith(name))
    const capacity = index('name: Check local review retention capacity')
    expect(capacity).toBeGreaterThan(index('name: Select review uploads'))
    expect(index('name: Select review uploads')).toBeGreaterThan(index('name: Admit shared FitLab storage'))
    expect(index('run: npm ci')).toBeGreaterThan(capacity)
    expect(steps[capacity]).toContain('steps.review_uploads.outputs.upload')
    expect(steps[index('name: Check working storage before packing')]).toContain("steps.review_capacity.outcome == 'success'")
    expect(steps[index('name: Close shared FitLab storage')]).toContain("if: always() && steps.storage.outcome == 'success'")
  })

  it('always emits exact-head local paths and per-upload outcomes on skipped/rejected paths', () => {
    const reportStep = steps.find(step => step.startsWith('name: Report local review evidence'))!
    expect(reportStep).toContain('if: always()')
    expect(reportStep).toContain('node tools/ci-review-policy.cjs report')
    expect(reportStep).toContain('steps.upload_host.outcome')
    for (const outcome of ['skipped', 'failure']) {
      const report = evidenceReport({ GITHUB_WORKSPACE: '/fixture/runner', EVIDENCE_HEAD: 'a'.repeat(40),
        GITHUB_SHA: 'b'.repeat(40), GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '3',
        PACK_OUTCOME: 'success', UPLOAD_SETTINGS: outcome, UPLOAD_SHARE: outcome, UPLOAD_HOST: outcome,
        UPLOAD_FAILURES: 'skipped' })
      expect(report).toContain('a'.repeat(40)); expect(report).toContain('b'.repeat(40))
      expect(report).toContain('attempt 3')
      for (const path of ['test-results', 'output/review-evidence/settings', 'output/review-evidence/share', 'output/review-evidence/host']) {
        expect(report.replaceAll('\\', '/')).toContain(path)
      }
      expect(report).toContain(`settings: ${outcome}`)
      expect(report).toContain('not permanent retention')
    }
  })

  it('prints rejected/skipped paths to both the real CLI log and summary without hiding absent evidence', () => {
    const r = repository(), summary = join(r.root, 'summary.md')
    const result = spawnSync(process.execPath, [resolve('tools/ci-review-policy.cjs'), 'report'], {
      encoding: 'utf8', env: { ...process.env, GITHUB_WORKSPACE: r.root, GITHUB_STEP_SUMMARY: summary,
        EVIDENCE_HEAD: r.base, GITHUB_SHA: r.base, GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '3',
        PACK_OUTCOME: 'failure', REVIEW_SELECTED: 'true', UPLOAD_SETTINGS: 'failure', UPLOAD_SHARE: 'skipped',
        UPLOAD_HOST: 'failure', UPLOAD_FAILURES: 'failure' },
    })
    expect(result.status).toBe(0)
    const text = readFileSync(summary, 'utf8')
    expect(result.stdout.trim()).toBe(text.trim())
    expect(text).toContain('Evidence pack outcome: failure')
    expect(text).toContain('settings: failure'); expect(text).toContain('share: skipped')
    expect(text).toContain(`${resolve(r.root, 'test-results')} [absent]`)
  })
})
