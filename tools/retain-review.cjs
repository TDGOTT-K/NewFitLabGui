// Preserve failed transports locally. Only complete, verified maps become visible to consumers.
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

function hash(file) {
  const digest = createHash('sha256')
  const fd = fs.openSync(file, 'r')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    let count
    while ((count = fs.readSync(fd, buffer)) > 0) digest.update(buffer.subarray(0, count))
  } finally { fs.closeSync(fd) }
  return digest.digest('hex')
}

function ordinary(file) {
  if (fs.realpathSync.native(file).toLowerCase() !== path.resolve(file).toLowerCase())
    throw new Error('Linked evidence path: ' + file)
  return fs.lstatSync(file)
}

function* walk(root) {
  if (!fs.existsSync(root)) return
  if (!ordinary(root).isDirectory()) throw new Error('Expected evidence directory')
  for (const name of fs.readdirSync(root).sort()) {
    const file = path.join(root, name)
    const stat = ordinary(file)
    if (stat.isDirectory()) yield* walk(file)
    else if (stat.isFile()) yield file
    else throw new Error('Unsupported evidence entry: ' + file)
  }
}

function retain(work, store, env) {
  const id = env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT
  if (!/^[1-9]\d*-[1-9]\d*$/.test(id) || !/^[0-9a-f]{40}$/.test(env.EVIDENCE_HEAD))
    throw new Error('Missing evidence identity')
  const sources = []
  if (env.PACK_OUTCOME === 'success') {
    if (env.REVIEW_SELECTED === 'true')
      for (const group of ['settings','share','host'])
        if (env['UPLOAD_' + group.toUpperCase()] !== 'success')
          sources.push('output/review-evidence/' + group)
  }
  if ((env.PACK_OUTCOME !== 'success' && env.UPLOAD_FAILURES !== 'success') ||
      ['failure','cancelled'].includes(env.UPLOAD_FAILURES)) sources.push('test-results')
  if (!sources.length) return
  fs.mkdirSync(store, { recursive: true })
  ordinary(store)
  let used = 0
  for (const item of walk(store)) used += fs.statSync(item).size
  const limit = 2_000_000_000
  const entries = []
  for (const source of sources) {
    const start = entries.length
    for (const file of walk(path.join(work, source))) {
      const sha = hash(file), dir = path.join(store,'objects',sha.slice(0,2))
      fs.mkdirSync(dir, { recursive:true })
      ordinary(dir)
      const dest = path.join(dir,sha)
      if (!fs.existsSync(dest)) {
        used += fs.statSync(file).size
        if (used > limit) throw new Error('Review store budget reached; hold original checkout evidence')
        const tmp = path.join(dir,randomUUID()+'.tmp')
        try {
          fs.copyFileSync(file,tmp,fs.constants.COPYFILE_EXCL)
          if (hash(tmp) !== sha) throw new Error('Source changed during capture: '+file)
          try { fs.linkSync(tmp,dest) } catch(e) { if(e.code!=='EEXIST') throw e }
        } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp) }
      }
      ordinary(dest)
      if (hash(dest)!==sha) throw new Error('Corrupt retained object: '+sha)
      entries.push({ path:path.relative(work,file).split(path.sep).join('/'), sha256:sha, bytes:fs.statSync(dest).size })
    }
    if (entries.length === start && source !== 'test-results') throw new Error('Missing evidence: '+source)
  }
  const dir = path.join(store,'runs')
  fs.mkdirSync(dir,{recursive:true})
  ordinary(dir)
  const dest = path.join(dir,id+'.json'), tmp=dest+'.'+randomUUID()+'.tmp'
  const data = JSON.stringify({head:env.EVIDENCE_HEAD,run:id,pack:env.PACK_OUTCOME,entries})+'\n'
  if (used + Buffer.byteLength(data) > limit) throw new Error('Review manifest budget reached')
  try {
    fs.writeFileSync(tmp,data,{flag:'wx'})
    try { fs.linkSync(tmp,dest) } catch(e) {
      if(e.code!=='EEXIST' || fs.readFileSync(dest,'utf8')!==data) throw e
    }
  } finally { if(fs.existsSync(tmp)) fs.unlinkSync(tmp) }
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, 'Verified local manifest: '+dest+'\n')
  console.log('Verified local review manifest: '+dest+' ('+entries.length+' files)')
}

module.exports = { retain }
if (require.main === module) retain(process.cwd(),'D:/FitLabData/review',process.env)
