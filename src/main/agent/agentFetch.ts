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

/**
 * Agent HTTP: with an app-imported CA use Node/undici (custom trust).
 * Without it, use Chromium session.fetch so OS roots / proxies still apply.
 *
 * If the stored PEM is an end-entity leaf (mistaken import), pin that exact
 * certificate fingerprint until the user re-imports the real CA.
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

    if (isAgentTrustCa(pem)) {
      cachedAgent = new Agent({
        connect: {
          ca: [pem],
          rejectUnauthorized: true
        }
      })
      return cachedAgent
    }

    cachedAgent = createLeafPinAgent(pem)
    return cachedAgent
  }

  return async (input, init) => {
    const caPem = options.getTrustedCaPem()?.trim() || null
    const url = input instanceof URL ? input.href : typeof input === 'string' ? input : String(input)
    if (caPem) {
      return undiciFetch(url, {
        ...(init as object),
        dispatcher: dispatcherFor(caPem)
      }) as unknown as Response
    }
    return options.getSession().fetch(url, init as RequestInit)
  }
}
