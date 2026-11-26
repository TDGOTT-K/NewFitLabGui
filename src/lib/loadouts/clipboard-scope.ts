/** Allow an owning library inside its own modal, but not a hidden workspace,
 * editable descendant, open confirmation, or any other topmost modal. */
export function planClipboardScope(root: HTMLElement | undefined, target: EventTarget | null, active: boolean, busy: boolean): boolean {
  if (!root || !root.isConnected || !active || busy || !(target instanceof Element) || !root.contains(target) ||
    target.closest('[hidden], [inert], [aria-hidden="true"], dialog:not([open]), input, textarea, select, [contenteditable]') ||
    !target.getClientRects().length) return false
  return ![...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].some(dialog => !dialog.contains(root))
}
