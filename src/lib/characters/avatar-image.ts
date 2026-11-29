export const AVATAR_TYPES = 'image/png,image/jpeg,image/webp,image/gif'
export const AVATAR_MAX_FILE_BYTES = 10 * 1024 * 1024
const SIZE = 256
const PNG_URL = 'data:image/png;base64,'
const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n'
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ ((byte & 1) ? 0xedb88320 : 0)
  return byte
})

function uint32(bytes: string, offset: number) {
  return ((bytes.charCodeAt(offset) << 24) | (bytes.charCodeAt(offset + 1) << 16) |
    (bytes.charCodeAt(offset + 2) << 8) | bytes.charCodeAt(offset + 3)) >>> 0
}

function hasChunkChecksum(png: string, start: number, end: number) {
  let crc = 0xffffffff
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ png.charCodeAt(i)) & 0xff]!
  return ((crc ^ 0xffffffff) >>> 0) === uint32(png, end)
}

export type CustomAvatar = { kind: 'custom'; png: string }

/** Stored images have the bounded dimensions and raster format produced by our canvas. */
export function isAvatarPng(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith(PNG_URL) || value.length > 400_000) return false
  const encoded = value.slice(PNG_URL.length)
  if (!encoded.length || encoded.length % 4 || /[^A-Za-z0-9+/]/.test(encoded.replace(/={1,2}$/, ''))) return false
  const png = atob(encoded)
  if (!png.startsWith(PNG_SIGNATURE + '\x00\x00\x00\x0dIHDR\x00\x00\x01\x00\x00\x00\x01\x00') ||
      png.charCodeAt(24) !== 8 || ![2, 6].includes(png.charCodeAt(25)) ||
      png.slice(26, 29) !== '\x00\x00\x00' || !hasChunkChecksum(png, 12, 29)) return false
  let hasPixels = false
  for (let offset = 33; offset + 12 <= png.length;) {
    const length = uint32(png, offset)
    const end = offset + 12 + length
    if (end > png.length || !hasChunkChecksum(png, offset + 4, end - 4)) return false
    const type = png.slice(offset + 4, offset + 8)
    if (type === 'IEND') return hasPixels && end === png.length && png.slice(offset) === '\x00\x00\x00\x00IEND\xaeB\x60\x82'
    if (type === 'IDAT') hasPixels ||= length > 0
    else if (!['sRGB', 'pHYs', 'gAMA', 'cHRM'].includes(type)) return false
    offset = end
  }
  return false
}

function isSupportedRaster(header: string): boolean {
  return header.startsWith(PNG_SIGNATURE) || header.startsWith('\xff\xd8\xff') ||
    header.startsWith('GIF87a') || header.startsWith('GIF89a') ||
    (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP')
}

export async function cropAvatar(file: File, isCurrent: () => boolean): Promise<CustomAvatar | null> {
  const prefix = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  if (!isCurrent()) return null
  if (!isSupportedRaster(String.fromCharCode(...prefix))) throw new Error('Unsupported avatar image')
  const bitmap = await createImageBitmap(file)
  try {
    if (!isCurrent()) return null
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIZE
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not create avatar canvas')
    const side = Math.min(bitmap.width, bitmap.height)
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE)
    const png = canvas.toDataURL('image/png')
    if (!isAvatarPng(png)) throw new Error('Could not encode avatar PNG')
    return { kind: 'custom', png }
  } finally {
    bitmap.close()
  }
}
