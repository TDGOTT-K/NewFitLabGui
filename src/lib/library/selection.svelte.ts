import type { LibraryFit } from './model'
import { workbench } from '../workbench/store.svelte'

class LibrarySelection {
  async open(fit: LibraryFit) {
    if (await workbench.open(fit)) location.hash = 'fitting'
  }
}

export const librarySelection = new LibrarySelection()
