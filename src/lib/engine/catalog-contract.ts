import type { HostAttributeInfo, HostNames } from '../catalog/metadata'

interface CatalogIdentity { engineVersion: string; dataBuild: number; dataSourceSha256: string; typeId: number }
export interface TypeDescription extends CatalogIdentity {
  schemaVersion: 'type-description-v1'; source: 'official-sde:types.description'; textFormat: 'eve-markup'
  description: Record<string, string> | null
}
export interface TraitBonus {
  declarationIndex: number; importance: number | null; bonus: number | null; unitId: number | null
  unit: { displayName: HostNames } | null; isPositive: boolean | null; bonusText: Record<string, string> | null
}
export interface TypeTraits extends CatalogIdentity {
  schemaVersion: 'type-traits-v1'; source: 'official-sde:typeBonus'; semantics: 'display-declarations'; textFormat: 'eve-markup'
  traits: { iconId: number | null; roleBonuses: TraitBonus[] | null
    types: { declarationIndex: number; skillTypeId: number; bonuses: TraitBonus[] }[] | null
    miscBonuses: TraitBonus[] | null } | null
}
export interface AttributeReference { attributeId: number; info: HostAttributeInfo | null }
export interface EffectDeclaration {
  effectId: number; isDefault: boolean; name: string; category: number; isOffensive: boolean; isAssistance: boolean
  durationAttribute: AttributeReference | null; dischargeAttribute: AttributeReference | null; rangeAttribute: AttributeReference | null
  falloffAttribute: AttributeReference | null; trackingSpeedAttribute: AttributeReference | null; resistanceAttribute: AttributeReference | null
  modifiers: { declarationIndex: number; func: 'ItemModifier' | 'LocationModifier' | 'LocationGroupModifier' |
    'LocationRequiredSkillModifier' | 'OwnerRequiredSkillModifier' | 'EffectStopper'
    domain: 'shipID' | 'charID' | 'itemID' | 'otherID' | 'targetID' | 'structureID'; operation: number | null
    modifiedAttribute: AttributeReference | null; modifyingAttribute: AttributeReference | null
    filter: { kind: 'groupId' | 'skillTypeId' | 'effectId'; id: number } | null }[]
}
export interface TypeEffects extends CatalogIdentity {
  schemaVersion: 'type-effects-v1'; source: 'official-sde:typeDogma.dogmaEffects+dogmaEffects'
  semantics: 'static-declarations'; effects: EffectDeclaration[]
}
export interface SkillPointInput { typeId: number; level: number; reportedSkillPoints?: number | null }
export interface SkillPointRequest { schemaVersion: 'skill-points-v1'; skills: SkillPointInput[] }
export interface SkillPoints {
  schemaVersion: 'skill-points-v1'; engineVersion: string; dataBuild: number; dataSourceSha256: string
  rule: { version: 'skill-level-sp-v1'; implementation: 'legacy'; revision: string; sourcePath: string; sourceSha256: string
    sourceUrl: string; confidence: 'medium'; rankAttributeId: 275; rounding: 'nearestMidpointAwayFromZero' }
  skillPointSemantics: 'minimumAtRequestedLevels'; complete: boolean; minimumTotal: number | null; knownMinimumSubtotal: number
  skills: { typeId: number; level: number; thresholds: (number | null)[] | null; minimumSkillPoints: number | null
    unavailableReason: string | null; reportedSkillPoints: number | null; projectedLevel: number | null }[]
}
