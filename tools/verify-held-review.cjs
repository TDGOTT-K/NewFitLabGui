// Read-only verifier for reclaim-review.py. This process never publishes any objects.
const path = require('node:path')
const { verifyGroup } = require('./review-evidence.cjs')
const { sourceInventory } = require('./retain-review.cjs')

function verifyPackedHeld(work, run, head, verify = verifyGroup) {
  const parts = /^([1-9]\d*)-([1-9]\d*)$/.exec(run)
  if (!work || !parts || !/^[0-9a-f]{40}$/.test(head)) throw new Error('Expected a held checkout, run-attempt, and exact head')

  const sourceRoot = path.join(work, 'test-results')
  for (const group of ['settings', 'share', 'host']) {
    verify(path.join(work, 'output', 'review-evidence', group), group, { head, sourceRoot })
  }

  // No destination is read or written. Build the same ordered map CI would
  // publish if all three packed group uploads were rejected.
  return sourceInventory(work, {
    EVIDENCE_HEAD: head, GITHUB_RUN_ID: parts[1], GITHUB_RUN_ATTEMPT: parts[2],
    PACK_OUTCOME: 'success', REVIEW_SELECTED: 'true',
    UPLOAD_SETTINGS: 'failure', UPLOAD_SHARE: 'failure', UPLOAD_HOST: 'failure', UPLOAD_FAILURES: 'skipped',
  }).manifest
}

module.exports = { verifyPackedHeld }
if (require.main === module) {
  const [work, run, head] = process.argv.slice(2)
  console.log(JSON.stringify(verifyPackedHeld(work, run, head)))
}
