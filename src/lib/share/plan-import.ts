import type { Message } from '../i18n/keyed/messages'
import { ShareError } from './diagnostics'
import { inspectPlanFrames } from './frames'
import { record } from './payload'

const textLimit = 250_000

interface QrReader {
  detect(image: ImageBitmap): Promise<{ rawValue: string }[]>
}

async function scan(file: File, current: () => boolean) {
  const Detector = (globalThis as typeof globalThis & {
    BarcodeDetector?: new (options: { formats: string[] }) => QrReader
  }).BarcodeDetector
  if (!Detector) throw new ShareError({ key: 'planShare.scanner', params: {} } satisfies Message)
  const image = await createImageBitmap(file)
  try {
    if (!current()) return []
    if (image.width * image.height > 50_000_000) throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
    const results = await new Detector({ formats: ['qr_code'] }).detect(image)
    const codes = results.map(result => result.rawValue).filter(value => /^(EVF4|EVFB|EVFL1|FPLAN1):/.test(value))
    if (!codes.length) throw new ShareError({ key: 'planShare.noCode', params: {} } satisfies Message)
    return codes
  } finally {
    image.close()
  }
}

/** Bound each acquisition independently. Keep only checked frame strings between batches. */
export async function readPlanFiles(files: File[], previous: string[], current: () => boolean) {
  if (files.length > 24) throw new ShareError({ key: 'planShare.batch', params: {} } satisfies Message)
  const codes = new Set(previous)
  for (const file of files) {
    if (!current()) return
    const image = file.type.startsWith('image/')
    if (file.size > (image ? 25 * 1024 * 1024 : textLimit))
      throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
    if (!image) return { text: await file.text() }
    const parts = await scan(file, current)
    if (!current()) return
    for (const code of parts) {
      if (code.length > 34005) throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
      codes.add(code)
      if (codes.size > 48) throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
    }
  }
  const progress = await inspectPlanFrames([...codes])
  return { codes: [...codes], ...progress }
}

/** Transport syntax only. A parsed object is never a validated Library plan. */
export function parsePlanText(input: string): Record<string, unknown> {
  if (input.length > textLimit) throw new ShareError({ key: 'share.errorTooLarge', params: {} })
  const header = /^FITLAB-PLAN\/4\r?\n/.exec(input)
  if (!header) throw new ShareError({ key: 'planShare.header', params: {} })
  try {
    return record(JSON.parse(input.slice(header[0].length)))
  } catch {
    throw new ShareError({ key: 'share.errorStructure', params: {} })
  }
}
