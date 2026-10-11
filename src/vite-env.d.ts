/// <reference types="svelte" />
/// <reference types="vite/client" />

interface FitlabWindowApi {
  minimize(): void
  toggleMaximize(): void
  close(): void
}

interface Window {
  /** Present only inside Electron (desktop/preload.cjs). */
  fitlabWindow?: FitlabWindowApi
  fitlabExternal?: { open(destination: 'website' | 'email'): Promise<boolean> }
  fitlabEngine?: import('./lib/engine/host-contract').HostBridge
  fitlabPersonalFits?: import('./lib/library/personal.svelte').PersonalFitBridge
}
