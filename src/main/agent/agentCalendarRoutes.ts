import { basename } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createEmptySnapshot } from '../../shared/calendarDefaults'
import { isImageAttachment } from '../../shared/attachmentKinds'
import type { AppSettings } from '../../shared/ipc'
import type { CalendarEvent, CalendarStoreSnapshot, StoreSettingsPatch } from '../../shared/calendarTypes'
import { AgentConnection, AgentHttpError } from './AgentConnection'

type RouteContext = {
  getAppSettings: () => AppSettings
  getRunAtStartup: () => boolean
  patchRunAtStartup: (enabled: boolean) => void
  pickAttachments: () => Promise<string[]>
  saveDownload: (filename: string, bytes: Buffer) => Promise<string | null>
  changed: () => void
}

type Download = { bytes: Buffer; headers: Headers }
const attachmentLimit = 48 * 1024 * 1024
const enc = (value: unknown): string => encodeURIComponent(String(value ?? ''))
const eventPath = (id: unknown): string => `/api/events/${enc(id)}`
const calendarPath = (id: unknown): string => `/api/calendars/${enc(id)}`
const attachmentPath = (id: unknown, aid?: unknown): string =>
  `${eventPath(id)}/attachments${aid === undefined ? '' : `/${enc(aid)}`}`

function withQuery(
  path: string, input: unknown, keys: readonly string[]
): string {
  const query = new URLSearchParams()
  for (const key of keys) {
    const value = (input as Record<string, unknown> | null)?.[key]
    if (typeof value === 'string' && value) query.set(key, value)
  }
  return query.size ? `${path}?${query}` : path
}

