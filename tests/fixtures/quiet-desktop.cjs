// Test-only entry point: real main/preload/Host/IPC, but no OS window or focus.
// Preserve the production renderer settings. Screenshot tests can opt into
// offscreen painting for this fixture without opening a window on the desktop.
const Module = require('node:module')
const path = require('node:path')
const electron = require('electron')
if (!process.env.FITLAB_GUI_DATA_ROOT) throw new Error('Isolated GUI fixture root required')
const main = path.resolve(__dirname, '../../desktop/main.cjs')
// Observe real stdio exchanges, never change inputs or supply synthetic results.
const { HostTransport } = require('../../desktop/host-transport.cjs')
const request = HostTransport.prototype.request
globalThis.pilotExchanges = []
globalThis.planAnalysisExchanges = []
globalThis.boosterRollExchanges = []
HostTransport.prototype.request = async function (method, params) {
  const input = structuredClone(params)
  const response = await request.call(this, method, params)
  if (method === 'fit.evaluate') globalThis.pilotExchanges.push({ request: input, response: structuredClone(response) })
  if (method === 'plan.analyze') globalThis.planAnalysisExchanges.push({ request: input, response: structuredClone(response) })
  if (method === 'plan.rollBoosters' || method === 'plan.verifyBoosterReceipt') {
    globalThis.boosterRollExchanges.push({ method, request: input, response: structuredClone(response) })
  }
  return response
}
const QuietWindow = new Proxy(electron.BrowserWindow, {
  construct(Target, args) {
    const options = { ...args[0], show: false }
    if (process.env.FITLAB_TEST_OFFSCREEN_CAPTURE === '1') {
      options.webPreferences = { ...options.webPreferences, offscreen: true }
    }
    return new Target(options)
  },
})
const original = Module._load
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent?.filename === main) {
    return new Proxy(electron, { get(target, key) { return key === 'BrowserWindow' ? QuietWindow : target[key] } })
  }
  return original.call(this, request, parent, ...rest)
}
try { require(main) }
finally { Module._load = original }
