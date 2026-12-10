/** Treat store / .env / IPC values as a boolean HTTPS flag. */
export function normalizeHttpsEnabled(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true'
}

function isIpv4Host(value: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)
}

/** Strip scheme/port/path from a pasted URL. Accepts DNS names and IPv4. */
export function normalizeTlsHostname(value: unknown): string {
  let raw = String(value ?? '')
    .trim()
    .toLowerCase()
  if (!raw) return ''
  raw = raw.replace(/^https?:\/\//, '')
  raw = raw.split('/')[0] ?? ''
  raw = raw.replace(/:\d+$/, '')
  if (raw.startsWith('[') && raw.endsWith(']')) raw = raw.slice(1, -1)
  if (isIpv4Host(raw)) return raw
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      raw
    ) &&
    raw !== 'localhost'
  ) {
    return ''
  }
  return raw
}

/** Normalize textarea / array input into unique TLS SAN hostnames. */
export function normalizeTlsHostnames(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/)
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of parts) {
    const host = normalizeTlsHostname(part)
    if (!host || seen.has(host)) continue
    seen.add(host)
    out.push(host)
  }
  return out
}

export function httpScheme(httpsEnabled: boolean): 'http' | 'https' {
  return httpsEnabled ? 'https' : 'http'
}

export function wsScheme(httpsEnabled: boolean): 'ws' | 'wss' {
  return httpsEnabled ? 'wss' : 'ws'
}

export function formatAccessUrl(host: string, port: number, httpsEnabled: boolean): string {
  return `${httpScheme(httpsEnabled)}://${host}:${port}`
}

export type WebServerTlsStatus = {
  dir: string
  caPath: string
  hasCa: boolean
  hasServer: boolean
  sans: string[]
  notAfter: string
  fingerprint256: string
}

export function emptyTlsStatus(dir = ''): WebServerTlsStatus {
  return {
    dir,
    caPath: '',
    hasCa: false,
    hasServer: false,
    sans: [],
    notAfter: '',
    fingerprint256: ''
  }
}

export type WebServerSyncInfo = {
  running: boolean
  port: number | null
  configuredPort: number
  preferredMode: 'local' | 'lan'
  hostname: string | null
  lanMode: boolean
  addresses: string[]
  editorUrl: string | null
  httpsEnabled: boolean
  /** Extra DNS/IP names stored for certificate SANs (DDNS, public IP). */
  tlsHostnames: string[]
  tls: WebServerTlsStatus
}
