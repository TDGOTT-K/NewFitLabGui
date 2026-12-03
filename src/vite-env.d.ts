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
  fitlabDraftClose?: {
    subscribe(request: (value: { id: string; kind: 'close' | 'quit' }) => void,
      cancelled: (id: string) => void): () => void
    ready(): void
    reply(id: string, approved: boolean): void
  }
  fitlabExternal?: { open(destination: 'website' | 'email'): Promise<boolean> }
  fitlabAnnouncements?: import('./lib/providers/announcements').AnnouncementBridge
  fitlabGuiStorage?: { location(): Promise<string | null>; openFolder(): Promise<boolean> }
  fitlabEngine?: import('./lib/engine/host-contract').HostBridge
  fitlabPersonalFits?: import('./lib/library/personal.svelte').PersonalFitBridge
}
