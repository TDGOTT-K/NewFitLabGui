export const PLAN_WORKSPACE_SIZE_KEY = 'fitlab-plan-workspace-size'
export const DEFAULT_PLAN_WORKSPACE_SIZE = { width: 260, height: 205 } as const
export type WorkspaceAxis = keyof typeof DEFAULT_PLAN_WORKSPACE_SIZE
export type WorkspaceSize = Record<WorkspaceAxis, number>

export function readWorkspaceSize(storage: Pick<Storage, 'getItem'>): WorkspaceSize {
  const size = { ...DEFAULT_PLAN_WORKSPACE_SIZE } as WorkspaceSize
  try {
    const saved = JSON.parse(storage.getItem(PLAN_WORKSPACE_SIZE_KEY) ?? 'null')
    for (const axis of ['width', 'height'] as const) {
      const value: unknown = saved?.[axis]
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) size[axis] = value
    }
  } catch { /* The default workspace remains usable when storage is unavailable. */ }
  return size
}

export function writeWorkspaceSize(storage: Pick<Storage, 'setItem'>, size: WorkspaceSize) {
  try { storage.setItem(PLAN_WORKSPACE_SIZE_KEY, JSON.stringify(size)) }
  catch { /* Resizing remains usable for the current entry. */ }
}

export function workspaceSizeBounds(width: number, height: number, headerHeight: number) {
  if (!width || !height) return null
  const maxWidth = Math.max(160, width - 300)
  return {
    width: { min: Math.min(200, maxWidth), max: maxWidth },
    height: { min: 100, max: Math.max(100, height - headerHeight - 220) },
  }
}

export function clampWorkspaceSize(value: number, { min, max }: { min: number; max: number }) {
  return Math.max(min, Math.min(max, value))
}
