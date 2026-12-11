import { Agent, fetch as undiciFetch } from 'undici'
import type { Session } from 'electron'

type FetchFn = typeof globalThis.fetch

/**
 * Agent HTTP: with an app-imported CA use Node/undici (custom trust).
 * Without it, use Chromium session.fetch so OS roots / proxies still apply.
 *
 * Note: `net.fetch(url, { session })` does not honor the session; use `ses.fetch`.
 * When a CA is registered, trust *only* that PEM — mixing OS roots is unnecessary
 * for Neo's private CA and can fail on locked-down company PCs.
 */
export function createAgentFetch(options: {
  getSession: () => Session
  getTrustedCaPem: () => string | null
}): FetchFn {
  let cachedKey: string | null = null
  let cachedAgent: Agent | null = null

  const dispatcherFor = (caPem: string): Agent => {
    if (cachedKey === caPem && cachedAgent) return cachedAgent
    cachedAgent?.close().catch(() => undefined)
    cachedKey = caPem
    cachedAgent = new Agent({
      connect: {
        ca: [caPem],
        rejectUnauthorized: true
      }
    })
    return cachedAgent
  }

  return async (input, init) => {
    const caPem = options.getTrustedCaPem()?.trim() || null
    const url = input instanceof URL ? input.href : typeof input === 'string' ? input : String(input)
    if (caPem) {
      // undici's fetch matches the Fetch API used by AgentConnection (FormData, AbortSignal).
      return undiciFetch(url, {
        ...(init as object),
        dispatcher: dispatcherFor(caPem)
      }) as unknown as Response
    }
    return options.getSession().fetch(url, init as RequestInit)
  }
}
