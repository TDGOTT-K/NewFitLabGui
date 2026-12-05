export class HostClientError extends Error {
  code: string | number
  data?: unknown

  constructor(code: string | number, message: string, data?: unknown) {
    super(message)
    this.name = 'HostClientError'
    this.code = code
    this.data = data
  }
}
