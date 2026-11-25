import fit from './contracts/fit-eval-v1.schema.json' with { type: 'json' }
import usage from './contracts/capacitor-usage-v1.schema.json' with { type: 'json' }
import average from './contracts/capacitor-average-v1.schema.json' with { type: 'json' }
import discrete from './contracts/capacitor-discrete-v1.schema.json' with { type: 'json' }
import turret from './contracts/turret-application-v1.schema.json' with { type: 'json' }
import missile from './contracts/missile-application-v1.schema.json' with { type: 'json' }
import description from './contracts/type-description-v1.schema.json' with { type: 'json' }
import traits from './contracts/type-traits-v1.schema.json' with { type: 'json' }
import effects from './contracts/type-effects-v1.schema.json' with { type: 'json' }
import points from './contracts/skill-points-v1.schema.json' with { type: 'json' }
import prerequisites from './contracts/skill-prerequisites-v1.schema.json' with { type: 'json' }
import pilotPlan from './contracts/pilot-plan-v1.schema.json' with { type: 'json' }
import pilotPlanEffects from './contracts/pilot-plan-v2.schema.json' with { type: 'json' }
import boosterPlanRoll from './contracts/booster-plan-roll-v1.schema.json' with { type: 'json' }
import { HostClientError } from './host-error'

/** Exact public schemas byte-bound to the reviewed immutable artifact.
 * No remote resolution, coercion, defaults or value mutation. This intentionally supports
 * only the vocabulary used by these checked-in contracts, not arbitrary JSON Schema. */
interface Schema {
  $id?: string; $ref?: string; $defs?: Record<string, Schema>
  type?: string | string[]; const?: unknown; enum?: unknown[]
  required?: string[]; properties?: Record<string, Schema>; additionalProperties?: boolean | Schema
  propertyNames?: Schema; items?: Schema; prefixItems?: Schema[]; minItems?: number; maxItems?: number; uniqueItems?: boolean
  minLength?: number; pattern?: string; minimum?: number; maximum?: number; maxProperties?: number
  exclusiveMinimum?: number; exclusiveMaximum?: number
  allOf?: Schema[]; oneOf?: Schema[]; not?: Schema; if?: Schema; then?: Schema; else?: Schema
}
const documents = [fit, usage, average, discrete, turret, missile, description, traits, effects, points, prerequisites, pilotPlan, pilotPlanEffects, boosterPlanRoll] as Schema[]
const registry = new Map(documents.map(schema => [schema.$id!, schema]))
const equal = (a: unknown, b: unknown): boolean => a === b // contract enums/consts are scalar
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
function typeMatches(value: unknown, type: string): boolean {
  if (type === 'null') return value === null
  if (type === 'object') return record(value)
  if (type === 'array') return Array.isArray(value)
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'integer') return typeof value === 'number' && Number.isSafeInteger(value)
  return typeof value === type
}
function resolve(ref: string, root: Schema): [Schema, Schema] {
  const [id, pointer] = ref.split('#')
  const document = id ? registry.get(id) : root
  if (!document || pointer && !/^\/\$defs\/[\w-]+(?:\/properties\/[\w-]+)*$/.test(pointer)) {
    throw new Error('Unsupported local Host schema reference.')
  }
  const [, , definition, ...properties] = pointer?.split('/') ?? []
  const schema = definition
    ? properties.filter((_, index) => index % 2 === 1)
      .reduce<Schema | undefined>((current, key) => current?.properties?.[key], document.$defs?.[definition])
    : document
  if (!schema) throw new Error('Missing local Host schema definition.')
  return [schema, document]
}
function matches(value: unknown, schema: Schema, root: Schema): boolean {
  if (schema.$ref) {
    const [target, document] = resolve(schema.$ref, root)
    if (!matches(value, target, document)) return false
  }
  if (Object.hasOwn(schema, 'const') && !equal(value, schema.const)) return false
  if (schema.enum && !schema.enum.some(item => equal(value, item))) return false
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some(type => typeMatches(value, type))) return false
  // Even a number constrained only by enum/const must not admit non-JSON values.
  if (typeof value === 'number' && !Number.isFinite(value)) return false
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum || schema.maximum !== undefined && value > schema.maximum ||
      schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum || schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) return false
  }
  if (typeof value === 'string' && (schema.minLength !== undefined && [...value].length < schema.minLength ||
    schema.pattern !== undefined && !new RegExp(schema.pattern).test(value))) return false
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems || schema.maxItems !== undefined && value.length > schema.maxItems) return false
    if (schema.uniqueItems && new Set(value.map(item => JSON.stringify(item))).size !== value.length) return false
    if (schema.prefixItems && !schema.prefixItems.every((part, index) => index >= value.length || matches(value[index], part, root))) return false
    if (schema.items && !value.slice(schema.prefixItems?.length ?? 0).every(item => matches(item, schema.items!, root))) return false
  }
  if (record(value)) {
    if (schema.maxProperties !== undefined && Object.keys(value).length > schema.maxProperties) return false
    if (schema.required?.some(key => !Object.hasOwn(value, key))) return false
    for (const [key, item] of Object.entries(value)) {
      if (schema.propertyNames && !matches(key, schema.propertyNames, root)) return false
      if (schema.properties && Object.hasOwn(schema.properties, key)) {
        if (!matches(item, schema.properties[key]!, root)) return false
      } else if (schema.additionalProperties === false || typeof schema.additionalProperties === 'object' &&
        !matches(item, schema.additionalProperties, root)) return false
    }
  }
  if (schema.allOf && !schema.allOf.every(part => matches(value, part, root))) return false
  if (schema.oneOf && schema.oneOf.filter(part => matches(value, part, root)).length !== 1) return false
  if (schema.not && matches(value, schema.not, root)) return false
  if (schema.if) {
    const branch = matches(value, schema.if, root) ? schema.then : schema.else
    if (branch && !matches(value, branch, root)) return false
  }
  return true
}
export function assertContract(version: string, definition: string, value: unknown): void {
  const root = registry.get(`urn:newfitlab:${version}`), schema = root?.$defs?.[definition]
  if (!root || !schema || !matches(value, schema, root)) {
    throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned an invalid versioned payload.')
  }
}
