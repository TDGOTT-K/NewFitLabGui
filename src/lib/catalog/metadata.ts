/** Exact additive fit-eval-v1 DTO metadata at NewFitlab 411430f9. */
export type HostNames = Readonly<Partial<Record<'en' | 'zh' | 'ja' | 'de' | 'ru' | 'fr', string>>>
export interface HostAttributeInfo {
  name: string; displayName: HostNames; unitId: number | null; unit: { displayName: HostNames } | null
}
