const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

function changedPaths(base, head, cwd = process.cwd()) {
  if (![base, head].every(sha => typeof sha === 'string' && /^[a-f0-9]{40}$/i.test(sha))) {
    throw new Error('Expected exact base/head commit SHA')
  }
  // Exact event commits determine the PR merge-base -> head diff, not unrelated
  // additions on main since the branch diverged. No API pagination, quoted paths
  // or rename folding; deletions and both sides of moves remain observable.
  const output = execFileSync('git', ['diff', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--merge-base', '--name-only', '-z', base, head, '--'], { cwd, maxBuffer: 64 * 1024 * 1024 })
  if (output.length && output[output.length - 1] !== 0) throw new Error('Incomplete changed-path inventory')
  return output.toString('utf8').split('\0').filter(Boolean)
}

function isUiPath(file) {
  return (/^src\//.test(file) && !/^src\/ci\//.test(file)) ||
    /^(public|desktop|reference)\//.test(file) || /^tests\/(visual|host|fixtures)\//.test(file) ||
    /^(package(?:-lock)?\.json|(?:vite|svelte|playwright|vitest\.host)\.config\.[^/]+|index\.html|tsconfig[^/]*\.json)$/.test(file) ||
    /^tools\/(generate-locales\.mjs|review-evidence(?:-registry)?\.cjs)$/.test(file)
}

function selectReviewUploads(eventName, event, cwd) {
  // Main pushes have no PR inventory. Keep their review uploads conservatively;
  // this does not bypass the workflow's existing private/owner/non-fork guard.
  if (eventName !== 'pull_request') {
    return { upload: true, reason: 'non-PR event: conservative review upload', paths: [] }
  }
  const pr = event?.pull_request
  if (!event?.repository?.id || pr?.head?.repo?.id !== event.repository.id || pr.head.repo.fork !== false) {
    throw new Error('Expected trusted same-repository PR metadata')
  }
  const paths = changedPaths(pr.base?.sha, pr.head.sha, cwd)
  const upload = paths.some(isUiPath)
  return { upload, reason: upload ? 'UI/renderer/locale or capture inputs changed' : 'no UI/renderer/locale or capture inputs changed', paths }
}

function evidenceReport(env = process.env) {
  const root = env.GITHUB_WORKSPACE || process.cwd()
  const relative = ['test-results', 'output/review-evidence/settings', 'output/review-evidence/share', 'output/review-evidence/host']
  return [
    '## Local screenshot review evidence',
    `Run ${env.GITHUB_RUN_ID || 'local'}, attempt ${env.GITHUB_RUN_ATTEMPT || 'local'}`,
    `Source head: ${env.EVIDENCE_HEAD || 'unknown'}`,
    `Runner checkout (may be a synthetic merge): ${env.GITHUB_SHA || 'unknown'}`,
    `Evidence pack outcome: ${env.PACK_OUTCOME || 'unknown'}`,
    `Review upload selected: ${env.REVIEW_SELECTED || 'unknown'}`,
    ...['settings', 'share', 'host', 'failures'].map(group => `${group}: ${env[`UPLOAD_${group.toUpperCase()}`] || 'unknown'}`),
    'Ephemeral runner paths (not permanent retention; later checkouts/cleanup may replace them):',
    ...relative.map(file => {
      const full = path.resolve(root, file)
      return `- ${full} [${fs.existsSync(full) ? 'present' : 'absent'}]`
    }),
    'Skipped/rejected uploads do not replace screenshot review or exact-head manifest/hash/union verification.',
    'Use local screenshots from the same capture commands; tests and evidence packing remain blocking.',
    '',
  ].join('\n')
}

module.exports = { changedPaths, isUiPath, selectReviewUploads, evidenceReport }
if (require.main === module) {
  try {
    if (process.argv[2] === 'select') {
      const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
      const result = selectReviewUploads(process.env.GITHUB_EVENT_NAME, event)
      console.log(`Review upload selection: ${JSON.stringify(result)}`)
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `upload=${result.upload}\n`)
    } else if (process.argv[2] === 'report') {
      const report = evidenceReport()
      console.log(report)
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
      if (process.argv[3] === '--retain') {
        const { retain, STORE } = require('./retain-review.cjs')
        retain(process.cwd(), STORE, process.env)
        fs.writeFileSync(path.join(process.env.FITLAB_JOB_ROOT,'review-complete'),process.env.GITHUB_RUN_ID)
      }
    } else throw new Error('Usage: ci-review-policy.cjs select|report')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
