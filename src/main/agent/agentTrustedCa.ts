import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { X509Certificate } from 'node:crypto'
import tls, { getCACertificates } from 'node:tls'
import type { AgentTrustedCaInfo } from '../../shared/ipc'

const FILE_NAME = 'agent-ca.crt'

export function agentTrustedCaPath(userData: string): string {
  return join(userData, FILE_NAME)
}

function wrapPem(raw: string): string {
  const text = raw.trim()
  if (text.includes('BEGIN CERTIFICATE')) return text.includes('\n') ? `${text}\n` : text
  return `-----BEGIN CERTIFICATE-----\n${text}\n-----END CERTIFICATE-----\n`
}

/** Accept a single X.509 PEM; reject private keys / garbage. */
export function parseAgentCaPem(raw: string): { pem: string; info: AgentTrustedCaInfo; isCa: boolean } {
  const pem = wrapPem(raw)
  let cert: X509Certificate
  try {
    cert = new X509Certificate(pem)
  } catch {
    throw new Error('CA 인증서 파일이 올바르지 않습니다. Mac에서 내보낸 ca.crt를 선택하세요.')
  }
  if (pem.includes('PRIVATE KEY')) {
    throw new Error('개인키가 포함된 파일은 사용할 수 없습니다. ca.crt만 선택하세요.')
  }
  const isCa = Boolean(cert.ca)
  const subject = cert.subject || 'Neo CA'
  return {
    pem,
    isCa,
    info: {
      present: true,
      subject,
      fingerprint256: cert.fingerprint256,
      pinnedLeaf: !isCa
    }
  }
}

export function isAgentTrustCa(pem: string | null | undefined): boolean {
  if (!pem?.trim()) return false
  try {
    return Boolean(new X509Certificate(pem).ca)
  } catch {
    return false
  }
}

export function readAgentTrustedCa(userData: string): string | null {
  const path = agentTrustedCaPath(userData)
  if (!existsSync(path)) return null
  try {
    const parsed = parseAgentCaPem(readFileSync(path, 'utf8'))
    return parsed.pem
  } catch {
    return null
  }
}

export function agentTrustedCaInfo(userData: string): AgentTrustedCaInfo {
  const path = agentTrustedCaPath(userData)
  if (!existsSync(path)) return { present: false }
  try {
    return parseAgentCaPem(readFileSync(path, 'utf8')).info
  } catch {
    return { present: false }
  }
}

export function saveAgentTrustedCa(userData: string, raw: string): AgentTrustedCaInfo {
  const { pem, info } = parseAgentCaPem(raw)
  writeFileSync(agentTrustedCaPath(userData), pem, 'utf8')
  return info
}

export function clearAgentTrustedCa(userData: string): void {
  const path = agentTrustedCaPath(userData)
  if (existsSync(path)) unlinkSync(path)
}

