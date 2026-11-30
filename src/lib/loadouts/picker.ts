import type { ReadResult } from './model'

/** A dismissed/replaced picker must not consume a late local-library read. */
export class PlanPickerRead {
  private epoch = 0
  cancel() { this.epoch++ }
  async load(read: () => ReadResult | Promise<ReadResult>, current: () => boolean): Promise<ReadResult | null> {
    const epoch = ++this.epoch
    try {
      const result = await Promise.resolve().then(() => current() && epoch === this.epoch ? read() : null)
      return epoch === this.epoch && current() ? result : null
    } catch {
      return epoch === this.epoch && current() ? { status: 'unavailable' } : null
    }
  }
}

export const matchesPickerPlan = (name: string, folderPath: string, search: string) =>
  `${name} ${folderPath}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())

export function pickerButtonIndex(length: number, current: number, direction: 1 | -1): number {
  if (!length) return -1
  return current < 0 ? direction === 1 ? 0 : length - 1 : (current + direction + length) % length
}
