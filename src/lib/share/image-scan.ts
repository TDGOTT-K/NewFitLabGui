import jsQR from 'jsqr'
import { to64 } from './binary'
import { ShareError } from './diagnostics'
import type { Message } from '../i18n/keyed/messages'

export const MAX_BATCH = 24
const MAX_BYTES = 25 * 1024 * 1024
const MAX_PIXELS = 50_000_000
const SIDE = 1200

/** QR byte segments are not necessarily UTF-8. Only transport them; the
 * existing frame reader is the sole authority on version, kind and integrity. */
export function imageTransport({ data, binaryData }: { data: string; binaryData: number[] }): string | undefined {
  const [a, b, c, d] = binaryData
  if ((a === 0x4b || a === 0x4c) && b === 0xf1) return 'EVF4:' + to64(Uint8Array.from(binaryData))
  if (a === 69 && b === 86 && c === 70 && (d === 50 || d === 51)) return 'EVFB:' + to64(Uint8Array.from(binaryData))
  const text = data.trim()
  if (/^(EVF4|EVFB|EVFL1):/.test(text)) return text
  if (/^EVF[A-Z0-9]*:/.test(text)) throw new ShareError({ key: 'share.errorVersion', params: {} } satisfies Message)
  // Website/download codes and other QR contents are not fitting parts.
}

export function checkImageSize(bytes: number, width = 0, height = 0) {
  if (bytes > MAX_BYTES) throw new ShareError({ key: 'imageImport.bytes', params: {} } satisfies Message)
  if (width * height > MAX_PIXELS) throw new ShareError({ key: 'imageImport.pixels', params: {} } satisfies Message)
}

function detect(ctx: CanvasRenderingContext2D, codes: Set<string>) {
  const { width, height } = ctx.canvas
  for (let pass = 0; pass < 8; pass++) {
    const pixels = ctx.getImageData(0, 0, width, height)
    const qr = jsQR(pixels.data, width, height, { inversionAttempts: 'dontInvert' })
    if (!qr) return
    const code = imageTransport(qr)
    if (code) codes.add(code)
    // Erase just this symbol on the scratch surface to find adjacent parts.
    const { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner } = qr.location
    ctx.beginPath()
    ctx.moveTo(topLeftCorner.x, topLeftCorner.y)
    for (const p of [topRightCorner, bottomRightCorner, bottomLeftCorner]) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.fill()
  }
}

// A dark fitting screenshot can contain several small codes on white panels.
// Find long white top edges and crop those squares before trying full-res tiles.
function panels(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  const { data } = ctx.getImageData(0, 0, width, height)
  const boxes: { x: number; y: number; size: number }[] = []
  for (let y = 0; y < height && boxes.length < MAX_BATCH; y += 2) {
    let left = 0
    for (let x = 0; x <= width; x++) {
      const i = (y * width + x) * 4
      if (x < width && data[i]! > 235 && data[i + 1]! > 235 && data[i + 2]! > 235) continue
      const size = x - left
      if (size >= 48 && size < width * .95 && y + size <= height + 2 &&
          !boxes.some(b => left >= b.x - 2 && left < b.x + b.size && y < b.y + b.size)) {
        boxes.push({ x: left, y, size })
        if (boxes.length === MAX_BATCH) return boxes
      }
      left = x + 1
    }
  }
  return boxes
}

export async function scanImage(file: File, owns: () => boolean): Promise<string[]> {
  checkImageSize(file.size)
  const canvas = document.createElement('canvas')
  const bitmap = await createImageBitmap(file)
  try {
    const { width, height } = bitmap
    checkImageSize(file.size, width, height)
    const codes = new Set<string>()
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error()
    function draw(x: number, y: number, w: number, h: number, scale: number) {
      canvas.width = Math.max(1, Math.round(w * scale))
      canvas.height = Math.max(1, Math.round(h * scale))
      ctx!.fillStyle = 'white'
      ctx!.fillRect(0, 0, canvas.width, canvas.height)
      ctx!.drawImage(bitmap, x, y, w, h, 0, 0, canvas.width, canvas.height)
    }
    if (!owns() || Math.min(width, height) < 21) return []
    const scale = Math.min(1, SIDE / Math.max(width, height))
    draw(0, 0, width, height, scale)
    const crops = panels(ctx)
    detect(ctx, codes)
    for (const { x, y, size } of crops) {
      await yieldTile()
      if (!owns()) return []
      const side = size / scale
      draw(x / scale, y / scale, side, side, Math.min(2, 720 / side))
      detect(ctx, codes)
    }
    if (scale === 1 && !codes.size) {
      draw(0, 0, width, height, Math.min(2, SIDE / Math.max(width, height)))
      detect(ctx, codes)
    }
    if (scale < 1) {
      const w = Math.min(SIDE, width), h = Math.min(SIDE, height)
      for (let y = height - h; ; y = Math.max(0, y - SIDE / 2)) {
        for (let x = width - w; ; x = Math.max(0, x - SIDE / 2)) {
          await yieldTile()
          if (!owns()) return []
          draw(x, y, w, h, 1)
          detect(ctx, codes)
          if (codes.size > 48) throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
          if (!x) break
        }
        if (!y) break
      }
    }
    return [...codes]
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

const yieldTile = () => new Promise<void>(resolve => setTimeout(resolve, 0))
