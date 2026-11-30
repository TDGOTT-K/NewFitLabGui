export const PLAN_BENEFIT_FLOAT_KEY = 'fitlab-plan-affix-float'

const MARGIN = 8
const ORB_SIZE = 52
const DEFAULT_WIDTH = 330
const MIN_WIDTH = 240
const MIN_HEIGHT = 140
const DEFAULT_MAX_HEIGHT = 360

export const benefitResizeEdges = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'] as const
export type BenefitResizeEdge = typeof benefitResizeEdges[number]
export type Viewport = { width: number; height: number }
type Point = { x: number; y: number }
type PanelRect = Viewport & Point
export type BenefitFloatPreferences = Point & {
  expanded: boolean
  width: number
  height: number | null
  offsetX: number | null
  offsetY: number | null
}

export const defaultBenefitPanelSize = { width: DEFAULT_WIDTH, height: null, offsetX: null, offsetY: null }

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

export function clampBenefitOrb({ x, y }: Point, viewport: Viewport): Point {
  return {
    x: clamp(x, MARGIN, viewport.width - ORB_SIZE - MARGIN),
    y: clamp(y, MARGIN, viewport.height - ORB_SIZE - MARGIN),
  }
}

export function defaultBenefitFloat(viewport: Viewport): BenefitFloatPreferences {
  return {
    ...clampBenefitOrb({ x: viewport.width - 76, y: Math.round(viewport.height * .55) }, viewport),
    expanded: false,
    ...defaultBenefitPanelSize,
  }
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function readBenefitFloat(viewport: Viewport): BenefitFloatPreferences {
  const defaults = defaultBenefitFloat(viewport)
  try {
    const saved = JSON.parse(localStorage.getItem(PLAN_BENEFIT_FLOAT_KEY) ?? 'null')
    if (!finite(saved?.x) || !finite(saved?.y)) return defaults
    const hasOffsets = finite(saved.offsetX) && finite(saved.offsetY)
    return {
      ...clampBenefitOrb(saved, viewport),
      expanded: saved.expanded === true,
      width: finite(saved.width) ? saved.width : defaults.width,
      height: finite(saved.height) ? saved.height : null,
      offsetX: hasOffsets ? saved.offsetX : null,
      offsetY: hasOffsets ? saved.offsetY : null,
    }
  } catch {
    return defaults
  }
}

export function writeBenefitFloat(preferences: BenefitFloatPreferences) {
  try { localStorage.setItem(PLAN_BENEFIT_FLOAT_KEY, JSON.stringify(preferences)) }
  catch { /* The current editor remains usable when preferences cannot be written. */ }
}

export function placeBenefitPanel(preferences: BenefitFloatPreferences, viewport: Viewport) {
  const { x, y, offsetX, offsetY, height } = preferences
  const width = Math.min(Math.max(MIN_WIDTH, preferences.width), Math.max(0, viewport.width - 2 * MARGIN))
  const maxHeight = Math.min(height === null ? DEFAULT_MAX_HEIGHT : Math.max(MIN_HEIGHT, height),
    Math.max(0, viewport.height - 2 * MARGIN))
  const leftOfOrb = x - width - 12
  const left = offsetX === null ? (leftOfOrb >= MARGIN ? leftOfOrb : x + 64) : x + offsetX
  return {
    x: clamp(left, MARGIN, viewport.width - width - MARGIN),
    y: clamp(y + (offsetY ?? 0), MARGIN, viewport.height - maxHeight - MARGIN),
    width,
    maxHeight,
    height: height === null ? null : maxHeight,
  }
}

export function resizeBenefitPanel(edge: BenefitResizeEdge, rect: PanelRect, dx: number, dy: number,
  orb: Point, viewport: Viewport) {
  let left = rect.x, right = rect.x + rect.width, top = rect.y, bottom = rect.y + rect.height
  const minWidth = Math.min(MIN_WIDTH, viewport.width - 2 * MARGIN)
  const minHeight = Math.min(MIN_HEIGHT, viewport.height - 2 * MARGIN)
  if (edge.includes('e')) right = clamp(right + dx, left + minWidth, viewport.width - MARGIN)
  if (edge.includes('w')) left = clamp(left + dx, MARGIN, right - minWidth)
  if (edge.includes('s')) bottom = clamp(bottom + dy, top + minHeight, viewport.height - MARGIN)
  if (edge.includes('n')) top = clamp(top + dy, MARGIN, bottom - minHeight)
  return { width: right - left, height: bottom - top, offsetX: left - orb.x, offsetY: top - orb.y }
}
