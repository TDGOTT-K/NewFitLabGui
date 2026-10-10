import type { LibraryFit } from './model'
import { workbench } from '../workbench/store.svelte'

class LibrarySelection {
  open(fit: LibraryFit) {
    workbench.open(fit)
    location.hash = 'fitting'
  }
}

export const librarySelection = new LibrarySelection()
