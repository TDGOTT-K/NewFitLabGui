const OPERATIONS = Object.freeze({
  evaluateFit: 'fit.evaluate', searchCatalog: 'catalog.search',
  catalogType: 'catalog.type', catalogCharges: 'catalog.charges', engineInfo: 'engine.info',
})

function registerHostIpc(ipcMain, transport, isTrusted) {
  ipcMain.handle('fitlab:engine', async (event, operation, params) => {
    if (!isTrusted(event) || !Object.hasOwn(OPERATIONS, operation)) {
      return { ok: false, error: { code: 'IPC_DENIED', message: 'Engine operation denied.' } }
    }
    try { return { ok: true, result: await transport.request(OPERATIONS[operation], params) } }
    catch (error) {
      return { ok: false, error: { code: error.code ?? 'ENGINE_FAILURE', message: error.message,
        ...(error.data === undefined ? {} : { data: error.data }) } }
    }
  })
}

module.exports = { registerHostIpc }
