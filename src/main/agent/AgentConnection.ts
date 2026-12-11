import WebSocket from 'ws'
import type { AgentStatus, AgentTrustedCaInfo, AuthUser, LoginResult } from '../../shared/ipc'
import { isAgentTrustCa, probeAgentTlsPeer } from './agentTrustedCa'

export type AgentProfile = { origin: string; rememberedToken?: string }
type Dependencies = {
  fetch: typeof globalThis.fetch
  saveProfile: (profile: AgentProfile | null) => void
  protectToken: (token: string) => string | undefined
  unprotectToken: (token: string) => string | undefined
  getTrustedCaPem: () => string | null
  getTrustedCaInfo: () => AgentTrustedCaInfo
  onStoreChanged: () => void
  onAuthChanged: () => void
  onStatusChanged: (status: AgentStatus) => void
}

export class AgentHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

function isTlsTrustError(detail: string): boolean {
  return /CERT|SSL|TLS|UNABLE_TO_VERIFY|SELF[_ ]?SIGNED|AUTHORITY_INVALID|DEPTH_ZERO|ERR_CERT|certificate|UNABLE_TO_GET_ISSUER/i.test(detail)
}

function isTlsNameMismatch(detail: string): boolean {
  return /COMMON_NAME_INVALID|CERT_INVALID_NAME|hostname\/IP does not match|alt.?name|ERR_CERT_COMMON_NAME|ERR_TLS_CERT_ALTNAME/i.test(detail)
}

/** undici wraps TLS failures as `fetch failed` + `error.cause`. */
function errorDetail(error: unknown): string {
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
  return parts.join(' | ')
}

export function formatAgentConnectError(error: unknown): string {
  const detail = errorDetail(error)
  if (isTlsNameMismatch(detail)) {
    return '주소가 서버 인증서에 없습니다. Mac 서버의 LAN IP(예: https://192.168.x.x:3012)로 연결하거나, Mac에서 현재 접속용 IP를 넣은 뒤 인증서를 다시 만드세요. 공인 IP는 보통 인증서에 자동으로 들어가지 않습니다.'
  }
  if (isTlsTrustError(detail)) {
    return 'HTTPS 인증서를 신뢰할 수 없습니다. 설정 → 고급에서 Mac이 내보낸 최신 ca.crt를 「앱에 CA 넣기」로 다시 등록하세요. (인증서를 다시 만든 뒤에는 예전 ca.crt는 통하지 않습니다.) Windows 루트에 넣을 수도 있습니다.'
  }
  if (/abort|timeout|TimeoutError|UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT/i.test(detail)) {
    return '서버 응답이 없습니다. 주소·포트와 Mac 서버 실행, 회사망의 3012 허용 여부를 확인해 주세요.'
  }
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|ECONNRESET/i.test(detail)) {
    return '서버에 연결할 수 없습니다. 주소와 Mac 서버의 실행 상태를 확인해 주세요.'
  }
  console.warn('[agent] connect error', detail)
  return '서버에 연결할 수 없습니다. 주소와 Mac 서버의 실행 상태를 확인해 주세요.'
}

export function normalizeAgentOrigin(input: string): string {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new Error('Chrome에서 사용하는 서버 주소를 https://부터 입력해 주세요.')
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('원격 서버 연결에는 HTTPS 주소가 필요합니다.')
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('서버 주소만 입력해 주세요. 예: https://192.168.0.50:3012')
  }
  return url.origin
}