function downloadName(headers: Headers, fallback: string): string {
  const raw = headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  let name = fallback
  if (raw) {
    try { name = decodeURIComponent(raw) } catch { /* use fallback */ }
  }
  return basename(name.replaceAll('\\', '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_') || fallback
}

function attachmentForm(uploads: Array<{ name: string; data: Uint8Array | number[]; mime?: string }>): FormData {
  const form = new FormData()
  let total = 0
  for (const item of uploads) {
    const copy = Uint8Array.from(item.data)
    total += copy.byteLength
    if (total > attachmentLimit) throw new Error('한 번에 첨부할 수 있는 용량을 초과했습니다.')
    form.append('files', new Blob([copy], { type: item.mime || 'application/octet-stream' }), item.name)
  }
  return form
}

export function isAgentRoutedChannel(channel: string): boolean {
  // Shell-local auth helpers — never forward to the Mac server.
  if (
    channel === 'auth:last-login-id' ||
    channel === 'auth:show-default-admin-hint'
  ) {
    return false
  }
  return /^(calendar|attachments|web-server|store-backup|auth):/.test(channel) ||
    ['get-auth', 'login', 'logout'].includes(channel)
}

/** Route calendar data only. Window, panel and WorkerW IPC are never routed to the server. */
export async function callAgentCalendarRoute(
  agent: AgentConnection, context: RouteContext, channel: string, args: unknown[]
): Promise<unknown> {
  const request = agent.request.bind(agent)
  const [a, b] = args
  const scope = agent.signal
  const user = agent.authUser
  const checkSession = (): void => {
    if (scope.aborted || user !== agent.authUser) {
      throw new Error('서버 연결 또는 로그인 상태가 변경되었습니다.')
    }
  }
  const project = (store: CalendarStoreSnapshot): CalendarStoreSnapshot => {
    const local = context.getAppSettings()
    return {
      ...store,
      settings: {
        ...store.settings,
        widget: { ...store.settings.widget, ...local.widget },
        headerOpacity: local.headerOpacity,
        shellOpacity: local.shellOpacity,
        viewOptions: { ...store.settings.viewOptions, runAtStartup: context.getRunAtStartup() }
      }
    }
  }
  const guestSnapshot = (): CalendarStoreSnapshot =>
    project({ ...createEmptySnapshot(), calendars: [], events: [], tags: [] })
  const mutate = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const result = await request(method, path, body)
    context.changed()
    return result
  }
  const eventOrNull = async (id: unknown): Promise<CalendarEvent | null> => {
    if (!user) return null
    try { return await request<CalendarEvent>('GET', eventPath(id)) } catch (error) {
      if (error instanceof AgentHttpError && error.status === 404) return null
      throw error
    }
  }
  const download = async (
    method: string, path: string, filename: string, body?: unknown
  ): Promise<string | null> => {
    const result = await request<Download>(method, path, body, true)
    checkSession()
    return context.saveDownload(downloadName(result.headers, filename), result.bytes)
  }

  switch (channel) {
    case 'get-auth': return user
    case 'auth:show-default-admin-hint': return false
    case 'auth:change-password': return mutate('POST', '/api/auth/password', a)
    case 'login': return agent.login(String(a ?? ''), String(b ?? ''), Boolean(args[2]))
    case 'logout': return agent.logout()
    case 'calendar:get-data-root': return agent.status.origin ?? ''
    case 'calendar:get-store':
      return user ? project(await request<CalendarStoreSnapshot>('GET', '/api/store')) : guestSnapshot()
    case 'calendar:list-events':
      return user ? request('GET', withQuery('/api/events', a, ['from', 'to', 'calendarId'])) : []
    case 'calendar:search-events':
      return user ? request('GET', withQuery('/api/search', a, ['query', 'from', 'to'])) : []
    case 'calendar:get-event': return eventOrNull(a)
    case 'calendar:patch-settings': {
      const { viewOptions, ...patch } = (a ?? {}) as StoreSettingsPatch
      const { runAtStartup, ...remoteView } = viewOptions ?? {}
      const body = { ...patch, ...(Object.keys(remoteView).length ? { viewOptions: remoteView } : {}) }
      const result = Object.keys(body).length
        ? await mutate('PATCH', '/api/settings', body) as CalendarStoreSnapshot
        : await request<CalendarStoreSnapshot>('GET', '/api/store')
      if (typeof runAtStartup === 'boolean' && runAtStartup !== context.getRunAtStartup()) {
        context.patchRunAtStartup(runAtStartup)
      }
      return project(result)
    }
    case 'calendar:add-event': return mutate('POST', '/api/events', a)
    case 'calendar:edit-event': return mutate('PUT', eventPath(a), b ?? {})
    case 'calendar:remove-event': await mutate('DELETE', eventPath(a)); return
    case 'calendar:add-attachments':
    case 'calendar:add-attachment-buffers': {
      if (!user) throw new Error('서버에 로그인해 주세요.')
      const uploads = channel === 'calendar:add-attachments'
        ? await Promise.all((await context.pickAttachments()).map(async (path) => ({
          name: basename(path), data: await readFile(path)
        })))
        : (Array.isArray(b) ? b : [])
      checkSession()
      if (uploads.length) return mutate('POST', attachmentPath(a), attachmentForm(uploads))
      const current = await eventOrNull(a)
      if (!current) throw new Error('일정을 찾을 수 없습니다.')
      return current
    }
    case 'calendar:copy-attachments':
      return mutate('POST', `${attachmentPath(b)}/copy-from`, { sourceEventId: a })
    case 'calendar:remove-attachment': return mutate('DELETE', attachmentPath(a, b))
    case 'calendar:open-attachment':
      await download('GET', `${attachmentPath(a, b)}/file`, 'attachment')
      return
    case 'calendar:read-attachment-image': {
      const event = await eventOrNull(a)
      const attachments = event?.attachments ?? []
      const meta = attachments.find((item) => item.id === b)
      if (!isImageAttachment(meta)) return { ok: false, reason: 'not-image' }
      const result = await request<Download>('GET', `${attachmentPath(a, b)}/file`, undefined, true)
      const mime = result.headers.get('Content-Type')?.split(';')[0]
      if (!mime || !/^image\/(?:png|jpeg|gif|webp|bmp|tiff|avif|x-icon|vnd\.microsoft\.icon)$/i.test(mime)) {
        return { ok: false, reason: 'not-image' }
      }
      return {
        ok: true, mime, name: meta?.name ?? 'image',
        dataUrl: `data:${mime};base64,${result.bytes.toString('base64')}`,
        images: attachments.filter(isImageAttachment).map(({ id, name }) => ({ id, name }))
      }
    }
    case 'calendar:create-calendar': return mutate('POST', '/api/calendars', a)
    case 'calendar:patch-calendar': return mutate('PATCH', calendarPath(a), b ?? {})
    case 'calendar:reorder-calendars':
      return (await mutate('PUT', '/api/calendars/reorder', { orderedIds: a }) as { calendars: unknown }).calendars
    case 'calendar:delete-calendar': await mutate('DELETE', calendarPath(a)); return
    case 'calendar:clear-events': await mutate('DELETE', `${calendarPath(a)}/events`); return
    case 'calendar:import-into-calendar': return mutate('POST', `${calendarPath(a)}/import`, { events: b })
    case 'calendar:set-tags': return mutate('PUT', '/api/tags', a)
    case 'calendar:create-tag': return mutate('POST', '/api/tags', a)
    case 'calendar:patch-tag': return mutate('PATCH', `/api/tags/${enc(a)}`, b)
    case 'calendar:delete-tag': await mutate('DELETE', `/api/tags/${enc(a)}`); return
    case 'calendar:export': {
      const path = await download('POST', '/api/export', 'calendar', a)
      return path ? { ok: true, path } : { ok: false, canceled: true }
    }
    default:
      throw new Error('이 기능은 서버 접속 모드에서 지원하지 않습니다. Mac 서버 앱에서 실행해 주세요.')
  }
}
