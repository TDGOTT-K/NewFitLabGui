export function isSandboxRead(method: string, url: string, allowedOrigin: string): boolean {
  if (method !== 'GET') return false
  try {
    const parsed = new URL(url)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin === allowedOrigin
  } catch {
    return false
  }
}
