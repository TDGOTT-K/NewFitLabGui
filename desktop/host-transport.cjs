const { spawn } = require('node:child_process')

const METHODS = new Set(['fit.evaluate', 'catalog.search', 'catalog.type', 'catalog.charges', 'engine.info',
  'scenario.open', 'scenario.step', 'scenario.apply', 'scenario.observe', 'scenario.frames',
  'scenario.cancel', 'scenario.export', 'scenario.close'])
const RETRYABLE = new Set(['scenario.step', 'scenario.apply'])
class HostError extends Error {
  constructor(code, message, data) {
    super(message)
    this.name = 'HostError'
    this.code = code
    if (data !== undefined) this.data = data
  }
}

/** One process for the lifetime of Electron main; a failed stream is never reused. */
class HostTransport {
  constructor({ command = 'ne', args = ['serve', '--stdio'], cwd, env = process.env,
    timeoutMs = 30000, spawnProcess = spawn } = {}) {
    this.options = { command, args, cwd, env, timeoutMs, spawnProcess }
    this.pending = new Map()
    this.timedOut = new Set()
    this.sequence = 0
    this.buffer = ''
    this.stderr = ''
    this.child = null
    this.failure = null
  }
  start() {
    if (this.child || this.failure) return
    const { command, args, cwd, env, spawnProcess } = this.options
    try {
      this.child = spawnProcess(command, args, { cwd, env, shell: false, windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'] })
      this.child.stdout.setEncoding('utf8')
      this.child.stderr.setEncoding('utf8')
      this.child.stdout.on('data', chunk => this.read(chunk))
      this.child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-4096) })
      this.child.on('error', error => this.fail(new HostError('ENGINE_START', `Cannot start NewFitlab: ${error.message}`)))
      this.child.on('exit', (code, signal) => this.fail(new HostError('ENGINE_EXIT',
        `NewFitlab exited (${signal ?? code ?? 'unknown'}).${this.stderr ? ` ${this.stderr.trim()}` : ''}`)))
      this.child.stdout.on('end', () => this.fail(new HostError('ENGINE_EOF', 'NewFitlab closed its response stream.')))
      this.child.stdout.on('error', error => this.fail(new HostError('ENGINE_IO', error.message)))
      this.child.stdin.on('error', error => this.fail(new HostError('ENGINE_IO', error.message)))
    } catch (error) { this.fail(new HostError('ENGINE_START', `Cannot start NewFitlab: ${error.message}`)) }
  }
  request(method, params = {}) {
    if (!METHODS.has(method)) return Promise.reject(new HostError('METHOD_DENIED', 'Unsupported engine operation.'))
    this.start()
    if (this.failure) return Promise.reject(this.failure)
    const id = String(++this.sequence)
    let line
    try { line = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n' }
    catch { return Promise.reject(new HostError('INVALID_REQUEST', 'Engine request is not JSON serializable.')) }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const error = new HostError('ENGINE_TIMEOUT', `NewFitlab timed out during ${method}.`)
        // Only revisioned, idempotent combat operations may retry on this same stream.
        // Consume a late original reply exactly once; all other unknown IDs still fail closed.
        if (!RETRYABLE.has(method) || this.timedOut.size >= 64) return this.fail(error)
        this.pending.delete(id)
        this.timedOut.add(id)
        reject(error)
      }, this.options.timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.child.stdin.write(line, error => {
          if (error) this.fail(new HostError('ENGINE_IO', error.message))
        })
      } catch (error) { this.fail(new HostError('ENGINE_IO', error.message)) }
    })
  }
  read(chunk) {
    if (this.failure) return
    this.buffer += chunk
    // Bound incomplete lines too: a broken child cannot grow the main process indefinitely.
    if (Buffer.byteLength(this.buffer, 'utf8') > 32 * 1024 * 1024) {
      this.fail(new HostError('ENGINE_PROTOCOL', 'NewFitlab response exceeded the line limit.'))
      return
    }
    let newline
    while (!this.failure && (newline = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, '')
      this.buffer = this.buffer.slice(newline + 1)
      let reply
      try { reply = JSON.parse(line) } catch {
        this.fail(new HostError('ENGINE_PROTOCOL', 'NewFitlab returned malformed JSON.'))
        return
      }
      const hasResult = reply && Object.hasOwn(reply, 'result')
      const hasError = reply && Object.hasOwn(reply, 'error')
      if (!reply || Array.isArray(reply) || reply.jsonrpc !== '2.0' || typeof reply.id !== 'string' ||
        (!this.pending.has(reply.id) && !this.timedOut.has(reply.id)) || hasResult === hasError ||
        hasError && (!reply.error || !Number.isInteger(reply.error.code) || typeof reply.error.message !== 'string')) {
        this.fail(new HostError('ENGINE_PROTOCOL', 'NewFitlab returned an invalid or uncorrelated JSON-RPC response.'))
        return
      }
      if (this.timedOut.delete(reply.id)) continue
      const pending = this.pending.get(reply.id)
      this.pending.delete(reply.id)
      clearTimeout(pending.timer)
      if (hasError) pending.reject(new HostError(reply.error.code, reply.error.message, reply.error.data))
      else pending.resolve(reply.result)
    }
  }
  fail(error) {
    if (this.failure) return
    this.failure = error
    for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(error) }
    this.pending.clear()
    this.timedOut.clear()
    this.buffer = ''
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) this.child.kill()
  }
  dispose() { this.fail(new HostError('ENGINE_CLOSED', 'NewFitlab connection closed.')) }
}

/** Operator configuration belongs to main's environment, never to renderer input. */
function hostOptions(env = process.env) {
  const command = env.FITLAB_ENGINE_EXECUTABLE || 'ne'
  // A framework-dependent published CLI may be launched with dotnet; no shell command parsing.
  const args = env.FITLAB_ENGINE_DLL
    ? [env.FITLAB_ENGINE_DLL, 'serve', '--stdio'] : ['serve', '--stdio']
  return { command, args, cwd: env.FITLAB_ENGINE_CWD, env }
}

module.exports = { HostTransport, HostError, hostOptions }
