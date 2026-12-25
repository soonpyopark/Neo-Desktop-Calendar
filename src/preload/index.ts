import { contextBridge, ipcRenderer } from 'electron'
import type {
  AgentStatus,
  AgentTrustedCaInfo,
  AppSettings,
  ClickForwardHitZone,
  ClientHitRect,
  DayCellHitZone,
  DesktopQuickEditContext,
  EmbeddedDayQuickEditCheck,
  LoginResult,
  ModeStatus,
  NeoCalendarApi,
  OpacityPreviewPatch,
  OpenDayQuickEditPayload,
  FocusDayCellPayload,
  DayDblClickLogPayload,
  QuickEditDeferToMainPayload,
  ToolbarClickPayload,
  SetIgnoreMouseOptions,
  OpenPanelWindowRequest,
  PanelWindowInit
} from '../shared/ipc'
import type {
  CalendarEvent,
  CalendarRecord,
  CalendarStoreSnapshot,
  EventInput,
  MemberRecord,
  MemberSaveInput,
  TagRecord,
  AttachmentUsage,
  AttachmentPurgeResult
} from '../shared/calendarTypes'

const api: NeoCalendarApi = {
  getAgentStatus: () => ipcRenderer.invoke('agent:status') as Promise<AgentStatus>,
  testAgentConnection: (url) => ipcRenderer.invoke('agent:test', url),
  setAgentOrigin: (url) => ipcRenderer.invoke('agent:set-origin', url),
  importAgentTrustedCa: () =>
    ipcRenderer.invoke('agent:import-ca') as Promise<AgentTrustedCaInfo>,
  importAgentTrustedCaFromOrigin: (url) =>
    ipcRenderer.invoke('agent:import-ca-from-origin', url) as Promise<AgentTrustedCaInfo>,
  pinAgentPeerCertificate: (url) =>
    ipcRenderer.invoke('agent:pin-peer-cert', url) as Promise<AgentTrustedCaInfo>,
  clearAgentTrustedCa: () =>
    ipcRenderer.invoke('agent:clear-ca') as Promise<AgentTrustedCaInfo>,
  onAgentStatusChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, status: AgentStatus): void => listener(status)
    ipcRenderer.on('agent:status-changed', handler)
    return () => ipcRenderer.removeListener('agent:status-changed', handler)
  },
  setIgnoreMouse: (ignore: boolean, options: SetIgnoreMouseOptions = { forwardToOverlay: true }) => {
    ipcRenderer.send('set-ignore-mouse', ignore, options)
  },
  setAppDialogOpen: (open: boolean) => {
    ipcRenderer.send('set-app-dialog-open', Boolean(open))
  },
  supportsDesktopEmbed: process.platform === 'win32',
  getModeStatus: () => ipcRenderer.invoke('get-mode-status') as Promise<ModeStatus>,
  enterDesktop: () => ipcRenderer.invoke('enter-desktop') as Promise<ModeStatus>,
  enterWindow: () => ipcRenderer.invoke('enter-window') as Promise<ModeStatus>,
  resetWindowSize: () => ipcRenderer.invoke('reset-window-size'),
  getWindowBounds: () => ipcRenderer.invoke('get-window-bounds'),
  setWindowBounds: (bounds) => ipcRenderer.invoke('set-window-bounds', bounds),
  setWindowModeHitZone: (rect: ClientHitRect | null) => {
    ipcRenderer.send('set-window-mode-hit-zone', rect)
  },
  setHeaderHitZone: (rect: ClientHitRect | null) => {
    ipcRenderer.send('set-header-hit-zone', rect)
  },
  setWakeHitZones: (zones: ClientHitRect[]) => {
    ipcRenderer.send('set-wake-hit-zones', zones)
  },
  setClickForwardHitZones: (zones: ClickForwardHitZone[]) => {
    ipcRenderer.send('set-click-forward-hit-zones', zones)
  },
  setDayCellHitZones: (zones: DayCellHitZone[], revision: number) => {
    ipcRenderer.send('set-day-cell-hit-zones', zones, revision)
  },
  setDayDblClickExcludeZones: (zones: ClientHitRect[]) => {
    ipcRenderer.send('set-day-dblclick-exclude-zones', zones)
  },
  setInteractionBusy: (busy: boolean) => {
    ipcRenderer.send('set-interaction-busy', Boolean(busy))
  },
  focusForTextInput: (options) => {
    ipcRenderer.send('focus-for-text-input', options ?? {})
  },
  onModeChanged: (listener: (status: ModeStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: ModeStatus): void => {
      listener(status)
    }
    ipcRenderer.on('mode-changed', handler)
    return () => {
      ipcRenderer.removeListener('mode-changed', handler)
    }
  },
  onOpenDayQuickEdit: (listener: (payload: OpenDayQuickEditPayload) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: OpenDayQuickEditPayload
    ): void => {
      listener(payload)
    }
    ipcRenderer.on('open-day-quick-edit', handler)
    return () => {
      ipcRenderer.removeListener('open-day-quick-edit', handler)
    }
  },
  onCheckEmbeddedDayQuickEdit: (listener: (payload: EmbeddedDayQuickEditCheck) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: EmbeddedDayQuickEditCheck): void => {
      listener(payload)
    }
    ipcRenderer.on('check-embedded-day-quick-edit', handler)
    return () => ipcRenderer.removeListener('check-embedded-day-quick-edit', handler)
  },
  confirmEmbeddedDayQuickEdit: (id) => {
    ipcRenderer.send('confirm-embedded-day-quick-edit', id)
  },
  onFocusDayCell: (listener: (payload: FocusDayCellPayload) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: FocusDayCellPayload
    ): void => {
      listener(payload)
    }
    ipcRenderer.on('focus-day-cell', handler)
    return () => {
      ipcRenderer.removeListener('focus-day-cell', handler)
    }
  },
  setDesktopQuickEditContext: (context: DesktopQuickEditContext) => {
    ipcRenderer.send('set-desktop-quick-edit-context', context)
  },
  getQuickEditInit: () =>
    ipcRenderer.invoke('quick-edit-get-init') as ReturnType<NeoCalendarApi['getQuickEditInit']>,
  closeQuickEditWindow: () => {
    ipcRenderer.send('quick-edit-close')
  },
  deferQuickEditToMain: (payload: QuickEditDeferToMainPayload) =>
    ipcRenderer.invoke('quick-edit-defer-to-main', payload) as Promise<boolean>,
  getPanelInit: () =>
    ipcRenderer.invoke('panel-get-init') as ReturnType<NeoCalendarApi['getPanelInit']>,
  openPanelWindow: (request) =>
    ipcRenderer.invoke('panel-open', request) as ReturnType<NeoCalendarApi['openPanelWindow']>,
  closePanelWindow: () => {
    ipcRenderer.send('panel-close')
  },
  completeAppDialog: (payload) => {
    ipcRenderer.send('app-dialog-complete', payload)
  },
  onAppDialogResult: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { requestId: string; result: boolean | 'extra' }
    ): void => {
      listener(payload)
    }
    ipcRenderer.on('app-dialog-result', handler)
    return () => {
      ipcRenderer.removeListener('app-dialog-result', handler)
    }
  },
  closePanelSlot: (kind) => {
    ipcRenderer.send('panel-close-slot', kind)
  },
  blockPanelOutsideClose: (ms) => {
    ipcRenderer.send('panel-block-outside-close', ms)
  },
  closeAfterEventDelete: () => {
    ipcRenderer.send('panel-close-after-event-delete')
  },
  routePanelWindow: (init) =>
    ipcRenderer.invoke('panel-route', init) as ReturnType<NeoCalendarApi['routePanelWindow']>,
  resizePanelWindow: (size) =>
    ipcRenderer.invoke('panel-resize', size) as ReturnType<NeoCalendarApi['resizePanelWindow']>,
  onPanelRequestDismiss: (listener: () => void) => {
    const handler = (): void => {
      listener()
    }
    ipcRenderer.on('panel-request-dismiss', handler)
    return () => {
      ipcRenderer.removeListener('panel-request-dismiss', handler)
    }
  },
  onDayListPreviewOpenChanged: (listener: (open: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, open: boolean): void => {
      listener(Boolean(open))
    }
    ipcRenderer.on('day-list-preview-open-changed', handler)
    return () => {
      ipcRenderer.removeListener('day-list-preview-open-changed', handler)
    }
  },
  onChromePanelOpenChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { kind?: string; open?: boolean }
    ): void => {
      if (
        payload?.kind === 'search' ||
        payload?.kind === 'settings' ||
        payload?.kind === 'exportOptions' ||
        payload?.kind === 'footerHelp'
      ) {
        listener({ kind: payload.kind, open: Boolean(payload.open) })
      }
    }
    ipcRenderer.on('chrome-panel-open-changed', handler)
    return () => {
      ipcRenderer.removeListener('chrome-panel-open-changed', handler)
    }
  },
  onQuickEditDeferred: (listener: (payload: QuickEditDeferToMainPayload) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: QuickEditDeferToMainPayload
    ): void => {
      listener(payload)
    }
    ipcRenderer.on('quick-edit-deferred', handler)
    return () => {
      ipcRenderer.removeListener('quick-edit-deferred', handler)
    }
  },
  revealCalendarDate: (dateKey: string) =>
    ipcRenderer.invoke('calendar-reveal-date', dateKey) as Promise<boolean>,
  onSearchResultReveal: (listener: (payload: { dateKey: string }) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { dateKey?: string }
    ): void => {
      if (typeof payload?.dateKey === 'string' && payload.dateKey) {
        listener({ dateKey: payload.dateKey })
      }
    }
    ipcRenderer.on('search-result-reveal', handler)
    return () => {
      ipcRenderer.removeListener('search-result-reveal', handler)
    }
  },
  onToolbarClick: (listener: (payload: ToolbarClickPayload) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: ToolbarClickPayload
    ): void => {
      listener(payload)
    }
    ipcRenderer.on('toolbar-click', handler)
    return () => {
      ipcRenderer.removeListener('toolbar-click', handler)
    }
  },
  onDayDblClickLog: (listener: (payload: DayDblClickLogPayload) => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: DayDblClickLogPayload
    ): void => {
      listener(payload)
    }
    ipcRenderer.on('day-dblclick-log', handler)
    return () => {
      ipcRenderer.removeListener('day-dblclick-log', handler)
    }
  },
  onStoreChanged: (listener: () => void) => {
    const handler = (): void => {
      listener()
    }
    ipcRenderer.on('store-changed', handler)
    return () => {
      ipcRenderer.removeListener('store-changed', handler)
    }
  },
  onAuthChanged: (listener: () => void) => {
    const handler = (): void => {
      listener()
    }
    ipcRenderer.on('auth-changed', handler)
    return () => {
      ipcRenderer.removeListener('auth-changed', handler)
    }
  },
  applyMainOpacityPreview: (patch) => {
    ipcRenderer.send('apply-main-opacity-preview', patch)
  },
  onMainOpacityPreview: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, patch: OpacityPreviewPatch): void => {
      listener(patch)
    }
    ipcRenderer.on('main-opacity-preview', handler)
    return () => {
      ipcRenderer.removeListener('main-opacity-preview', handler)
    }
  },
  getAuth: () => ipcRenderer.invoke('get-auth'),
  getLastLoginId: () =>
    ipcRenderer.invoke('auth:last-login-id') as Promise<string | null>,
  showDefaultAdminHint: () =>
    ipcRenderer.invoke('auth:show-default-admin-hint') as Promise<boolean>,
  changePassword: (input) =>
    ipcRenderer.invoke('auth:change-password', input) as Promise<{ ok: true }>,
  getSyncInfo: () =>
    ipcRenderer.invoke('get-sync-info') as ReturnType<NeoCalendarApi['getSyncInfo']>,
  startWebServer: (mode) =>
    ipcRenderer.invoke('web-server:start', mode) as ReturnType<NeoCalendarApi['startWebServer']>,
  stopWebServer: () =>
    ipcRenderer.invoke('web-server:stop') as ReturnType<NeoCalendarApi['stopWebServer']>,
  setWebServerHttps: (enabled) =>
    ipcRenderer.invoke('web-server:set-https', enabled) as ReturnType<
      NeoCalendarApi['setWebServerHttps']
    >,
  regenerateWebServerTls: () =>
    ipcRenderer.invoke('web-server:regenerate-tls') as ReturnType<
      NeoCalendarApi['regenerateWebServerTls']
    >,
  setWebServerTlsHostnames: (hostnames) =>
    ipcRenderer.invoke('web-server:set-tls-hostnames', hostnames) as ReturnType<
      NeoCalendarApi['setWebServerTlsHostnames']
    >,
  exportWebServerCa: () =>
    ipcRenderer.invoke('web-server:export-ca') as ReturnType<NeoCalendarApi['exportWebServerCa']>,
  revealWebServerTlsFolder: () =>
    ipcRenderer.invoke('web-server:reveal-tls-folder') as ReturnType<
      NeoCalendarApi['revealWebServerTlsFolder']
    >,
  allowWebServerFirewall: (port) =>
    ipcRenderer.invoke('web-server:allow-firewall', port) as ReturnType<
      NeoCalendarApi['allowWebServerFirewall']
    >,
  removeWebServerFirewall: (port) =>
    ipcRenderer.invoke('web-server:remove-firewall', port) as ReturnType<
      NeoCalendarApi['removeWebServerFirewall']
    >,
  login: (loginId: string, password: string, remember?: boolean) =>
    ipcRenderer.invoke('login', loginId, password, remember) as Promise<LoginResult>,
  logout: () => ipcRenderer.invoke('logout') as Promise<void>,
  quitApp: () => ipcRenderer.invoke('quit-app') as Promise<void>,
  hideToTray: () => ipcRenderer.invoke('hide-to-tray') as Promise<void>,
  getSettings: () => ipcRenderer.invoke('get-settings') as Promise<AppSettings>,
  patchSettings: (patch: Partial<AppSettings>) =>
    ipcRenderer.invoke('patch-settings', patch) as Promise<AppSettings>,
  getCalendarStore: () =>
    ipcRenderer.invoke('calendar:get-store') as Promise<CalendarStoreSnapshot>,
  listCalendarEvents: (query) =>
    ipcRenderer.invoke('calendar:list-events', query ?? {}) as Promise<CalendarEvent[]>,
  searchCalendarEvents: (input) =>
    ipcRenderer.invoke('calendar:search-events', input) as Promise<CalendarEvent[]>,
  getCalendarEvent: (eventId) =>
    ipcRenderer.invoke('calendar:get-event', eventId) as Promise<CalendarEvent | null>,
  getAttachmentUsage: () =>
    ipcRenderer.invoke('attachments:usage') as Promise<AttachmentUsage>,
  purgeOrphanAttachments: () =>
    ipcRenderer.invoke('attachments:purge-orphans') as Promise<AttachmentPurgeResult>,
  patchStoreSettings: (patch) =>
    ipcRenderer.invoke('calendar:patch-settings', patch) as Promise<CalendarStoreSnapshot>,
  replaceCalendarStore: (store: CalendarStoreSnapshot) =>
    ipcRenderer.invoke('calendar:replace-store', store) as Promise<CalendarStoreSnapshot>,
  importCalendarStore: (payload: unknown) =>
    ipcRenderer.invoke('calendar:import-store', payload) as Promise<CalendarStoreSnapshot>,
  exportBackupZip: () =>
    ipcRenderer.invoke('calendar:export-backup-zip') as ReturnType<
      NeoCalendarApi['exportBackupZip']
    >,
  importBackupZip: () =>
    ipcRenderer.invoke('calendar:import-backup-zip') as ReturnType<
      NeoCalendarApi['importBackupZip']
    >,
  importBackupZipFromPath: (zipPath: string) =>
    ipcRenderer.invoke('calendar:import-backup-zip-path', zipPath) as ReturnType<
      NeoCalendarApi['importBackupZipFromPath']
    >,
  getStoreBackupStatus: () =>
    ipcRenderer.invoke('store-backup:status') as ReturnType<NeoCalendarApi['getStoreBackupStatus']>,
  saveStoreBackupConfig: (patch) =>
    ipcRenderer.invoke('store-backup:save-config', patch) as ReturnType<
      NeoCalendarApi['saveStoreBackupConfig']
    >,
  runStoreBackupNow: () =>
    ipcRenderer.invoke('store-backup:run-now') as ReturnType<NeoCalendarApi['runStoreBackupNow']>,
  deleteStoreBackup: (fileName) =>
    ipcRenderer.invoke('store-backup:delete', fileName) as ReturnType<
      NeoCalendarApi['deleteStoreBackup']
    >,
  pickStoreBackupDest: () =>
    ipcRenderer.invoke('store-backup:pick-dest') as ReturnType<NeoCalendarApi['pickStoreBackupDest']>,
  exportCalendarZip: (calendarId: string) =>
    ipcRenderer.invoke('calendar:export-calendar-zip', calendarId) as ReturnType<
      NeoCalendarApi['exportCalendarZip']
    >,
  importCalendarZipFromPath: (calendarId: string, zipPath: string) =>
    ipcRenderer.invoke(
      'calendar:import-calendar-zip-path',
      calendarId,
      zipPath
    ) as ReturnType<NeoCalendarApi['importCalendarZipFromPath']>,
  pickCalendarImportFile: () =>
    ipcRenderer.invoke('calendar:pick-import-file') as ReturnType<
      NeoCalendarApi['pickCalendarImportFile']
    >,
  addEvent: (input: EventInput) =>
    ipcRenderer.invoke('calendar:add-event', input) as Promise<CalendarEvent>,
  editEvent: (id: string, patch: Partial<CalendarEvent>) =>
    ipcRenderer.invoke('calendar:edit-event', id, patch) as Promise<CalendarEvent>,
  removeEvent: (id: string) => ipcRenderer.invoke('calendar:remove-event', id) as Promise<void>,
  addEventAttachments: (eventId: string) =>
    ipcRenderer.invoke('calendar:add-attachments', eventId) as Promise<CalendarEvent>,
  addEventAttachmentBuffers: (eventId, uploads) =>
    ipcRenderer.invoke(
      'calendar:add-attachment-buffers',
      eventId,
      uploads
    ) as Promise<CalendarEvent>,
  copyEventAttachments: (sourceEventId: string, targetEventId: string) =>
    ipcRenderer.invoke(
      'calendar:copy-attachments',
      sourceEventId,
      targetEventId
    ) as Promise<CalendarEvent>,
  removeEventAttachment: (eventId: string, attachmentId: string) =>
    ipcRenderer.invoke(
      'calendar:remove-attachment',
      eventId,
      attachmentId
    ) as Promise<CalendarEvent>,
  openEventAttachment: (eventId: string, attachmentId: string) =>
    ipcRenderer.invoke('calendar:open-attachment', eventId, attachmentId) as Promise<void>,
  readEventAttachmentImage: (eventId: string, attachmentId: string) =>
    ipcRenderer.invoke('calendar:read-attachment-image', eventId, attachmentId) as ReturnType<
      NeoCalendarApi['readEventAttachmentImage']
    >,
  createCalendar: (input: Partial<CalendarRecord> & { name: string; color: string }) =>
    ipcRenderer.invoke('calendar:create-calendar', input) as Promise<CalendarRecord>,
  patchCalendar: (id: string, patch: Partial<CalendarRecord>) =>
    ipcRenderer.invoke('calendar:patch-calendar', id, patch) as Promise<CalendarRecord>,
  reorderCalendars: (orderedIds: string[]) =>
    ipcRenderer.invoke('calendar:reorder-calendars', orderedIds) as Promise<CalendarRecord[]>,
  deleteCalendar: (id: string) =>
    ipcRenderer.invoke('calendar:delete-calendar', id) as Promise<void>,
  clearCalendarEvents: (id: string) =>
    ipcRenderer.invoke('calendar:clear-events', id) as Promise<void>,
  importEventsIntoCalendar: (id: string, events: unknown[]) =>
    ipcRenderer.invoke('calendar:import-into-calendar', id, events) as Promise<{
      ok: true
      importedCount: number
      calendarId: string
    }>,
  setTags: (tags: TagRecord[]) =>
    ipcRenderer.invoke('calendar:set-tags', tags) as Promise<TagRecord[]>,
  createTag: (input: { name: string; color: string; sortOrder?: number }) =>
    ipcRenderer.invoke('calendar:create-tag', input) as Promise<TagRecord>,
  patchTag: (id: string, patch: Partial<Pick<TagRecord, 'name' | 'color' | 'sortOrder'>>) =>
    ipcRenderer.invoke('calendar:patch-tag', id, patch) as Promise<TagRecord>,
  deleteTag: (id: string) => ipcRenderer.invoke('calendar:delete-tag', id) as Promise<void>,
  listMembers: () => ipcRenderer.invoke('calendar:list-members') as Promise<MemberRecord[]>,
  saveMembers: (members: MemberSaveInput[]) =>
    ipcRenderer.invoke('calendar:save-members', members) as Promise<MemberRecord[]>,
  listLoginAudit: (filter) =>
    ipcRenderer.invoke('calendar:list-login-audit', filter ?? {}) as ReturnType<
      NeoCalendarApi['listLoginAudit']
    >,
  deleteLoginAudit: (id) =>
    ipcRenderer.invoke('calendar:delete-login-audit', id) as ReturnType<
      NeoCalendarApi['deleteLoginAudit']
    >,
  clearLoginAudit: () =>
    ipcRenderer.invoke('calendar:clear-login-audit') as ReturnType<
      NeoCalendarApi['clearLoginAudit']
    >,
  syncHolidays: (input) =>
    ipcRenderer.invoke('calendar:sync-holidays', input ?? {}) as ReturnType<
      NeoCalendarApi['syncHolidays']
    >,
  exportCalendar: (input) =>
    ipcRenderer.invoke('calendar:export', input) as ReturnType<NeoCalendarApi['exportCalendar']>,
  getDataRoot: () => ipcRenderer.invoke('calendar:get-data-root') as Promise<string>,
  openExternal: (url: string) => ipcRenderer.invoke('open-external', url) as Promise<void>,
  pickScreenColor: () =>
    ipcRenderer.invoke('screen:pick-color') as Promise<string | null>,
  checkForUpdates: () =>
    ipcRenderer.invoke('check-for-updates') as ReturnType<NeoCalendarApi['checkForUpdates']>
}

contextBridge.exposeInMainWorld('neoCalendar', api)

export type { NeoCalendarApi, SetIgnoreMouseOptions }
