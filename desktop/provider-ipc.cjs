const { ssoStatus } = require('./providers.cjs')

function registerProviderIpc(ipcMain, market, isTrusted) {
  ipcMain.handle('fitlab:providers', async (event, operation, params) => {
    if (!isTrusted(event)) return { ok: false, code: 'IPC_DENIED' }
    if (operation === 'ssoStatus' && params === undefined) return ssoStatus()
    if (operation !== 'marketQuote') return { ok: false, code: 'METHOD_DENIED' }
    if (!params || typeof params !== 'object' || Array.isArray(params) ||
      Object.keys(params).length !== 1 || !Object.hasOwn(params, 'typeId') ||
      !Number.isSafeInteger(params.typeId) || params.typeId <= 0) return { ok: false, code: 'INVALID_REQUEST' }
    try { return await market.quote(params.typeId) }
    catch { return { ok: false, code: 'PROVIDER_UNAVAILABLE' } }
  })
}

module.exports = { registerProviderIpc }
