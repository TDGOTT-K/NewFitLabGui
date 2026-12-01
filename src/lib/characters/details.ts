import type { CatalogClient, CatalogItem } from '../catalog/types'
import type { TypeDescription } from '../engine/catalog-contract'
import { readDeclaration, type DeclarationReading } from '../item-info/declarations'
import { informationFailure } from '../item-info/model'

/** GUI modal context only. All description transport/decoding stays in the existing catalog. */
export interface SkillDetailsRequest {
  skill: Pick<CatalogItem, 'typeId' | 'name' | 'englishName' | 'names'>
  client: CatalogClient
  origin: HTMLElement
}
export interface SkillDetailsState {
  request: SkillDetailsRequest
  reading: DeclarationReading<TypeDescription> | null
}

export class SkillDetailsController {
  private generation = 0
  current: SkillDetailsRequest | null = null
  constructor(private publish: (value: SkillDetailsState | null) => void) {}

  async open(request: SkillDetailsRequest) {
    const generation = ++this.generation
    this.current = request
    this.publish({ request, reading: null })
    let reading: DeclarationReading<TypeDescription>
    try {
      reading = await readDeclaration(request.client, request.skill.typeId, 'description')
    } catch (cause) {
      // Also contain a denied optional-capability getter; never echo exception text.
      reading = { status: 'unavailable', value: null, diagnostic: informationFailure(cause) }
    }
    if (generation === this.generation && this.current === request) this.publish({ request, reading })
  }

  close(request: SkillDetailsRequest) {
    if (this.current !== request) return
    this.generation++; this.current = null; this.publish(null)
  }
}

/** Native dialog already restores focus in the usual case. Never steal it from
 * another control/modal, or restore into a retired/hidden character view. */
export function restoreSkillDetailsFocus(origin: HTMLElement, panel: HTMLDialogElement, page: Document) {
  const active = page.activeElement
  if (!origin.isConnected || !origin.checkVisibility({ checkVisibilityCSS: true }) || page.querySelector('dialog[open]')) return
  if (active === null || active === page.body || active === origin || panel.contains(active)) {
    origin.focus({ preventScroll: true })
  }
}
