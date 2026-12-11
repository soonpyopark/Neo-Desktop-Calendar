import type { IncomingMessage } from 'node:http'
import type { AuthService } from '../auth'
import type { CalendarStore } from '../calendarStore/CalendarStore'
import type { MembersStore } from '../calendarStore/membersStore'
import type { EventAttachmentService } from '../calendarStore/eventAttachments'
import type { AuthUser } from '../../shared/ipc'
import type {
  CalendarEvent,
  CalendarRecord,
  EventInput,
  MemberSaveInput,
  StoreSettingsPatch,
  SyncHolidaysInput,
  TagRecord
} from '../../shared/calendarTypes'
import { HOLIDAYS_KR_CALENDAR_ID } from '../../shared/calendarDefaults'
import { sortCalendarsByOrder } from '../../shared/calendarOrder.js'
import {
  can,
  isSuperAdminUser,
  stripMemberAdminSettingsPatch,
  type AppCapability
} from '../../shared/members'
import { stripBrowserShellSettingsPatch } from '../../shared/viewOptionsBySurface'
import { syncKoreanHolidays } from '../calendarStore/holidaySync'
import { resolveAdminCredentials } from '../dotEnv'
import {
  clearLoginAudit,
  deleteLoginAudit,
  listLoginAudit
} from '../calendarStore/loginAuditService'
import { getStoreBackupStatus } from '../storeBackupService'

export type ApiRouterDeps = {
  auth: AuthService
  calendarStore: CalendarStore
  membersStore: MembersStore
  attachments: EventAttachmentService
  getSyncInfo: () => Record<string, unknown>
  onStoreMutated: () => void
  /** PEM for the local HTTPS CA (public cert only). */
  getCaCertificatePem?: () => string | null
}

export type ApiResult = {
  status: number
  body: unknown
}

function jsonError(status: number, message: string): ApiResult {
  return { status, body: { ok: false, error: message } }
}

function requireUser(
  auth: AuthService,
  token: string | null
): ApiResult | { user: AuthUser } {
  const user = auth.getBrowserUser(token)
  if (!user) return jsonError(401, '로그인이 필요합니다.')
  return { user }
}

function requireCap(
  user: AuthUser,
  capability: AppCapability
): ApiResult | null {
  if (!can(user, capability)) return jsonError(403, '권한이 없습니다.')
  return null
}

function loginKey(loginId: string | undefined): string {
  return String(loginId ?? '').trim().toLowerCase()
}

/**
 * MDC-style /api router over CalendarStore (desktop-only routes rejected).
 */
