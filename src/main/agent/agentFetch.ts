import { Agent, fetch as undiciFetch } from 'undici'
import tls from 'node:tls'
import { X509Certificate } from 'node:crypto'
import type { Session } from 'electron'
import { isAgentTrustCa } from './agentTrustedCa'

type FetchFn = typeof globalThis.fetch

function normalizeFp(value: string): string {
  return value.replace(/:/g, '').toLowerCase()
}

function createLeafPinAgent(pem: string): Agent {
  const pinned = normalizeFp(new X509Certificate(pem).fingerprint256)
  return new Agent({
    connect(opts, callback) {
      const socket = tls.connect(
        {
          host: opts.hostname ?? opts.host,
          port: Number(opts.port ?? 443),
          servername: opts.servername,
          rejectUnauthorized: false
        },
        () => {
          try {
            const peer = socket.getPeerCertificate()
            if (!peer?.raw) {
              socket.destroy()
              callback(new Error('ERR_CERT_PIN_MISMATCH'), null)
              return
            }
            const fp = peer.fingerprint256 || new X509Certificate(Buffer.from(peer.raw)).fingerprint256
            if (normalizeFp(fp) !== pinned) {
              socket.destroy()
              callback(new Error('ERR_CERT_PIN_MISMATCH'), null)
              return
            }
            callback(null, socket)
          } catch (error) {
            socket.destroy()
            callback(error instanceof Error ? error : new Error('ERR_CERT_PIN_MISMATCH'), null)
          }
        }
      )
      socket.once('error', (error) => {
        callback(error, null)
      })
    }
  })
}

function createCaTrustAgent(pem: string): Agent {
  return new Agent({
    connect: {
      ca: [pem],
      rejectUnauthorized: true
    }
  })
}

function isLikelyTlsFailure(error: unknown): boolean {
  const parts: string[] = []
  let current: unknown = error
  for (let i = 0; i < 5 && current; i += 1) {
    if (current instanceof Error) {
      if (current.message) parts.push(current.message)
      const code = (current as Error & { code?: string }).code
      if (code) parts.push(code)
      current = (current as Error & { cause?: unknown }).cause
      continue
    }
    parts.push(String(current))
    break
  }
  return /CERT|SSL|TLS|UNABLE_TO_VERIFY|SELF[_ ]?SIGNED|AUTHORITY_INVALID|DEPTH_ZERO|ERR_CERT|certificate|UNABLE_TO_GET_ISSUER|ERR_CERT_PIN/i.test(
    parts.join(' | ')
  )
}

/**
 * Agent HTTP with an app-imported CA/leaf:
 * 1) Electron session.fetch — uses setCertificateVerifyProc and the OS network stack
 *    (proxies / company PCs often behave better than raw Node sockets).
 * 2) undici fallback — custom CA list or leaf fingerprint pin.
 *
 * Without an app CA, session.fetch alone (OS roots / proxies).
 */
export function createAgentFetch(options: {
  getSession: () => Session
  getTrustedCaPem: () => string | null
}): FetchFn {
  let cachedKey: string | null = null
  let cachedAgent: Agent | null = null

  const dispatcherFor = (pem: string): Agent => {
    if (cachedKey === pem && cachedAgent) return cachedAgent
    cachedAgent?.close().catch(() => undefined)
    cachedKey = pem
    cachedAgent = isAgentTrustCa(pem) ? createCaTrustAgent(pem) : createLeafPinAgent(pem)
    return cachedAgent
  }

  return async (input, init) => {
    const caPem = options.getTrustedCaPem()?.trim() || null
    const url = input instanceof URL ? input.href : typeof input === 'string' ? input : String(input)
    const ses = options.getSession()

    if (!caPem) {
      return ses.fetch(url, init as RequestInit)
    }

    // Prefer Chromium networking + setCertificateVerifyProc (see main.ts).
    try {
      return await ses.fetch(url, init as RequestInit)
    } catch (sessionError) {
      try {
        return (await undiciFetch(url, {
          ...(init as object),
          dispatcher: dispatcherFor(caPem)
        })) as unknown as Response
      } catch (undiciError) {
        // Prefer the undici error when both fail — it usually carries OpenSSL codes.
        if (isLikelyTlsFailure(undiciError) || !isLikelyTlsFailure(sessionError)) {
          throw undiciError
        }
        throw sessionError
      }
    }
  }
}
