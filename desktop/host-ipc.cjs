const OPERATIONS = Object.freeze({
  evaluateFit: 'fit.evaluate', searchCatalog: 'catalog.search',
  catalogType: 'catalog.type', catalogCharges: 'catalog.charges', engineInfo: 'engine.info',
  capacitorUsage: 'fit.capacitorUsage', capacitorAverage: 'fit.capacitorAverage', capacitorDiscrete: 'fit.capacitorDiscrete',
  turretApplication: 'fit.turretApplication', missileApplication: 'fit.missileApplication',
  catalogDescription: 'catalog.description', catalogTraits: 'catalog.traits', catalogEffects: 'catalog.effects',
  projectSkillPoints: 'skills.projectPoints',
  adjustSkillPrerequisites: 'skills.adjustPrerequisites',
  analyzePlan: 'plan.analyze',
  rollBoosters: 'plan.rollBoosters',
  verifyBoosterReceipt: 'plan.verifyBoosterReceipt',
})

const FAILURE_MESSAGES = Object.freeze({
  ENGINE_START: 'Cannot start NewFitlab.',
  ENGINE_EXIT: 'NewFitlab exited.',
  ENGINE_EOF: 'NewFitlab closed its response stream.',
  ENGINE_IO: 'NewFitlab connection failed.',
  ENGINE_TIMEOUT: 'NewFitlab response timed out.',
  ENGINE_PROTOCOL: 'NewFitlab returned an invalid response.',
  ENGINE_CLOSED: 'NewFitlab connection closed.',
  METHOD_DENIED: 'Unsupported engine operation.',
  INVALID_REQUEST: 'Invalid engine request.',
  ENGINE_FAILURE: 'NewFitlab operation failed.',
})

// Child diagnostics and RPC error data remain in main, even for direct bridge callers.
function rendererFailure(error) {
  if (Number.isSafeInteger(error?.code)) {
    return { code: error.code, message: 'NewFitlab rejected the request.' }
  }
  const code = typeof error?.code === 'string' && Object.hasOwn(FAILURE_MESSAGES, error.code)
    ? error.code : 'ENGINE_FAILURE'
  return { code, message: FAILURE_MESSAGES[code] }
}

function registerHostIpc(ipcMain, transport, isTrusted) {
  ipcMain.handle('fitlab:engine', async (event, operation, params) => {
    if (!isTrusted(event) || !Object.hasOwn(OPERATIONS, operation)) {
      return { ok: false, error: { code: 'IPC_DENIED', message: 'Engine operation denied.' } }
    }
    try { return { ok: true, result: await transport.request(OPERATIONS[operation], params) } }
    catch (error) {
      return { ok: false, error: rendererFailure(error) }
    }
  })
}

module.exports = { registerHostIpc }