export async function handleApiRequest(
  deps: ApiRouterDeps,
  method: string,
  path: string,
  body: unknown,
  token: string | null,
  req: IncomingMessage
): Promise<ApiResult> {
  const { auth, calendarStore, membersStore, getSyncInfo, onStoreMutated } =
    deps
  const m = method.toUpperCase()
  const p = path.split('?')[0]

  if (p === '/api/health' && m === 'GET') {
    return { status: 200, body: { ok: true } }
  }

  // Public CA (certificate only — never the private key) for agent “서버에서 CA 가져오기”.
  if (p === '/api/tls/ca' && m === 'GET') {
    const caPem = deps.getCaCertificatePem?.()
    if (!caPem?.trim()) {
      return { status: 404, body: { ok: false, error: 'CA 인증서가 없습니다.' } }
    }
    return { status: 200, body: { ok: true, caPem } }
  }

  if (p === '/api/sync-info' && m === 'GET') {
    return { status: 200, body: getSyncInfo() }
  }

  if (p === '/api/auth/session' && m === 'GET') {
    const user = auth.getBrowserUser(token)
    return { status: 200, body: { user } }
  }

  if (p === '/api/auth/default-admin-hint' && m === 'GET') {
    return {
      status: 200,
      body: { show: membersStore.isDefaultAdminPasswordActive() }
    }
  }

  if (p === '/api/auth/login' && m === 'POST') {
    const payload = (body ?? {}) as { loginId?: string; password?: string; remember?: boolean }
    const proxied = Boolean(req.headers['x-forwarded-for'] || req.headers['x-real-ip'])
    const result = auth.loginBrowser(
      String(payload.loginId ?? ''),
      String(payload.password ?? ''),
      Boolean(payload.remember),
      {
        clientIp: req.socket.remoteAddress ?? '',
        proxied
      }
    )
    if (!result.ok) return { status: 401, body: result }
    onStoreMutated()
    return { status: 200, body: result }
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    auth.logoutBrowser(token)
    return { status: 200, body: { ok: true } }
  }

  if (p === '/api/auth/password' && m === 'POST') {
    const gatePw = requireUser(auth, token)
    if ('status' in gatePw) return gatePw
    const payload = (body ?? {}) as { currentPassword?: string; nextPassword?: string }
    const result = membersStore.changeOwnPassword(
      gatePw.user.loginId,
      String(payload.currentPassword ?? ''),
      String(payload.nextPassword ?? '')
    )
    if (!result.ok) return jsonError(400, result.error)
    return { status: 200, body: { ok: true } }
  }

  // —— Authenticated routes ——
  const gate = requireUser(auth, token)
  if ('status' in gate) return gate
  const user = gate.user
  const loginId = user.loginId
  const asSuperAdmin = isSuperAdminUser(user)
  const memberKey = loginKey(loginId)
  const snapshot = () => calendarStore.getSnapshotForLogin(loginId, 'browser', asSuperAdmin)
  const memberOwnsCalendar = (calendar: CalendarRecord): boolean =>
    loginKey(calendar.ownerLoginId) === memberKey
  // Match the read projection: an ownerless legacy event inherits its calendar's owner.
  const memberOwnsEventInOwnCalendar = (event: CalendarEvent): boolean => {
    const owner = loginKey(event.ownerLoginId)
    return !owner || owner === memberKey
  }
  const calendarNotFound = () => jsonError(404, '캘린더를 찾을 수 없습니다.')
  const eventNotFound = () => jsonError(404, '일정을 찾을 수 없습니다.')
  const forbidden = () => jsonError(403, '권한이 없습니다.')
  const findCalendar = (id: string) => calendarStore.peekSnapshot().calendars.find((c) => c.id === id)
  const checkCalendarWrite = (id: string): ApiResult | null => {
    const calendar = findCalendar(id)
    if (!calendar) return calendarNotFound()
    if (asSuperAdmin) return null
    if (id === HOLIDAYS_KR_CALENDAR_ID) return forbidden()
    return memberOwnsCalendar(calendar) ? null : calendarNotFound()
  }

  if (p === '/api/store' && m === 'GET') {
    return { status: 200, body: calendarStore.snapshotMetaForLogin(loginId, 'browser', asSuperAdmin) }
  }

  if (p === '/api/events' && m === 'GET') {
    const url = new URL(req.url ?? '/api/events', 'http://127.0.0.1')
    const events = calendarStore.listEventsForLogin(
      loginId,
      {
        from: url.searchParams.get('from') || undefined,
        to: url.searchParams.get('to') || undefined,
        calendarId: url.searchParams.get('calendarId') || undefined
      },
      'browser',
      asSuperAdmin
    )
    return { status: 200, body: events }
  }

  if (p === '/api/search' && m === 'GET') {
    const url = new URL(req.url ?? '/api/search', 'http://127.0.0.1')
    const results = calendarStore.searchEventsForLogin(
      loginId,
      {
        query: url.searchParams.get('query') ?? '',
        from: url.searchParams.get('from') || undefined,
        to: url.searchParams.get('to') || undefined
      },
      'browser',
      asSuperAdmin
    )
    return { status: 200, body: results }
  }

  if (p === '/api/attachments/usage' && m === 'GET') {
    const denied = requireCap(user, 'backupStore')
    if (denied) return denied
    return { status: 200, body: deps.attachments.getUsage() }
  }

  if (p === '/api/attachments/purge-orphans' && m === 'POST') {
    const denied = requireCap(user, 'backupStore')
    if (denied) return denied
    return { status: 200, body: deps.attachments.purgeOrphans() }
  }

  if (p === '/api/settings' && m === 'PATCH') {
    let patch = stripBrowserShellSettingsPatch((body ?? {}) as StoreSettingsPatch)
    if (!asSuperAdmin) {
      patch = stripMemberAdminSettingsPatch(patch as Record<string, unknown>) as typeof patch
      // Members write their own preferences, never another login's preference maps.
      delete patch.hiddenCalendarIdsByLoginId
      delete patch.dayColorsByLoginId
      delete patch.dayHighlightsByLoginId
      delete patch.holidaysKr
    }
    // dayColors are stored per login (dayColorsByLoginId), matching Electron IPC.
    // Presentation prefs go to viewOptionsBySurface.browser — not native.
    calendarStore.patchStoreSettings(patch, loginId, 'browser')
    onStoreMutated()
    return { status: 200, body: snapshot() }
  }

  if (p === '/api/store/import' && m === 'POST') {
    const denied = requireCap(user, 'importExportStore')
    if (denied) return denied
    calendarStore.importStore(body, loginId)
    onStoreMutated()
    return { status: 200, body: snapshot() }
  }

  if (p === '/api/events' && m === 'POST') {
    const input = (body ?? {}) as EventInput
    if (typeof input.calendarId !== 'string') return jsonError(400, '캘린더 ID가 필요합니다.')
    const denied = checkCalendarWrite(input.calendarId)
    if (denied) return denied
    const created = calendarStore.addEvent({
      ...input,
      createdBy: loginId,
      ownerLoginId: asSuperAdmin ? input.ownerLoginId ?? loginId : loginId
    })
    onStoreMutated()
    return { status: 200, body: created }
  }

  const eventMatch = p.match(/^\/api\/events\/([^/]+)$/)
  if (eventMatch) {
    const id = decodeURIComponent(eventMatch[1])
    if (m === 'GET') {
      const found = calendarStore.findEventForLogin(loginId, id, 'browser', asSuperAdmin)
      if (!found) return eventNotFound()
      return { status: 200, body: found }
    }
    if (m === 'PUT' || m === 'PATCH' || m === 'DELETE') {
      const event = calendarStore.peekSnapshot().events.find((item) => item.id === id)
      if (!event) {
        return m === 'DELETE' && asSuperAdmin ? { status: 200, body: { ok: true } } : eventNotFound()
      }
      if (!asSuperAdmin) {
        const denied = checkCalendarWrite(event.calendarId)
        if (denied) return denied.status === 403 ? denied : eventNotFound()
        if (!memberOwnsEventInOwnCalendar(event)) return eventNotFound()
      }
      if (m === 'DELETE') {
        calendarStore.removeEvent(id)
        deps.attachments.deleteAllForEvent(id)
        onStoreMutated()
        return { status: 200, body: { ok: true } }
      }

      const patch = { ...((body ?? {}) as Partial<CalendarEvent>) }
      if (!asSuperAdmin) {
        delete patch.ownerLoginId
        delete patch.createdBy
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'calendarId')) {
        if (typeof patch.calendarId !== 'string') return jsonError(400, '캘린더 ID가 올바르지 않습니다.')
        const denied = checkCalendarWrite(patch.calendarId)
        if (denied) return denied
      }
      const updated = calendarStore.editEvent(id, patch)
      onStoreMutated()
      return { status: 200, body: updated }
    }
  }

  if (p === '/api/calendars' && m === 'POST') {
    const input = (body ?? {}) as Partial<CalendarRecord>
    const name = typeof input.name === 'string' ? input.name : ''
    const color = typeof input.color === 'string' ? input.color : '#64748b'
    const created = calendarStore.createCalendar({
      // Calendar IDs are also disk keys. Members must never choose the key to write.
      ...(asSuperAdmin ? input : { description: input.description, sortOrder: input.sortOrder }),
      name,
      color,
      ownerLoginId: (asSuperAdmin && input.ownerLoginId) || loginId,
      ownerName: (asSuperAdmin && input.ownerName) || loginId
    })
    const adminId = resolveAdminCredentials().id
    calendarStore.hideNewMemberCalendarForAdmin(created, adminId)
    onStoreMutated()
    const projected = snapshot().calendars.find((c) => c.id === created.id)
    return { status: 200, body: projected ?? created }
  }

  // Must be before /api/calendars/:id — otherwise "reorder" is treated as an id.
  if (p === '/api/calendars/reorder' && m === 'PUT') {
    const payload = (body ?? {}) as { orderedIds?: unknown }
    const orderedIds = Array.isArray(payload.orderedIds)
      ? [...new Set(payload.orderedIds.map((id) => String(id ?? '').trim()).filter(Boolean))]
      : []
    if (orderedIds.length === 0) return jsonError(400, 'orderedIds가 필요합니다.')
    if (asSuperAdmin) {
      const calendars = calendarStore.reorderCalendars(orderedIds)
      onStoreMutated()
      return { status: 200, body: { ok: true, calendars } }
    }

    for (const id of orderedIds) {
      const denied = checkCalendarWrite(id)
      if (denied) return denied
    }
    // The store's global reorder can renumber other calendars. Only reorder the
    // member's calendars, keeping unselected ones in their existing member slots.
    const ownCalendars = sortCalendarsByOrder(
      calendarStore.peekSnapshot().calendars.filter(
        (calendar) => calendar.id !== HOLIDAYS_KR_CALENDAR_ID && memberOwnsCalendar(calendar)
      )
    )
    const requestedOrder = new Map(orderedIds.map((id, index) => [id, index]))
    const existingOrders = ownCalendars.map((calendar) => calendar.sortOrder)
    const canKeepGlobalSlots = existingOrders.every(
      (order, index) =>
        typeof order === 'number' &&
        Number.isFinite(order) &&
        (index === 0 || order > (existingOrders[index - 1] as number))
    )
    const slotOrders = canKeepGlobalSlots
      ? (existingOrders as number[])
      : ownCalendars.map((_calendar, index) => index)
    const selectedSlots = ownCalendars.flatMap((calendar, index) =>
      requestedOrder.has(calendar.id) ? [slotOrders[index]] : []
    )
    for (const [index, calendar] of ownCalendars.entries()) {
      const requestedIndex = requestedOrder.get(calendar.id)
      const sortOrder =
        requestedIndex === undefined ? slotOrders[index] : selectedSlots[requestedIndex]
      if (calendar.sortOrder !== sortOrder) calendarStore.patchCalendar(calendar.id, { sortOrder })
    }
    onStoreMutated()
    return { status: 200, body: { ok: true, calendars: snapshot().calendars } }
  }

  const calMatch = p.match(/^\/api\/calendars\/([^/]+)(?:\/(events|import))?$/)
  if (calMatch) {
    const id = decodeURIComponent(calMatch[1])
    const sub = calMatch[2]
    if (!sub && (m === 'PATCH' || m === 'PUT')) {
      const current = findCalendar(id)
      if (!current) return calendarNotFound()
      const patch = { ...((body ?? {}) as Partial<CalendarRecord>) }
      const hasVisibility = Object.prototype.hasOwnProperty.call(patch, 'visible')
      const hidden = patch.visible === false
      delete patch.visible
      if (!asSuperAdmin) {
        if (id === HOLIDAYS_KR_CALENDAR_ID) {
          // The holidays eye toggle changes only the caller's preference, not the calendar.
          if (!hasVisibility || Object.keys(patch).length > 0) return forbidden()
        } else if (!memberOwnsCalendar(current)) {
          return calendarNotFound()
        }
        delete patch.ownerLoginId
        delete patch.ownerName
        delete patch.owner
        delete patch.dataKey
      }
      const updated = Object.keys(patch).length > 0 ? calendarStore.patchCalendar(id, patch) : current
      if (hasVisibility) calendarStore.setCalendarHiddenForLogin(loginId, id, hidden)
      onStoreMutated()
      const projected = snapshot().calendars.find((c) => c.id === id)
      return { status: 200, body: projected ?? updated }
    }
    if ((!sub || sub === 'events') && m === 'DELETE') {
      const denied = checkCalendarWrite(id)
      if (denied) {
        return !sub && asSuperAdmin && denied.status === 404
          ? { status: 200, body: { ok: true } }
          : denied
      }
      if (
        !asSuperAdmin &&
        calendarStore.peekSnapshot().events.some(
          (event) => event.calendarId === id && !memberOwnsEventInOwnCalendar(event)
        )
      ) return forbidden()
      if (sub) calendarStore.clearCalendarEvents(id)
      else calendarStore.deleteCalendar(id)
      onStoreMutated()
      return { status: 200, body: { ok: true } }
    }
    if (sub === 'import' && m === 'POST') {
      const denied = checkCalendarWrite(id)
      if (denied) return denied
      const events = Array.isArray(body)
        ? body
        : Array.isArray((body as { events?: unknown[] })?.events)
          ? (body as { events: unknown[] }).events
          : []
      const result = calendarStore.importEventsIntoCalendar(id, events, loginId)
      onStoreMutated()
      return { status: 200, body: result }
    }
  }

  if (p === '/api/tags' && m === 'POST') {
    const input = body as { name: string; color: string; sortOrder?: number }
    const created = calendarStore.createTag(input)
    onStoreMutated()
    return { status: 200, body: created }
  }

  if (p === '/api/tags' && (m === 'PUT' || m === 'PATCH')) {
    // Bulk replace if array
    if (Array.isArray(body)) {
      const next = calendarStore.setTags(body as TagRecord[])
      onStoreMutated()
      return { status: 200, body: next }
    }
  }

  const tagMatch = p.match(/^\/api\/tags\/([^/]+)$/)
  if (tagMatch) {
    const id = decodeURIComponent(tagMatch[1])
    if (m === 'PATCH' || m === 'PUT') {
      const updated = calendarStore.patchTag(id, (body ?? {}) as never)
      onStoreMutated()
      return { status: 200, body: updated }
    }
    if (m === 'DELETE') {
      calendarStore.deleteTag(id)
      onStoreMutated()
      return { status: 200, body: { ok: true } }
    }
  }

  if (p === '/api/members' && m === 'GET') {
    const denied = requireCap(user, 'manageMembers')
    if (denied) return denied
    return { status: 200, body: membersStore.listPublic() }
  }

  if (p === '/api/members' && m === 'PUT') {
    const denied = requireCap(user, 'manageMembers')
    if (denied) return denied
    const members = Array.isArray(body)
      ? (body as MemberSaveInput[])
      : Array.isArray((body as { members?: MemberSaveInput[] })?.members)
        ? (body as { members: MemberSaveInput[] }).members
        : []
    const result = membersStore.saveMembers(members)
    for (const deleted of result.deletedLoginIds) {
      try {
        calendarStore.purgeMemberOwnedData(deleted)
        auth.revokeSessionsForLoginId(deleted)
      } catch {
        /* ignore */
      }
    }
    const adminId = user.loginId || resolveAdminCredentials().id
    for (const member of result.members) {
      if (member.active === false) continue
      const mid = String(member.loginId ?? '').trim()
      if (!mid) continue
      try {
        calendarStore.ensurePersonalCalendar(mid, member.displayName, adminId)
      } catch {
        /* ignore */
      }
    }
    onStoreMutated()
    return { status: 200, body: result.members }
  }

  if (p === '/api/members/login-audit' && m === 'GET') {
    const denied = requireCap(user, 'manageMembers')
    if (denied) return denied
    const query = new URL(req.url ?? p, 'http://localhost').searchParams
    const audit = await listLoginAudit(
      {
        loginId: query.get('loginId') ?? '',
        result: query.get('result') ?? ''
      },
      calendarStore.dataRoot
    )
    return { status: 200, body: audit }
  }

  if (p === '/api/members/login-audit' && m === 'DELETE') {
    const denied = requireCap(user, 'manageMembers')
    if (denied) return denied
    return { status: 200, body: await clearLoginAudit(calendarStore.dataRoot) }
  }

  const auditDeleteMatch = p.match(/^\/api\/members\/login-audit\/([^/]+)$/)
  if (auditDeleteMatch && m === 'DELETE') {
    const denied = requireCap(user, 'manageMembers')
    if (denied) return denied
    return {
      status: 200,
      body: await deleteLoginAudit(decodeURIComponent(auditDeleteMatch[1]), calendarStore.dataRoot)
    }
  }

  if (p === '/api/store-backup' && m === 'GET') {
    const denied = requireCap(user, 'backupStore')
    if (denied) return denied
    try {
      return { status: 200, body: await getStoreBackupStatus() }
    } catch (err) {
      const message = err instanceof Error ? err.message : '백업 상태를 불러오지 못했습니다.'
      return jsonError(400, message)
    }
  }

  if (p === '/api/holidays/sync' && m === 'POST') {
    const denied = requireCap(user, 'syncHolidays')
    if (denied) return denied
    try {
      const result = await syncKoreanHolidays(
        calendarStore,
        (body ?? {}) as SyncHolidaysInput
      )
      onStoreMutated()
      return { status: 200, body: result }
    } catch (err) {
      const message = err instanceof Error ? err.message : '휴일 동기화에 실패했습니다.'
      return jsonError(400, message)
    }
  }

  if (p.startsWith('/api/desktop') || p.startsWith('/api/window') || p.startsWith('/api/widget')) {
    return jsonError(401, '데스크톱 전용 API입니다.')
  }

  return jsonError(404, `Unknown API: ${m} ${p}`)
}