export class AgentConnection {
  private profile: AgentProfile | null = null
  private token: string | undefined
  private user: AuthUser | null = null
  private connected = false
  private live = false
  private scope = new AbortController()
  private socket: WebSocket | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly io: Dependencies) {}

  get status(): AgentStatus {
    return {
      origin: this.profile?.origin ?? null,
      connected: this.connected,
      live: this.live,
      trustedCa: this.io.getTrustedCaInfo()
    }
  }

  /** After CA import/clear: refresh status and retry TLS with the new trust set. */
  bumpTlsTrust(): void {
    this.closeSocket()
    this.io.onStatusChanged(this.status)
    if (this.profile) this.schedule(0)
  }

  get authUser(): AuthUser | null {
    return this.user
  }

  get signal(): AbortSignal {
    return this.scope.signal
  }

  restore(saved: AgentProfile): void {
    const origin = normalizeAgentOrigin(saved.origin)
    this.activate({ origin, rememberedToken: saved.rememberedToken }, false)
  }

  async test(input: string): Promise<{ origin: string }> {
    const origin = normalizeAgentOrigin(input)
    try {
      const result = await this.requestAt<{ ok: boolean }>(origin, 'GET', '/api/health')
      if (result.ok !== true) throw new Error('Neo Calendar 서버의 응답을 확인하지 못했습니다.')
      return { origin }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/HTTPS 인증서를 신뢰할 수 없습니다/.test(message)) throw error
      const caPem = this.io.getTrustedCaPem()?.trim() || null
      if (!caPem) throw error
      try {
        const peer = await probeAgentTlsPeer(origin, caPem)
        if (!peer.issuedByAppCa) {
          throw new Error(
            `등록된 앱 CA로는 이 서버 인증서를 검증할 수 없습니다. 회사망 SSL 검사이거나 ca.crt가 다를 수 있습니다. 「지금 보이는 서버 인증서 고정」을 누른 뒤 연결 테스트를 다시 하세요. 서버 지문: ${peer.leafFingerprint256}`
          )
        }
        throw new Error(
          `앱 CA는 이 서버 인증서를 발급했지만 HTTPS 검증이 실패했습니다. 방화벽/프록시를 확인하거나 앱을 최신으로 다시 설치해 주세요. 서버 지문: ${peer.leafFingerprint256}`
        )
      } catch (probeError) {
        if (probeError instanceof Error && /서버 지문:/.test(probeError.message)) throw probeError
        throw error
      }
    }
  }

  async switchTo(input: string | null): Promise<void> {
    const next = input === null ? null : await this.test(input)
    if ((next?.origin ?? null) === this.status.origin) return
    this.io.saveProfile(next)
    const previousOrigin = this.status.origin
    const previousToken = this.token
    this.activate(next, Boolean(next))
    if (previousOrigin && previousToken) {
      void this.requestAt(previousOrigin, 'POST', '/api/auth/logout', undefined, previousToken)
        .catch(() => undefined)
    }
  }

  stop(): void {
    this.scope.abort()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.closeSocket()
  }

  private activate(profile: AgentProfile | null, connected: boolean): void {
    this.stop()
    this.scope = new AbortController()
    this.profile = profile
    this.token = profile?.rememberedToken ? this.io.unprotectToken(profile.rememberedToken) : undefined
    this.user = null
    this.connected = connected
    this.live = false
    this.io.onStatusChanged(this.status)
    if (profile) this.schedule(0)
  }

  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer)
    const signal = this.signal
    this.timer = setTimeout(() => {
      this.timer = null
      void this.refreshConnection(signal)
    }, delay)
    this.timer.unref()
  }

  private async refreshConnection(signal: AbortSignal): Promise<void> {
    const origin = this.status.origin
    if (!origin || signal.aborted) return
    try {
      const { ok } = await this.requestAt<{ ok: boolean }>(
        origin, 'GET', '/api/health', undefined, undefined, signal
      )
      if (ok !== true || signal.aborted) throw new Error('연결 실패')
      const reconnected = !this.connected
      this.updateStatus(true, this.live)
      const token = this.token
      if (token) {
        const { user } = await this.requestAt<{ user: AuthUser | null }>(
          origin, 'GET', '/api/auth/session', undefined, token, signal
        )
        if (signal.aborted || token !== this.token) return
        if (!user) await this.expireSession()
        else if (this.user?.loginId !== user.loginId || this.user?.role !== user.role) {
          this.user = user
          this.io.onAuthChanged()
          this.io.onStoreChanged()
        }
      }
      if (!signal.aborted && this.user) {
        this.openSocket(origin)
        if (reconnected || !this.live) this.io.onStoreChanged()
      }
    } catch {
      if (!signal.aborted) this.markDisconnected()
    } finally {
      if (!signal.aborted) this.schedule(this.live ? 60 * 60_000 : 3_000)
    }
  }

  private openSocket(origin: string): void {
    if (this.socket) return
    const endpoint = new URL('/ws', origin)
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
    const caPem = this.io.getTrustedCaPem()?.trim()
    const socket = new WebSocket(endpoint, {
      handshakeTimeout: 5_000,
      maxPayload: 16_384,
      ...(caPem
        ? isAgentTrustCa(caPem)
          ? { ca: [caPem], rejectUnauthorized: true as const }
          : // Leaf pin already enforced on HTTPS; allow WS after a successful HTTP pin.
            { rejectUnauthorized: false as const }
        : {})
    })
    this.socket = socket
    socket.on('error', () => undefined)
    socket.on('open', () => {
      if (this.socket !== socket) return
      this.updateStatus(true, true)
      this.io.onStoreChanged()
    })
    socket.on('message', (data) => {
      if (this.socket !== socket || !this.user) return
      try {
        if ((JSON.parse(data.toString()) as { type?: string }).type === 'store-changed') {
          this.io.onStoreChanged()
        }
      } catch {
        // The socket only carries invalidation notices, never calendar contents.
      }
    })
    socket.on('close', () => {
      if (this.socket !== socket) return
      this.socket = null
      this.updateStatus(this.connected, false)
      this.schedule(0)
    })
  }

  private closeSocket(): void {
    const socket = this.socket
    this.socket = null
    socket?.terminate()
  }

  private updateStatus(connected: boolean, live: boolean): void {
    if (connected === this.connected && live === this.live) return
    this.connected = connected
    this.live = live
    this.io.onStatusChanged(this.status)
  }

  private markDisconnected(): void {
    this.closeSocket()
    this.updateStatus(false, false)
  }

  private async requestAt<T>(
    origin: string,
    method: string,
    path: string,
    body?: unknown,
    token?: string,
    signal?: AbortSignal,
    binary = false
  ): Promise<T> {
    const form = body instanceof FormData
    const headers = new Headers({ Accept: binary ? '*/*' : 'application/json' })
    if (token) headers.set('Authorization', `Bearer ${token}`)
    if (body !== undefined && !form) headers.set('Content-Type', 'application/json')
    const timeout = AbortSignal.timeout(binary || form ? 45_000 : 7_000)
    let response: Response
    try {
      response = await this.io.fetch(new URL(path, origin), {
        method,
        headers,
        body: form ? body : body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      })
    } catch (error) {
      if (signal?.aborted) throw new Error('사용 방식이 변경되어 요청을 중단했습니다.')
      throw new Error(formatAgentConnectError(error))
    }
    if (binary && response.ok) {
      return {
        headers: response.headers,
        bytes: Buffer.from(await response.arrayBuffer())
      } as T
    }
    const data = await response.json().catch(() => null) as { error?: unknown } | null
    if (!response.ok) {
      throw new AgentHttpError(
        response.status, typeof data?.error === 'string' ? data.error : `서버 요청이 실패했습니다 (HTTP ${response.status}).`
      )
    }
    if (!data) throw new Error('서버 응답 형식이 올바르지 않습니다.')
    return data as T
  }

  async request<T>(method: string, path: string, body?: unknown, binary = false): Promise<T> {
    const origin = this.status.origin
    const signal = this.signal
    const token = this.token
    if (!origin || !token || !this.user) throw new Error('서버에 로그인해 주세요.')
    try {
      const result = await this.requestAt<T>(origin, method, path, body, token, signal, binary)
      if (signal.aborted || token !== this.token) {
        throw new Error('서버 연결 또는 로그인 상태가 변경되었습니다.')
      }
      this.updateStatus(true, this.live)
      return result
    } catch (error) {
      if (!signal.aborted && token === this.token) {
        if (error instanceof AgentHttpError) {
          if (error.status === 401) await this.expireSession()
        } else {
          this.markDisconnected()
          this.schedule(0)
        }
      }
      throw error
    }
  }

  async login(loginId: string, password: string, remember: boolean): Promise<LoginResult> {
    const profile = this.profile
    if (!profile) return { ok: false, error: '서버 주소를 먼저 등록해 주세요.' }
    const signal = this.signal
    try {
      const result = await this.requestAt<LoginResult & { token?: string }>(
        profile.origin, 'POST', '/api/auth/login', { loginId, password, remember }, undefined, signal
      )
      if (signal.aborted || this.profile !== profile) {
        return { ok: false, error: '서버 연결이 변경되었습니다.' }
      }
      if (!result.ok || !result.token) {
        return { ok: false, error: result.ok ? '서버에서 로그인 토큰을 받지 못했습니다.' : result.error }
      }
      const next = {
        origin: profile.origin,
        rememberedToken: remember ? this.io.protectToken(result.token) : undefined
      }
      this.io.saveProfile(next)
      if (signal.aborted) return { ok: false, error: '서버 연결이 변경되었습니다.' }
      this.profile = next
      this.token = result.token
      this.user = result.user
      this.updateStatus(true, this.live)
      this.io.onAuthChanged()
      this.io.onStoreChanged()
      this.openSocket(profile.origin)
      return { ok: true, user: result.user }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : '서버 로그인에 실패했습니다.' }
    }
  }

  async logout(): Promise<void> {
    const origin = this.status.origin
    const token = this.token
    const signal = this.signal
    await this.expireSession()
    if (origin && token) {
      await this.requestAt(origin, 'POST', '/api/auth/logout', undefined, token, signal)
        .catch(() => undefined)
    }
  }

  private async expireSession(): Promise<void> {
    const origin = this.status.origin
    this.token = undefined
    this.user = null
    this.closeSocket()
    this.updateStatus(this.connected, false)
    this.io.onAuthChanged()
    this.io.onStoreChanged()
    if (origin && this.profile?.rememberedToken) {
      this.profile = { origin }
      this.io.saveProfile(this.profile)
    }
  }
}
