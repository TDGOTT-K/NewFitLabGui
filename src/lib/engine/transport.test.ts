import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../../desktop/host-ipc.cjs')
const transports: InstanceType<typeof HostTransport>[] = []
function harness(timeoutMs = 1000) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), exitCode: null, signalCode: null, kill: vi.fn() })
  const spawn = vi.fn(() => child)
  const transport = new HostTransport({ command: 'ne', args: ['serve', '--stdio'], spawnProcess: spawn, timeoutMs })
  transports.push(transport)
  let written = ''
  child.stdin.on('data', chunk => { written += chunk.toString() })
  const requests = () => written.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  const reply = (id: string, result: unknown) => child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
  return { transport, child, spawn, requests, reply }
}
afterEach(() => { transports.splice(0).forEach(transport => transport.dispose()) })

describe('Electron main stdio lifecycle', () => {
  it('starts one child with fixed stdio arguments and correlates fragmented UTF-8, out-of-order replies', async () => {
    const h = harness()
    h.transport.start()
    const a = h.transport.request('catalog.search', { query: 'Rifter' })
    const b = h.transport.request('engine.info', {})
    const requests = h.requests()
    expect(requests.map(request => request.method)).toEqual(['catalog.search', 'engine.info'])
    expect(requests[0].id).not.toBe(requests[1].id)
    h.reply(requests[1].id, { dataBuild: 3503375 })
    const bytes = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: requests[0].id, result: { name: '裂谷级' } }) + '\r\n')
    const cut = bytes.indexOf(Buffer.from('裂')) + 1
    h.child.stdout.write(bytes.subarray(0, cut)); h.child.stdout.write(bytes.subarray(cut))
    await expect(a).resolves.toEqual({ name: '裂谷级' }); await expect(b).resolves.toEqual({ dataBuild: 3503375 })
    const c = h.transport.request('catalog.type', { typeId: 587 })
    h.reply(h.requests()[2].id, {})
    await c
    expect(h.spawn).toHaveBeenCalledTimes(1)
    expect(h.spawn).toHaveBeenCalledWith('ne', ['serve', '--stdio'], expect.objectContaining({ shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }))
  })
  it('surfaces RPC errors and continues using the same process for later calls', async () => {
    const h = harness(), a = h.transport.request('fit.evaluate', {})
    h.child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: h.requests()[0].id,
      error: { code: -32602, message: 'Invalid params.', data: { field: 'hullTypeId' } } }) + '\n')
    await expect(a).rejects.toMatchObject({ code: -32602, message: 'Invalid params.', data: { field: 'hullTypeId' } })
    const b = h.transport.request('engine.info'); h.reply(h.requests()[1].id, {})
    await expect(b).resolves.toEqual({}); expect(h.spawn).toHaveBeenCalledTimes(1)
  })
  it.each(['not-json\n', '{"jsonrpc":"2.0","id":"unknown","result":{}}\n',
    '{"jsonrpc":"1.0","id":"1","result":{}}\n', '{"jsonrpc":"2.0","id":"1","result":{},"error":{}}\n',
    '{"jsonrpc":"2.0","id":"1","error":{"code":"bad","message":"bad"}}\n'])
  ('rejects all pending calls and retires a malformed stream', async line => {
    const h = harness(), a = h.transport.request('engine.info'), b = h.transport.request('catalog.search')
    const expectations = [expect(a).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL' }), expect(b).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL' })]
    h.child.stdout.write(line)
    await Promise.all(expectations)
    await expect(h.transport.request('engine.info')).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL' })
    expect(h.spawn).toHaveBeenCalledTimes(1); expect(h.child.kill).toHaveBeenCalledTimes(1)
  })
  it('reports process exit, rejects outstanding requests, and does not silently restart', async () => {
    const h = harness(), promise = h.transport.request('fit.evaluate', {})
    const check = expect(promise).rejects.toMatchObject({ code: 'ENGINE_EXIT', message: expect.stringContaining('exited (7)') })
    h.child.stderr.write('static data unavailable')
    h.child.emit('exit', 7, null)
    await check
    await expect(h.transport.request('engine.info')).rejects.toMatchObject({ code: 'ENGINE_EXIT' })
    expect(h.spawn).toHaveBeenCalledTimes(1)
  })
  it('reports failed startup, premature EOF, timeout and shutdown', async () => {
    const h = harness(), a = h.transport.request('engine.info')
    const check = expect(a).rejects.toMatchObject({ code: 'ENGINE_START' })
    h.child.emit('error', new Error('ENOENT')); await check
    const eof = harness(), b = eof.transport.request('engine.info')
    const eofCheck = expect(b).rejects.toMatchObject({ code: 'ENGINE_EOF' })
    eof.child.stdout.end('{"partial":'); await eofCheck
    const timeout = harness(10)
    await expect(timeout.transport.request('engine.info')).rejects.toMatchObject({ code: 'ENGINE_TIMEOUT' })
    const closed = harness(), c = closed.transport.request('engine.info')
    const closedCheck = expect(c).rejects.toMatchObject({ code: 'ENGINE_CLOSED' })
    closed.transport.dispose(); await closedCheck
  })
  it('denies arbitrary methods and takes launch paths only from main configuration', async () => {
    const h = harness()
    await expect(h.transport.request('shell.execute')).rejects.toMatchObject({ code: 'METHOD_DENIED' })
    expect(h.spawn).not.toHaveBeenCalled()
    expect(hostOptions({ FITLAB_ENGINE_EXECUTABLE: 'dotnet', FITLAB_ENGINE_DLL: 'C:/engine/Host.dll', FITLAB_ENGINE_CWD: 'C:/engine' }))
      .toMatchObject({ command: 'dotnet', args: ['C:/engine/Host.dll', 'serve', '--stdio'], cwd: 'C:/engine' })
  })
  it('keeps an idempotent combat timeout on the same child, consumes its late reply and correlates the retry', async () => {
    const h = harness(15), params = { sessionId: 'fixture', opId: 'fixed-operation', expectedRevision: 0 }
    await expect(h.transport.request('scenario.step', params)).rejects.toMatchObject({ code: 'ENGINE_TIMEOUT' })
    expect(h.child.kill).not.toHaveBeenCalled()
    const retry = h.transport.request('scenario.step', params)
    const calls = h.requests()
    expect(calls[0].params).toEqual(calls[1].params)
    expect(calls[0].id).not.toBe(calls[1].id)
    h.reply(calls[0].id, { late: true })
    h.reply(calls[1].id, { revision: 1 })
    await expect(retry).resolves.toEqual({ revision: 1 })
    const info = h.transport.request('engine.info'); h.reply(h.requests()[2].id, {})
    await info
    expect(h.spawn).toHaveBeenCalledTimes(1)
    // A second response with that retired ID is still a protocol violation.
    const check = h.transport.request('engine.info')
    const rejected = expect(check).rejects.toMatchObject({ code: 'ENGINE_PROTOCOL' })
    h.reply(calls[0].id, {})
    await rejected
  })
  it('does not retry unsafe scenario.open timeouts and bounds late-reply bookkeeping', async () => {
    const unsafe = harness(5)
    await expect(unsafe.transport.request('scenario.open', {})).rejects.toMatchObject({ code: 'ENGINE_TIMEOUT' })
    expect(unsafe.child.kill).toHaveBeenCalledTimes(1)
    const h = harness(1)
    for (let i = 0; i < 65; i++) await expect(h.transport.request('scenario.apply', {})).rejects.toMatchObject({ code: 'ENGINE_TIMEOUT' })
    expect(h.child.kill).toHaveBeenCalledTimes(1)
    expect(h.transport.timedOut.size).toBe(0)
  })
})

