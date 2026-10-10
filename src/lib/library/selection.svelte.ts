import type { LibraryFit } from './model'

class LibrarySelection {
  fit = $state<LibraryFit | null>(null)

  open(fit: LibraryFit) {
    this.fit = fit
    location.hash = 'fitting'
  }
}

export const librarySelection = new LibrarySelection()