function derToPem(raw: Buffer): string {
  const b64 = raw.toString('base64')
  const lines = b64.match(/.{1,64}/g) ?? [b64]
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`
}

function isIpv4Host(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)
}

type PeerCert = {
  raw?: Buffer
  fingerprint?: string
  fingerprint256?: string
  issuerCertificate?: PeerCert
}

function pickCaPemFromPeerChain(leaf: PeerCert): string {
  const chain: PeerCert[] = []
  const seen = new Set<string>()
  let current: PeerCert | undefined = leaf
  while (current?.raw) {
    const key = String(current.fingerprint256 || current.fingerprint || chain.length)
    if (seen.has(key)) break
    seen.add(key)
    chain.push(current)
    const next: PeerCert | undefined = current.issuerCertificate
    if (!next || next === current) break
    current = next
  }

  for (const entry of [...chain].reverse()) {
    if (!entry.raw) continue
    const pem = derToPem(Buffer.from(entry.raw))
    try {
      if (new X509Certificate(pem).ca) return pem
    } catch {
      /* try next */
    }
  }

  // Last resort: self-signed leaf (unusual for Neo).
  if (!leaf.raw) throw new Error('서버 인증서를 받지 못했습니다.')
  return derToPem(Buffer.from(leaf.raw))
}

/**
 * Prefer GET /api/tls/ca (insecure once). Fall back to the TLS peer chain and
 * pick the certificate with CA:true — never the end-entity leaf when a CA exists.
 */
export async function fetchPeerCaPemFromOrigin(origin: string): Promise<string> {
  let url: URL
  try {
    url = new URL(origin.trim())
  } catch {
    throw new Error('서버 주소가 올바르지 않습니다.')
  }
  if (url.protocol !== 'https:') {
    throw new Error('HTTPS 주소에서만 CA를 가져올 수 있습니다.')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const port = Number(url.port || 443)
  if (!host || !Number.isFinite(port)) {
    throw new Error('서버 주소가 올바르지 않습니다.')
  }

  let endpointHint = false

  // 1) Dedicated CA endpoint (works even when the TLS chain omits the issuer).
  try {
    const { Agent, fetch: undiciFetch } = await import('undici')
    const insecure = new Agent({
      connect: { rejectUnauthorized: false },
      bodyTimeout: 8_000,
      headersTimeout: 8_000
    })
    try {
      const response = await undiciFetch(new URL('/api/tls/ca', url.origin), {
        method: 'GET',
        dispatcher: insecure,
        signal: AbortSignal.timeout(8_000)
      })
      if (response.ok) {
        const data = (await response.json()) as { ok?: boolean; caPem?: string }
        if (data?.caPem?.trim()) {
          const parsed = parseAgentCaPem(data.caPem)
          if (!parsed.isCa) {
            throw new Error('서버가 CA가 아닌 인증서를 보냈습니다.')
          }
          return parsed.pem
        }
      } else if (response.status === 401 || response.status === 404) {
        // Old Mac builds route this behind login or lack the handler entirely.
        endpointHint = true
      }
    } finally {
      await insecure.close().catch(() => undefined)
    }
  } catch {
    /* fall through to peer-chain extraction */
  }

  // 2) Walk the TLS peer chain and keep the CA certificate.
  return await new Promise<string>((resolve, reject) => {
    const sock = tls.connect(
      {
        host,
        port,
        ...(isIpv4Host(host) ? {} : { servername: host }),
        rejectUnauthorized: false,
        timeout: 8_000
      },
      () => {
        try {
          const leaf = sock.getPeerCertificate(true) as PeerCert
          if (!leaf?.raw) throw new Error('서버 인증서를 받지 못했습니다.')
          const pem = pickCaPemFromPeerChain(leaf)
          const parsed = parseAgentCaPem(pem)
          if (!parsed.isCa) {
            throw new Error(
              endpointHint
                ? '이 Mac 서버는 CA 공개 API가 없고, TLS 체인에도 Local CA가 없습니다. Mac을 최신으로 올린 뒤 다시 시도하거나, Mac에서 내보낸 ca.crt를 「파일로 CA 넣기」로 등록하세요.'
                : '서버 체인에서 CA를 찾지 못했습니다. Mac에서 내보낸 ca.crt를 「파일로 CA 넣기」로 등록하거나, Mac/서버를 최신으로 올린 뒤 「이 서버에서 CA 가져오기」를 다시 하세요.'
            )
          }
          sock.end()
          resolve(parsed.pem)
        } catch (error) {
          sock.destroy()
          reject(
            error instanceof Error
              ? error
              : new Error('서버 CA를 읽지 못했습니다.')
          )
        }
      }
    )
    sock.on('timeout', () => {
      sock.destroy()
      reject(new Error('서버 응답이 없습니다. 주소와 Mac 서버 실행 상태를 확인해 주세요.'))
    })
    sock.on('error', (error) => {
      reject(
        error instanceof Error
          ? error
          : new Error('서버에 연결할 수 없습니다.')
      )
    })
  })
}

function connectPeerLeaf(
  origin: string
): Promise<{ leaf: X509Certificate; pem: string }> {
  const url = new URL(origin.trim())
  if (url.protocol !== 'https:') {
    return Promise.reject(new Error('HTTPS 주소에서만 서버 인증서를 읽을 수 있습니다.'))
  }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const port = Number(url.port || 443)
  if (!host || !Number.isFinite(port)) {
    return Promise.reject(new Error('서버 주소가 올바르지 않습니다.'))
  }
  return new Promise((resolve, reject) => {
    const sock = tls.connect(
      {
        host,
        port,
        ...(isIpv4Host(host) ? {} : { servername: host }),
        rejectUnauthorized: false,
        timeout: 8_000
      },
      () => {
        try {
          const peer = sock.getPeerCertificate()
          if (!peer?.raw) throw new Error('서버 인증서를 받지 못했습니다.')
          const raw = Buffer.from(peer.raw)
          const leaf = new X509Certificate(raw)
          sock.end()
          resolve({ leaf, pem: derToPem(raw) })
        } catch (error) {
          sock.destroy()
          reject(error instanceof Error ? error : new Error('서버 인증서를 읽지 못했습니다.'))
        }
      }
    )
    sock.on('timeout', () => {
      sock.destroy()
      reject(new Error('서버 응답이 없습니다.'))
    })
    sock.on('error', (error) => {
      reject(error instanceof Error ? error : new Error('서버에 연결할 수 없습니다.'))
    })
  })
}

/** Insecure once: peer leaf fingerprint + whether app CA issues it (diagnostics). */
export async function probeAgentTlsPeer(
  origin: string,
  caPem: string | null | undefined
): Promise<{ leafFingerprint256: string; issuedByAppCa: boolean; subject: string }> {
  const { leaf } = await connectPeerLeaf(origin)
  return {
    leafFingerprint256: leaf.fingerprint256,
    issuedByAppCa: Boolean(caPem?.trim() && certIssuedByCa(leaf.toString(), caPem.trim())),
    subject: leaf.subject || ''
  }
}

/**
 * Company networks may present a different leaf than Mac's Local CA signed.
 * Pin that exact peer certificate so agent HTTPS can proceed (fingerprint match).
 */
export async function fetchPeerLeafPemFromOrigin(origin: string): Promise<string> {
  const { pem, leaf } = await connectPeerLeaf(origin)
  if (leaf.ca) {
    // Unusual: peer presented a CA as the leaf — still usable as trust material.
    return pem
  }
  return pem
}

/** System roots + optional app-imported CA (for `ws` / Node TLS). */
export function agentTlsCaList(extraPem: string | null | undefined): string[] {
  const list = [...getCACertificates('default'), ...getCACertificates('system')]
  if (extraPem?.trim()) list.push(extraPem.trim())
  return list
}

function certificatePemFromElectron(data: string): string {
  const trimmed = String(data ?? '').trim()
  if (!trimmed) return ''
  return trimmed.includes('BEGIN CERTIFICATE')
    ? trimmed
    : `-----BEGIN CERTIFICATE-----\n${trimmed}\n-----END CERTIFICATE-----\n`
}

function certIssuedByCa(leafPem: string, caPem: string): boolean {
  try {
    const leaf = new X509Certificate(leafPem)
    const ca = new X509Certificate(caPem)
    return leaf.checkIssued(ca) && leaf.verify(ca.publicKey)
  } catch {
    return false
  }
}

function hostnameAllowedByCert(hostname: string, leafPem: string): boolean {
  try {
    const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
    if (!host) return false
    const leaf = new X509Certificate(leafPem)
    const san = String(leaf.subjectAltName ?? '')
    const parts = san.split(',').map((p) => p.trim().toLowerCase()).filter(Boolean)
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')
    if (isIp) {
      return parts.some((p) => p === `ip address:${host}`)
    }
    return parts.some((p) => {
      if (!p.startsWith('dns:')) return false
      const name = p.slice(4)
      if (name === host) return true
      if (name.startsWith('*.')) {
        const suffix = name.slice(1) // .example.com
        const idx = host.indexOf('.')
        return idx > 0 && host.slice(idx) === suffix
      }
      return false
    })
  } catch {
    return false
  }
}

type ElectronCert = {
  data: string
  issuerCert?: ElectronCert
}

/**
 * True when the presented leaf (or an issuer in the chain) is signed by our
 * imported CA and the hostname/IP matches the leaf SAN.
 */
export function shouldTrustAgentCertificate(
  hostname: string,
  certificate: ElectronCert | null | undefined,
  caPem: string | null | undefined
): boolean {
  if (!caPem?.trim() || !certificate?.data) return false
  const leafPem = certificatePemFromElectron(certificate.data)
  if (!leafPem || !hostnameAllowedByCert(hostname, leafPem)) return false

  let current: ElectronCert | undefined = certificate
  const seen = new Set<string>()
  while (current?.data) {
    const pem = certificatePemFromElectron(current.data)
    if (!pem || seen.has(pem)) break
    seen.add(pem)
    if (certIssuedByCa(pem, caPem) || pem.trim() === caPem.trim()) return true
    // Self-signed leaf that is our CA file itself.
    try {
      const a = new X509Certificate(pem).fingerprint256
      const b = new X509Certificate(caPem).fingerprint256
      if (a === b) return true
    } catch {
      /* continue */
    }
    current = current.issuerCert
  }
  return false
}
