import companion from './hull-names.dev.json'
import type { HostNames } from '../catalog/metadata'

// Library-local display/search only. Never annotate canonical rows or the inspector fallback.
const namesByTypeId: Readonly<Record<string, HostNames>> = import.meta.env.DEV ? companion.namesByTypeId : {}
export function libraryHullNames(typeId: number): HostNames | undefined {
  return namesByTypeId[typeId]
}