describe('narrow main IPC boundary', () => {
  it('allows fixed operations only from the registered main frame, preserving stable fault codes', async () => {
    const ipc = { handle: vi.fn() }, transport = { request: vi.fn(async () => ({ value: true })) }
    registerHostIpc(ipc, transport, (event: { trusted: boolean }) => event.trusted)
    const handler = ipc.handle.mock.calls[0]![1]
    expect(ipc.handle.mock.calls[0]![0]).toBe('fitlab:engine')
    expect(await handler({ trusted: false }, 'engineInfo', {})).toMatchObject({ ok: false, error: { code: 'IPC_DENIED' } })
    expect(await handler({ trusted: true }, 'toString', {})).toMatchObject({ ok: false, error: { code: 'IPC_DENIED' } })
    expect(transport.request).not.toHaveBeenCalled()
    expect(await handler({ trusted: true }, 'engineInfo', {})).toEqual({ ok: true, result: { value: true } })
    transport.request.mockRejectedValueOnce(Object.assign(new Error('Invalid params.'), { code: -32602, data: { field: 'hullTypeId' } }))
    expect(await handler({ trusted: true }, 'evaluateFit', {})).toEqual({ ok: false,
      error: { code: -32602, message: 'NewFitlab rejected the request.' } })
  })
  it('never exposes stderr, local paths or arbitrary error data to direct bridge callers', async () => {
    const ipc = { handle: vi.fn() }, transport = { request: vi.fn() }
    registerHostIpc(ipc, transport, () => true)
    const handler = ipc.handle.mock.calls[0]![1]
    const diagnostic = 'C:/private/engine/data.bin: private process diagnostics'
    for (const [code, expected] of [
      ['ENGINE_START', { code: 'ENGINE_START', message: 'Cannot start NewFitlab.' }],
      ['ENGINE_EXIT', { code: 'ENGINE_EXIT', message: 'NewFitlab exited.' }],
      [-32602, { code: -32602, message: 'NewFitlab rejected the request.' }],
      [diagnostic, { code: 'ENGINE_FAILURE', message: 'NewFitlab operation failed.' }],
      [undefined, { code: 'ENGINE_FAILURE', message: 'NewFitlab operation failed.' }],
    ] as const) {
      const fault = Object.assign(new Error(diagnostic), { code, data: { diagnostic } })
      transport.request.mockRejectedValueOnce(fault)
      expect(await handler({}, 'engineInfo', {})).toEqual({ ok: false, error: expected })
      expect(fault.message).toBe(diagnostic)
      expect(fault.data).toEqual({ diagnostic })
    }
    transport.request.mockRejectedValueOnce(null)
    expect(await handler({}, 'engineInfo', {})).toEqual({ ok: false,
      error: { code: 'ENGINE_FAILURE', message: 'NewFitlab operation failed.' } })
  })
})
