export interface QuitConsentProof {
  choice: string
  activations: { choice: string; trusted: boolean; active: boolean }[]
  requests: { id: string; kind: string }[]
  approvals: string[]
  closed: boolean
  crashed: boolean
  exitCode: number | null
  signalCode: string | null
}

/** Only the terminating consent click may lose its protocol acknowledgement.
 * A closed target alone is not success: require the exact trusted activation,
 * matching main-process consent, application close and a normal unsignalled exit.
 * The caller must still verify the exact disk state and restart the application.
 */
export function expectedQuitClickInterruption(error: unknown, proof: QuitConsentProof): boolean {
  return error instanceof Error && /^locator\.click: Target page, context or browser has been closed(?:\r?\n|$)/.test(error.message) &&
    ['save', 'discard'].includes(proof.choice) && proof.activations.length === 1 &&
    proof.activations[0]!.choice === proof.choice && proof.activations[0]!.trusted && proof.activations[0]!.active &&
    proof.requests.length === 1 && !!proof.requests[0]!.id && ['close', 'quit'].includes(proof.requests[0]!.kind) &&
    proof.approvals.length === 1 && proof.approvals[0] === proof.requests[0]!.id &&
    proof.closed && !proof.crashed && proof.exitCode === 0 && proof.signalCode === null
}
