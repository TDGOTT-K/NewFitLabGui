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
  fitlabEngine?: import('./lib/engine/host-contract').HostBridge
}
