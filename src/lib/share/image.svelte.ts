import { HOST_SCHEMA } from '../engine/host-contract'
import { copyPayload, type FitCopy } from '../library/clipboard.svelte'
import { exampleFits, type LibraryFit } from '../library/model'
import { personalLibrary } from '../library/personal.svelte'
import { route } from '../router.svelte'
import { emptyFitting, engineInput } from '../workbench/fitting'
import { workbench } from '../workbench/store.svelte'
import { prepareImage } from './image'

export interface ImageRequest {
  name: string
  owns: () => boolean
  prepare: () => ReturnType<typeof prepareImage>
}

class ShareImage {
  current = $state.raw<ImageRequest | null>(null)

  editor(origin: HTMLElement) {
    if (route.current !== 'fitting' || workbench.editorDeleted) return
    const owner = workbench.viewOwner
    this.open(origin, workbench.captureFit(), () => owner === workbench.viewOwner && !workbench.editorDeleted)
  }

  row(origin: HTMLElement, row: LibraryFit) {
    if (route.current !== 'library' || workbench.saving || workbench.deletingId) return
    const id = row.id
    const working = () => id === workbench.fit.id && id.startsWith('personal-') && workbench.dirty
    if (working()) {
      const owner = workbench.viewOwner
      this.open(origin, workbench.captureFit(), () => owner === workbench.viewOwner && working())
      return
    }
    const saved = personalLibrary.fits.find(fit => fit.id === id)
    if (saved) {
      this.open(origin, copyPayload(saved), () => personalLibrary.fits.includes(saved) && !working())
      return
    }
    // The fixed example opens with emptyFitting, independently of any edits
    // made while its editor was open. Never fall back to the current editor.
    const example = exampleFits.find(fit => fit.id === id)
    if (example) this.open(origin, copyPayload({ ...example,
      request: { ...engineInput(emptyFitting(example.shipId)), schemaVersion: HOST_SCHEMA } }), () => true)
  }

  private open(origin: HTMLElement, snapshot: FitCopy, owns: () => boolean) {
    if (!origin.isConnected || this.current) return
    // FitCopy admits no top-level scenarios. Strip any carried request scenarios
    // from the detached clone only; the Host schema still gates every other field.
    if ('scenarios' in snapshot.request) delete snapshot.request.scenarios
    const page = route.current, engine = workbench.engineClient
    origin.focus({ preventScroll: true })
    this.current = {
      name: snapshot.name,
      owns: () => route.current === page && origin.isConnected && engine === workbench.engineClient && owns(),
      prepare: () => prepareImage(snapshot, engine),
    }
  }
}
export const shareImage = new ShareImage()
