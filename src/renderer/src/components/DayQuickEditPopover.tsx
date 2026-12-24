import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactElement
} from 'react'
import { createPortal } from 'react-dom'
import { useAppDialog } from './AppDialogProvider'
import { InteractionUI } from './InteractionUI'
import { DayHighlightPalette } from './DayHighlightPalette'
import { EventCopyDateFlyout } from './EventCopyDateFlyout'
import { EmojiPickerButton } from './EmojiPickerButton'
import { dateKeyDeltaDays, shiftDateKey } from '../lib/shiftEventDates'
import { EventAccentGlyph } from './EventAccentGlyph'
import { EventAttachButton } from './EventAttachButton'
import { EventLinkButton } from './EventLinkButton'
import { EventMarkerShapeButton } from './EventMarkerShapeButton'
import { EventTagIcons } from './EventTagIcons'
import { QuickEditCalendarButton } from './QuickEditCalendarButton'
import { QuickEditTagButton } from './QuickEditTagButton'
import { EventAttachIcon } from './EventAttachIcon'
import { EventLinkIcon } from './EventLinkIcon'
import { getEventLinks, normalizeEventLinksArray } from '../lib/eventLinks'
import { normalizeTagIds } from '../../../shared/mdcExport/eventTags.js'
import { insertTextAtCursor } from '../lib/insertAtCursor'
import { toDateKey } from '../lib/calendarUtils'
import { getCalendarTheme } from '../lib/colors'
import { formatDayHeaderTitle, getDayHeaderTitleParts } from '../lib/dayHeaderFormat'
import { setClickThroughEnabled, setIgnoreMouseEvents } from '../lib/mouseBridge'
import { clampFixedPosition, clampRectToViewport } from '../lib/popoverPosition'
import { HOLIDAYS_KR_CALENDAR_ID, PRIMARY_CALENDAR_ID } from '../../../shared/calendarDefaults'
import { getSeriesId, expandEventsForRange } from '../../../shared/mdcExport/eventOccurrences.js'
import { compareEventsForDayDisplay } from '../../../shared/mdcExport/eventBarFormat.js'
import type { CalendarEvent, CalendarRecord, EventLink, TagRecord } from '../../../shared/calendarTypes'
import {
  normalizeEventDensity,
  normalizeEventLetterSpacing,
  normalizeEventLetterWidth
} from '../../../shared/eventLayoutMetrics'
import type { DayReorderItem } from '../lib/dayReorder'

import {
  QUICK_EDIT_CHROME_HEIGHT,
  QUICK_EDIT_CREATE_EXTRA_PX,
  QUICK_EDIT_BODY_EXTRA_MONTH,
  QUICK_EDIT_MIN_BODY_HEIGHT,
  QUICK_EDIT_MONTH_YEAR_HEIGHT,
  QUICK_EDIT_MONTH_YEAR_WIDTH,
  QUICK_EDIT_YEAR_MIN_BODY,
  type QuickEditViewMode
} from '../../../shared/quickEditLayout'

export { QUICK_EDIT_YEAR_MIN_BODY } from '../../../shared/quickEditLayout'

const COLOR_PANEL_PAD = 8
const SWATCH_FLYOUT_FALLBACK = { width: 211, height: 126 }
/** Inset from shell content edges (principle #4). */
const VIEWPORT_PAD = 5

/** Footer swatch flyouts open above the footer and stay inside the shell. */
function buildFooterFlyoutStyle(
  trigger: HTMLElement | null,
  flyout: HTMLElement | null,
  fallback: { width: number; height: number }
): CSSProperties | undefined {
  if (!trigger) return undefined
  const ar = trigger.getBoundingClientRect()
  const footer = trigger.closest('.day-quick-edit-footer')?.getBoundingClientRect()
  const width = flyout?.offsetWidth
    ? flyout.offsetWidth + Math.max(0, flyout.scrollWidth - flyout.clientWidth)
    : fallback.width
  const height = flyout?.offsetHeight
    ? flyout.offsetHeight + Math.max(0, flyout.scrollHeight - flyout.clientHeight)
    : fallback.height
  const left = ar.left
  let top = (footer?.top ?? ar.top) - height - COLOR_PANEL_PAD
  if (top < VIEWPORT_PAD) top = ar.bottom + COLOR_PANEL_PAD
  const clamped = clampFixedPosition({ left, top, width, height, padding: VIEWPORT_PAD })
  return {
    position: 'fixed',
    left: Math.round(clamped.left),
    top: Math.round(clamped.top),
    maxWidth: clamped.width,
    maxHeight: clamped.height,
    zIndex: 80
  }
}

export type AnchorRect = {
  top: number
  left: number
  width: number
  height: number
}

export type DayQuickEditPopoverProps = {
  /** Inline overlay (default) or dedicated floating BrowserWindow. */
  surface?: 'inline' | 'floating'
  viewMode?: QuickEditViewMode
  dateKey: string
  date: Date
  events: CalendarEvent[]
  calendars: CalendarRecord[]
  tags: TagRecord[]
  anchorRect: AnchorRect | null
  canEdit?: boolean
  /** Pre-select a row (e.g. opened from an event bar). */
  focusEvent?: CalendarEvent | null
  /** Month view: grow taller than the day cell (MDC). */
  expandBody?: boolean
  /** Year view: minimum body height (mini day cells in year grid). */
  minBodyHeight?: number
  /** Month density (−/+ toolbar); scales list title size with main calendar. */
  eventDensity?: number
  /** Event-bar letter-spacing (−/+ AA toolbar); applies to list titles. */
  eventLetterSpacing?: number
  /** Event-title scaleX (narrow/wide A toolbar). */
  eventLetterWidth?: number
  /** Completed events: replace leading mark with a check icon. */
  /** Completed events: strikethrough on the title. */
  completedShowStrikethrough?: boolean
  onClose: () => void
  onCreate: (
    title: string,
    calendarId: string,
    tagIds?: string[],
    links?: EventLink[]
  ) => void | Promise<unknown>
  onToggleCompleted: (event: CalendarEvent, completed: boolean) => void
  onRemove?: (id: string) => void
  /** Per-event highlighter — paints the month event bar + day-cell star (`event.color`). */
  onEventHighlightChange?: (event: CalendarEvent, color: string | null) => void
  /** Underline under the month event bar (`event.underlineColor`). */
  onEventUnderlineChange?: (event: CalendarEvent, color: string | null) => void
  onEventCalendarChange?: (event: CalendarEvent, calendarId: string) => void
  onEventTagChange?: (event: CalendarEvent, tagIds: string[]) => void
  onEventMarkerShapeChange?: (event: CalendarEvent, shapeId: string) => void
  onEventLinkChange?: (event: CalendarEvent, links: EventLink[]) => void
  onReorderEvents?: (ordered: DayReorderItem[], dayKey: string) => void | Promise<void>
  onShiftEvent?: (event: CalendarEvent, deltaDays: number) => void | Promise<void>
  /** Copy selected event onto another date (single instance; closes panel after). */
  onCopyEvent?: (event: CalendarEvent, targetDateKey: string) => void | Promise<void>
  /** @deprecated Footer pencil removed; use onEditEvent / row double-click. Kept for callers. */
  onOpenMore?: (event?: CalendarEvent | null) => void
  /** @deprecated Row click selects only; use onEditEvent / footer edit. Kept for callers. */
  onOpenEvent?: (
    event: CalendarEvent,
    pointer?: { x: number; y: number; screenX?: number; screenY?: number }
  ) => void
  onEditEvent?: (event: CalendarEvent) => void
  onAttachFiles?: (event: CalendarEvent) => void | Promise<void>
  /** Delete the selected event (recurring → scope dialog / panel from host). */
  onDeleteEvent?: (event: CalendarEvent) => void | Promise<void>
  /** Inline stack order (browser / unlocked desktop). Default 35. */
  zIndex?: number
  /** Raise this panel above sibling overlays (e.g. event detail). */
  onRaise?: () => void
  /**
   * Close a sibling event-detail popover when the user selects a row or works in
   * this panel (padding, checkbox, marker, footer).
   */
  onDismissEventDetail?: () => void
}


function buildQuickEditStyle(
  anchorRect: AnchorRect | null,
  options?: {
    viewMode?: QuickEditViewMode
    bodyExtra?: number
    minBodyHeight?: number
  }
): CSSProperties | undefined {
  const viewMode = options?.viewMode ?? 'week'
  const bodyExtra = options?.bodyExtra ?? 0
  const floorBody = options?.minBodyHeight ?? 0
  // Pointer-only anchors (0×0) must not drive cell-relative sizing — use the
  // centered fallback panel instead of collapsing to the minimum height.
  const usableAnchor =
    anchorRect && anchorRect.width > 0 && anchorRect.height > 0 ? anchorRect : null

  if (viewMode !== 'week') {
    const width = QUICK_EDIT_MONTH_YEAR_WIDTH
    const height = QUICK_EDIT_MONTH_YEAR_HEIGHT
    const left = usableAnchor
      ? usableAnchor.left + usableAnchor.width / 2 - width / 2
      : (window.innerWidth - width) / 2
    const top = usableAnchor
      ? usableAnchor.top + usableAnchor.height / 2 - height / 2
      : (window.innerHeight - height) / 2
    const clamped = clampRectToViewport({
      top,
      left,
      width,
      height,
      padding: VIEWPORT_PAD
    })
    const fittedBody = Math.max(
      QUICK_EDIT_MIN_BODY_HEIGHT,
      clamped.maxHeight - QUICK_EDIT_CHROME_HEIGHT
    )
    return {
      top: clamped.top,
      left: clamped.left,
      width: clamped.width,
      height: clamped.maxHeight,
      maxHeight: clamped.maxHeight,
      '--day-quick-edit-body-height': `${fittedBody}px`
    } as CSSProperties
  }

  if (!usableAnchor) {
    const width = QUICK_EDIT_MONTH_YEAR_WIDTH
    const height = Math.max(280, floorBody + QUICK_EDIT_CHROME_HEIGHT)
    const clamped = clampRectToViewport({
      top: (window.innerHeight - height) / 2,
      left: (window.innerWidth - width) / 2,
      width,
      height,
      padding: VIEWPORT_PAD
    })
    const fittedBody = Math.max(
      floorBody || QUICK_EDIT_MIN_BODY_HEIGHT,
      clamped.maxHeight - QUICK_EDIT_CHROME_HEIGHT
    )
    return {
      top: clamped.top,
      left: clamped.left,
      width: clamped.width,
      height: clamped.maxHeight,
      maxHeight: clamped.maxHeight,
      '--day-quick-edit-body-height': `${fittedBody}px`
    } as CSSProperties
  }

  const padX = 12
  const width = Math.max(usableAnchor.width + padX * 2, QUICK_EDIT_MONTH_YEAR_WIDTH)
  const desiredBody = Math.max(
    floorBody,
    Math.round(usableAnchor.height) + bodyExtra,
    bodyExtra > 0 ? 160 : QUICK_EDIT_MIN_BODY_HEIGHT
  ) + QUICK_EDIT_CREATE_EXTRA_PX
  const height = desiredBody + QUICK_EDIT_CHROME_HEIGHT
  const left = usableAnchor.left + usableAnchor.width / 2 - width / 2
  const top = usableAnchor.top + usableAnchor.height / 2 - height / 2
  const clamped = clampRectToViewport({
    top,
    left,
    width,
    height,
    padding: VIEWPORT_PAD
  })
  // Keep chrome + body inside the clamped panel height (principle #4).
  const fittedBody = Math.max(
    floorBody || QUICK_EDIT_MIN_BODY_HEIGHT,
    clamped.maxHeight - QUICK_EDIT_CHROME_HEIGHT
  )

  return {
    top: clamped.top,
    left: clamped.left,
    width: clamped.width,
    height: clamped.maxHeight,
    maxHeight: clamped.maxHeight,
    '--day-quick-edit-body-height': `${fittedBody}px`
  } as CSSProperties
}

function defaultCalendarId(calendars: CalendarRecord[]): string {
  const editable = calendars.filter(
    (c) => c.id !== HOLIDAYS_KR_CALENDAR_ID && c.visible !== false
  )
  return editable[0]?.id || PRIMARY_CALENDAR_ID
}

export function DayQuickEditPopover({
  surface = 'inline',
  viewMode = 'month',
  dateKey,
  date,
  events,
  calendars,
  tags,
  anchorRect,
  canEdit = true,
  focusEvent = null,
  expandBody = false,
  minBodyHeight = 0,
  eventDensity = 1,
  eventLetterSpacing,
  eventLetterWidth,
  completedShowStrikethrough = true,
  onClose,
  onCreate,
  onToggleCompleted,
  onEventHighlightChange,
  onEventUnderlineChange,
  onEventCalendarChange,
  onEventTagChange,
  onEventMarkerShapeChange,
  onEventLinkChange,
  onReorderEvents,
  onShiftEvent,
  onCopyEvent,
  onEditEvent,
  onAttachFiles,
  onDeleteEvent,
  zIndex = 35,
  onRaise,
  onDismissEventDetail
}: DayQuickEditPopoverProps): ReactElement {
  const { confirm } = useAppDialog()
  const isFloating = surface === 'floating'
  const [title, setTitle] = useState('')
  const [draftCalendarId, setDraftCalendarId] = useState(() => defaultCalendarId(calendars))
  const [draftTagIds, setDraftTagIds] = useState<string[]>([])
  const [draftLinks, setDraftLinks] = useState<EventLink[]>([])
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(focusEvent)
  // Latest unsent new-event draft — saved (not discarded) when the panel is dismissed by an outside click.
  const draftRef = useRef({ title, calendarId: draftCalendarId, tagIds: draftTagIds, links: draftLinks, canEdit, onCreate })
  draftRef.current = { title, calendarId: draftCalendarId, tagIds: draftTagIds, links: draftLinks, canEdit, onCreate }
  const dismissWithDraft = useCallback(async (): Promise<void> => {
    const draft = draftRef.current
    const next = draft.title.trim()
    if (draft.canEdit && next) {
      try {
        await draft.onCreate(next, draft.calendarId, draft.tagIds, draft.links)
      } catch {
        // Host surfaces the error; still close like a normal outside click.
      }
    }
    onClose()
  }, [onClose])
  const [copyFlyoutOpen, setCopyFlyoutOpen] = useState(false)
  const [copyBusy, setCopyBusy] = useState(false)
  const [copyBusyMode, setCopyBusyMode] = useState<'copy' | 'move' | null>(null)
  const copyTriggerRef = useRef<HTMLButtonElement>(null)
  const [highlightOpen, setHighlightOpen] = useState(false)
  const [highlightStyle, setHighlightStyle] = useState<CSSProperties | undefined>()
  const [underlineOpen, setUnderlineOpen] = useState(false)
  const [underlineStyle, setUnderlineStyle] = useState<CSSProperties | undefined>()
  const [saving, setSaving] = useState(false)
  const [deletingEvent, setDeletingEvent] = useState(false)
  const [orderOverride, setOrderOverride] = useState<string[] | null>(null)
  const [dragSeriesId, setDragSeriesId] = useState<string | null>(null)
  const [dropSeriesId, setDropSeriesId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const highlightTriggerRef = useRef<HTMLButtonElement>(null)
  const highlightFlyoutRef = useRef<HTMLDivElement>(null)
  const underlineTriggerRef = useRef<HTMLButtonElement>(null)
  const underlineFlyoutRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  /** Suppress the synthetic click that follows dragend / dblclick. */
  const suppressEventClickRef = useRef(false)
  /** True after a row drag so the trailing click does not change selection oddly. */
  const rowDragMovedRef = useRef(false)
  const bodyExtra = expandBody ? QUICK_EDIT_BODY_EXTRA_MONTH : 0
  const styleOptions = {
    viewMode,
    bodyExtra,
    minBodyHeight: minBodyHeight || undefined
  }
  const densityCssVars = useMemo(
    () =>
      ({
        '--event-density': String(normalizeEventDensity(eventDensity)),
        '--event-letter-spacing': `${normalizeEventLetterSpacing(eventLetterSpacing)}em`,
        '--event-letter-width': String(normalizeEventLetterWidth(eventLetterWidth))
      }) as CSSProperties,
    [eventDensity, eventLetterSpacing, eventLetterWidth]
  )

  const [style, setStyle] = useState<CSSProperties | undefined>(() =>
    buildQuickEditStyle(anchorRect, styleOptions)
  )

  // Portaled flyouts (calendar/tag/emoji/…) sit outside this InteractionUI box.
  // While open, keep click-through off so desktop mode still delivers clicks to them.
  useEffect(() => {
    if (isFloating) return
    setClickThroughEnabled(false)
    setIgnoreMouseEvents(false)
    return () => {
      // Restore shell policy: window mode / undocked desktop keep capture;
      // only WorkerW-embedded resumes click-through.
      const windowLike = Boolean(document.querySelector('.wallpaper-root.is-window-mode'))
      setClickThroughEnabled(!windowLike)
    }
  }, [isFloating])

  // Principle #4: remeasure after layout / resize so the panel never leaves the window.
  useLayoutEffect(() => {
    if (isFloating) {
      const base = buildQuickEditStyle(anchorRect, styleOptions)
      const bodyVar = (base as CSSProperties & { '--day-quick-edit-body-height'?: string })[
        '--day-quick-edit-body-height'
      ]
      setStyle({
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        maxHeight: '100%',
        ...(bodyVar ? { '--day-quick-edit-body-height': bodyVar } : {})
      } as CSSProperties)
      return undefined
    }

    const base = buildQuickEditStyle(anchorRect, styleOptions)
    setStyle(base)

    const panel = panelRef.current
    if (!panel || !base) return undefined

    const minPanelFromBody = minBodyHeight
      ? minBodyHeight + QUICK_EDIT_CHROME_HEIGHT
      : 0

    const apply = (): void => {
      const desiredTop = typeof base.top === 'number' ? base.top : panel.getBoundingClientRect().top
      const desiredLeft =
        typeof base.left === 'number' ? base.left : panel.getBoundingClientRect().left
      const measured = panel.getBoundingClientRect()
      const width = Math.max(measured.width, Number(base.width) || 300)
      const height = Math.max(
        measured.height,
        Number(base.height) || 120,
        minPanelFromBody
      )
      const clamped = clampRectToViewport({
        top: desiredTop,
        left: desiredLeft,
        width,
        height,
        padding: VIEWPORT_PAD
      })
      const fittedBody = Math.max(
        minBodyHeight || QUICK_EDIT_MIN_BODY_HEIGHT,
        clamped.maxHeight - QUICK_EDIT_CHROME_HEIGHT
      )
      const next: CSSProperties = {
        top: clamped.top,
        left: clamped.left,
        width: clamped.width,
        height: clamped.maxHeight,
        maxHeight: clamped.maxHeight,
        '--day-quick-edit-body-height': `${fittedBody}px`
      } as CSSProperties
      setStyle((prev) => {
        if (
          prev &&
          prev.top === next.top &&
          prev.left === next.left &&
          prev.width === next.width &&
          prev.height === next.height &&
          prev.maxHeight === next.maxHeight &&
          (prev as CSSProperties & { ['--day-quick-edit-body-height']?: string })[
            '--day-quick-edit-body-height'
          ] === fittedBody + 'px'
        ) {
          return prev
        }
        return next
      })
    }

    apply()
    const raf = window.requestAnimationFrame(apply)
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => apply()) : null
    ro?.observe(panel)
    window.addEventListener('resize', apply)
    return () => {
      window.cancelAnimationFrame(raf)
      ro?.disconnect()
      window.removeEventListener('resize', apply)
    }
  }, [anchorRect, bodyExtra, expandBody, isFloating, minBodyHeight])

  const resolvedDayKey = dateKey || (date ? toDateKey(date) : '')

  const storeDayEvents = useMemo(() => {
    if (!resolvedDayKey) return []
    return expandEventsForRange(events, resolvedDayKey, resolvedDayKey)
      .slice()
      .sort((a, b) => compareEventsForDayDisplay(a, b, resolvedDayKey))
  }, [events, resolvedDayKey])
  const dayEvents = useMemo(() => {
    if (!orderOverride?.length) return storeDayEvents
    const holidays = storeDayEvents.filter((event) => event.calendarId === HOLIDAYS_KR_CALENDAR_ID)
    const movable = storeDayEvents.filter((event) => event.calendarId !== HOLIDAYS_KR_CALENDAR_ID)
    const byId = new Map(movable.map((event) => [getSeriesId(event) || event.id, event]))
    const ordered: CalendarEvent[] = []
    for (const id of orderOverride) {
      const event = byId.get(id)
      if (event) {
        ordered.push(event)
        byId.delete(id)
      }
    }
    for (const event of Array.from(byId.values())) ordered.push(event)
    return [...holidays, ...ordered]
  }, [storeDayEvents, orderOverride])

  const handleDeleteSelected = (): void => {
    if (!canEdit || !onDeleteEvent || deletingEvent || !selectedEvent) return
    if (selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID) return
    void (async () => {
      const label = (selectedEvent.title || '').trim() || '제목 없음'
      const ok = await confirm(`「${label}」 일정을 삭제할까요?`, {
        variant: 'danger',
        confirmLabel: '삭제'
      })
      if (!ok) return
      setDeletingEvent(true)
      try {
        await onDeleteEvent(selectedEvent)
      } finally {
        setDeletingEvent(false)
      }
    })()
  }

  const headerTitleParts = useMemo(() => getDayHeaderTitleParts(date), [date])
  const displayEventHighlight = selectedEvent?.color?.trim() || null
  const displayEventUnderline = selectedEvent?.underlineColor?.trim() || null
  const canEditEventStyles =
    Boolean(selectedEvent)
    && selectedEvent?.calendarId !== HOLIDAYS_KR_CALENDAR_ID
    && canEdit
  const canEditEventHighlight = canEditEventStyles && Boolean(onEventHighlightChange)
  const canEditEventUnderline = canEditEventStyles && Boolean(onEventUnderlineChange)
  const headerHighlightColors = useMemo(() => {
    const seen = new Set<string>()
    const colors: string[] = []
    for (const item of dayEvents) {
      const color = item.color?.trim()
      if (!color) continue
      const id = getSeriesId(item) || item.id
      if (seen.has(id)) continue
      seen.add(id)
      colors.push(color)
    }
    return colors
  }, [dayEvents])
  const activeCalendarId =
    selectedEvent && selectedEvent.calendarId !== HOLIDAYS_KR_CALENDAR_ID
      ? selectedEvent.calendarId
      : draftCalendarId
  const activeTagIds =
    selectedEvent && selectedEvent.calendarId !== HOLIDAYS_KR_CALENDAR_ID
      ? normalizeTagIds(selectedEvent.tagIds)
      : draftTagIds
  const linkList = selectedEvent ? getEventLinks(selectedEvent) : draftLinks

  useEffect(() => {
    setTitle('')
    setDraftLinks([])
    setDraftCalendarId(defaultCalendarId(calendars))
    setDraftTagIds([])
    setSelectedEvent(focusEvent)
    setOrderOverride(null)
    setDragSeriesId(null)
    setDropSeriesId(null)
    setSaving(false)
    setDeletingEvent(false)
    const id = window.setTimeout(() => {
      if (!focusEvent) inputRef.current?.focus()
    }, 30)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed only when day/focus changes
  }, [resolvedDayKey, focusEvent])

  useEffect(() => {
    if (!selectedEvent) return
    const seriesId = getSeriesId(selectedEvent) || selectedEvent.id
    const row = panelRef.current?.querySelector<HTMLElement>(
      `.day-quick-edit-row[data-series-id="${CSS.escape(seriesId)}"]`
    )
    row?.scrollIntoView({ block: 'nearest' })
  }, [selectedEvent, resolvedDayKey])

  useEffect(() => {
    if (!orderOverride) return
    const movable = storeDayEvents.filter((event) => event.calendarId !== HOLIDAYS_KR_CALENDAR_ID)
    const current = movable.map((event) => getSeriesId(event) || event.id)
    if (
      current.length === orderOverride.length &&
      current.every((id, index) => id === orderOverride[index])
    ) {
      setOrderOverride(null)
    }
  }, [storeDayEvents, orderOverride])

  const reorderMovable = (fromSeriesId: string, toSeriesId: string): void => {
    if (!canEdit || !fromSeriesId || !toSeriesId || fromSeriesId === toSeriesId) return
    const movable = dayEvents.filter((event) => event.calendarId !== HOLIDAYS_KR_CALENDAR_ID)
    const fromIndex = movable.findIndex(
      (event) => (getSeriesId(event) || event.id) === fromSeriesId
    )
    const toIndex = movable.findIndex((event) => (getSeriesId(event) || event.id) === toSeriesId)
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return
    const next = [...movable]
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    setOrderOverride(next.map((event) => getSeriesId(event) || event.id))
    setSelectedEvent(moved)
    void onReorderEvents?.(
      next.map((event, index) => ({ event, sortOrder: index })),
      resolvedDayKey
    )
  }

  const moveSelectedBy = (delta: -1 | 1): void => {
    if (!canEdit || !selectedEvent || !onReorderEvents) return
    if (selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID) return
    const movable = dayEvents.filter((event) => event.calendarId !== HOLIDAYS_KR_CALENDAR_ID)
    const selectedSid = getSeriesId(selectedEvent) || selectedEvent.id
    const fromIndex = movable.findIndex(
      (event) => (getSeriesId(event) || event.id) === selectedSid
    )
    if (fromIndex < 0) return
    const toIndex = fromIndex + delta
    if (toIndex < 0 || toIndex >= movable.length) return
    const target = movable[toIndex]
    reorderMovable(selectedSid, getSeriesId(target) || target.id)
  }

  // Keep selected row in sync when store patches the same occurrence (MDC).
  useEffect(() => {
    if (!selectedEvent) return
    const sid = getSeriesId(selectedEvent) || selectedEvent.id
    const live = dayEvents.find((event) => (getSeriesId(event) || event.id) === sid)
    if (!live) {
      setSelectedEvent(null)
      return
    }
    const prevCount = Array.isArray(selectedEvent.attachments) ? selectedEvent.attachments.length : 0
    const nextCount = Array.isArray(live.attachments) ? live.attachments.length : 0
    const prevTags = normalizeTagIds(selectedEvent.tagIds).join('\0')
    const nextTags = normalizeTagIds(live.tagIds).join('\0')
    if (
      prevCount !== nextCount ||
      selectedEvent.completed !== live.completed ||
      selectedEvent.calendarId !== live.calendarId ||
      selectedEvent.title !== live.title ||
      prevTags !== nextTags
    ) {
      setSelectedEvent(live)
    }
  }, [dayEvents, selectedEvent])

  useEffect(() => {
    if (!selectedEvent) return
    const live = dayEvents.find((event) => event.id === selectedEvent.id)
    if (!live) {
      setSelectedEvent(null)
      return
    }
    if (
      live.completed !== selectedEvent.completed
      || live.calendarId !== selectedEvent.calendarId
      || live.title !== selectedEvent.title
      || (live.tagIds ?? []).join('\0') !== (selectedEvent.tagIds ?? []).join('\0')
      || live.markerShape !== selectedEvent.markerShape
      || (live.color ?? null) !== (selectedEvent.color ?? null)
      || (live.underlineColor ?? null) !== (selectedEvent.underlineColor ?? null)
      || JSON.stringify(live.links ?? []) !== JSON.stringify(selectedEvent.links ?? [])
    ) {
      setSelectedEvent(live)
    }
  }, [dayEvents, selectedEvent])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      // Portaled choosers / viewers handle Esc first — leave quick edit alone.
      if (document.querySelector('.event-resource-list-root')) return
      if (document.querySelector('.attachment-viewer-root')) return
      if (highlightOpen) {
        setHighlightOpen(false)
        return
      }
      if (underlineOpen) {
        setUnderlineOpen(false)
        return
      }
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, highlightOpen, underlineOpen])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      // Keep open while interacting with the panel or its portaled flyouts.
      if (target.closest('.day-quick-edit')) return
      if (target.closest('.day-quick-edit-highlight-flyout')) return
      if (target.closest('.day-quick-edit-underline-flyout')) return
      if (target.closest('.quick-edit-calendar-flyout')) return
      if (target.closest('.quick-edit-tag-root')) return
      if (target.closest('.marker-shape-flyout-panel')) return
      if (target.closest('.event-link-flyout')) return
      if (target.closest('.emoji-picker-panel')) return
      if (target.closest('.custom-color-panel')) return
      // Sibling overlays opened from this day list (browser / unlocked desktop).
      // Without these, clicking detail trash / delete confirm closes QE too early.
      if (target.closest('.app-dialog-root')) return
      if (target.closest('.event-detail-shell')) return
      if (target.closest('.event-copy-date-flyout')) return
      if (target.closest('.recurrence-scope-shell')) return
      if (target.closest('.event-editor-shell')) return
      // Link / attachment chooser + image viewer are portaled to body.
      if (target.closest('.event-resource-list-root')) return
      if (target.closest('.attachment-viewer-root')) return
      void dismissWithDraft()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [dismissWithDraft])

  // Floating window: main sees the outside click first and asks us to save-if-dirty then close.
  useEffect(() => {
    if (!isFloating) return undefined
    const api = window.neoCalendar
    if (!api?.onPanelRequestDismiss) return undefined
    return api.onPanelRequestDismiss(() => {
      void dismissWithDraft()
    })
  }, [isFloating, dismissWithDraft])

  // Color flyouts close when the click is outside (including inside the QE panel).
  useEffect(() => {
    if (!highlightOpen && !underlineOpen) return undefined
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      const inCustom = Boolean(target.closest('.custom-color-panel'))
      if (highlightOpen) {
        const inHighlight =
          Boolean(target.closest('.day-quick-edit-highlight-flyout'))
          || inCustom
          || Boolean(highlightTriggerRef.current?.contains(target))
        if (!inHighlight) setHighlightOpen(false)
      }
      if (underlineOpen) {
        const inUnderline =
          Boolean(target.closest('.day-quick-edit-underline-flyout'))
          || inCustom
          || Boolean(underlineTriggerRef.current?.contains(target))
        if (!inUnderline) setUnderlineOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [highlightOpen, underlineOpen])

  useEffect(() => {
    if (!highlightOpen) {
      setHighlightStyle(undefined)
      return
    }
    const place = (): void => {
      setHighlightStyle(
        buildFooterFlyoutStyle(
          highlightTriggerRef.current,
          highlightFlyoutRef.current,
          SWATCH_FLYOUT_FALLBACK
        )
      )
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [highlightOpen])

  useEffect(() => {
    if (!underlineOpen) {
      setUnderlineStyle(undefined)
      return
    }
    const place = (): void => {
      setUnderlineStyle(
        buildFooterFlyoutStyle(
          underlineTriggerRef.current,
          underlineFlyoutRef.current,
          SWATCH_FLYOUT_FALLBACK
        )
      )
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [underlineOpen])

  useEffect(() => {
    if (!selectedEvent) {
      setHighlightOpen(false)
      setUnderlineOpen(false)
    }
  }, [selectedEvent])

  const submitTitle = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const next = title.trim()
    if (!canEdit || !next || saving) return
    setSaving(true)
    try {
      onCreate(next, draftCalendarId, draftTagIds, draftLinks)
      setTitle('')
      setDraftTagIds([])
      setDraftLinks([])
      setSelectedEvent(null)
    } finally {
      setSaving(false)
    }
  }

  const handleCalendarChange = (calendarId: string): void => {
    if (selectedEvent && selectedEvent.calendarId !== HOLIDAYS_KR_CALENDAR_ID) {
      onEventCalendarChange?.(selectedEvent, calendarId)
      return
    }
    setDraftCalendarId(calendarId)
  }

  const handleTagChange = (tagIds: string[]): void => {
    const next = normalizeTagIds(tagIds)
    if (selectedEvent && selectedEvent.calendarId !== HOLIDAYS_KR_CALENDAR_ID) {
      onEventTagChange?.(selectedEvent, next)
      return
    }
    setDraftTagIds(next)
  }

  const handleLinksChange = (links: EventLink[]): void => {
    const normalized = normalizeEventLinksArray(links)
    if (selectedEvent && selectedEvent.calendarId !== HOLIDAYS_KR_CALENDAR_ID) {
      onEventLinkChange?.(selectedEvent, normalized)
      return
    }
    setDraftLinks(normalized)
  }

  const insertEmoji = (emoji: string): void => {
    const el = inputRef.current
    const { nextValue, nextPos } = insertTextAtCursor(el, title, emoji)
    setTitle(nextValue)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(nextPos, nextPos)
    })
  }

  return (
    <>
      {!isFloating ? (
        <div
          className="day-quick-edit-backdrop interaction-ui"
          role="presentation"
          onMouseEnter={() => setIgnoreMouseEvents(false)}
          onMouseLeave={() => setIgnoreMouseEvents(true, { forwardToOverlay: true })}
        />
      ) : null}
      <InteractionUI
        ref={panelRef}
        captureOnHover={!isFloating}
        className={`day-quick-edit day-quick-edit--event fixed flex flex-col overflow-hidden rounded-xl bg-gcal-surface${isFloating ? '' : ' shadow-g-lg'}`}
        style={{ ...style, ...densityCssVars, zIndex }}
        role="dialog"
        aria-label={`${formatDayHeaderTitle(date)} 빠른 편집`}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => {
          e.stopPropagation()
          onRaise?.()
          const target = e.target as HTMLElement | null
          if (!target?.closest('.day-quick-edit-item-title')) {
            onDismissEventDetail?.()
          }
        }}
      >
        <header className="day-quick-edit-header">
          <h2 className="day-quick-edit-title">
            <span>{headerTitleParts.solar}</span>
            {headerTitleParts.lunarLabel ? (
              <span className="day-quick-edit-title-lunar">
                {' '}
                (음 {headerTitleParts.lunarLabel})
              </span>
            ) : null}
            {headerHighlightColors.length > 0 ? (
              <span className="day-quick-edit-title-stars" aria-hidden>
                {headerHighlightColors.map((color, index) => (
                  <svg
                    key={`${color}-${index}`}
                    className="day-highlight-star"
                    viewBox="0 0 24 24"
                    focusable="false"
                    style={{ color }}
                  >
                    <path
                      d="M12 2.6l2.7 5.48 6.05.88-4.38 4.27 1.03 6.02L12 16.4l-5.4 2.85 1.03-6.02-4.38-4.27 6.05-.88L12 2.6z"
                      fill="currentColor"
                    />
                  </svg>
                ))}
              </span>
            ) : null}
          </h2>
          <button type="button" className="day-quick-edit-close" onClick={onClose} aria-label="닫기">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
              <path
                fill="currentColor"
                d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
              />
            </svg>
          </button>
        </header>

        <div className="day-quick-edit-body">
          <form
            className="day-quick-edit-create flex items-center gap-1.5"
            onSubmit={(e) => void submitTitle(e)}
            onMouseDown={(e) => {
              if (!canEdit || saving) return
              const target = e.target as Element
              // Emoji/calendar/shape triggers & panels manage their own focus — don't steal it mid-click.
              if (target.closest?.('.emoji-picker-root')) return
              if (target.closest?.('.quick-edit-calendar-root')) return
              if (target.closest?.('.quick-edit-tag-root')) return
              if (target.closest?.('.marker-shape-picker-root')) return
              if (e.target === inputRef.current) return
              e.preventDefault()
              inputRef.current?.focus({ preventScroll: true })
            }}
          >
            <EventMarkerShapeButton
              value={selectedEvent?.markerShape}
              color={
                selectedEvent
                  ? (calendars.find((c) => c.id === selectedEvent.calendarId)?.color ??
                    selectedEvent.color ??
                    '#1a73e8')
                  : '#1a73e8'
              }
              disabled={
                !canEdit
                || !selectedEvent
                || selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID
              }
              onChange={(shapeId) => {
                if (selectedEvent) onEventMarkerShapeChange?.(selectedEvent, shapeId)
              }}
            />
            <EmojiPickerButton
              title="이모지 추가"
              disabled={!canEdit || saving}
              flyoutAnchor="quick-edit-input-row"
              onSelect={insertEmoji}
            />
            <QuickEditCalendarButton
              calendars={calendars}
              value={activeCalendarId}
              disabled={
                !canEdit
                || saving
                || Boolean(selectedEvent && selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID)
              }
              onChange={handleCalendarChange}
            />
            <QuickEditTagButton
              tags={tags}
              value={activeTagIds}
              disabled={
                !canEdit
                || saving
                || Boolean(selectedEvent && selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID)
              }
              onChange={handleTagChange}
            />
            <input
              ref={inputRef}
              type="text"
              className="day-quick-edit-input"
              placeholder={canEdit ? '일정 추가 (종일)' : '로그인 후 추가할 수 있습니다'}
              value={title}
              disabled={!canEdit || saving}
              onChange={(e) => setTitle(e.target.value)}
              onFocus={() => setSelectedEvent(null)}
            />
          </form>

          <ul
            className="day-quick-edit-list settings-scroll"
            role="listbox"
            aria-label="이 날의 일정"
            onMouseDown={(e) => {
              // Empty list area below items — clear the selected row highlight / footer target.
              if (e.target === e.currentTarget) {
                setSelectedEvent(null)
              }
            }}
          >
            {dayEvents.length === 0 ? (
              <li className="day-quick-edit-empty">등록된 일정이 없습니다</li>
            ) : (
              dayEvents.map((item) => {
                const isHoliday = item.calendarId === HOLIDAYS_KR_CALENDAR_ID
                const canDrag = canEdit && Boolean(onReorderEvents) && !isHoliday
                const completed = Boolean(item.completed)
                const cal = calendars.find((c) => c.id === item.calendarId)
                const eventHighlight = item.color?.trim() || null
                const eventUnderline = item.underlineColor?.trim() || null
                const accent =
                  completed && !eventHighlight
                    ? '#9aa0a6'
                    : eventHighlight || cal?.color || '#f6bf26'
                const barTheme = eventHighlight ? getCalendarTheme(eventHighlight) : null
                const seriesId = getSeriesId(item) || item.id
                const selectedId = selectedEvent
                  ? getSeriesId(selectedEvent) || selectedEvent.id
                  : null
                const isSelected = Boolean(selectedId && seriesId === selectedId)
                const isDragging = dragSeriesId === seriesId
                const isDropTarget = Boolean(
                  canDrag && dropSeriesId === seriesId && dragSeriesId && dragSeriesId !== seriesId
                )
                const hasLinkOrAttach =
                  getEventLinks(item).length > 0 ||
                  (Array.isArray(item.attachments) && item.attachments.length > 0)
                return (
                  <li
                    key={`${seriesId}-${resolvedDayKey}`}
                    className={`day-quick-edit-item${isDragging ? ' is-dragging' : ''}${
                      isDropTarget ? ' is-drop-target' : ''
                    }`}
                  >
                    <div
                      className={`day-quick-edit-row${completed ? ' is-completed' : ''}${
                        completed && completedShowStrikethrough ? ' is-completed-strike' : ''
                      }${isSelected ? ' is-selected' : ''}${canDrag ? ' is-draggable' : ''}${
                        eventHighlight ? ' has-event-highlight' : ''
                      }${eventUnderline ? ' has-event-underline' : ''}`}
                      style={
                        {
                          ...(barTheme
                            ? {
                                backgroundColor: barTheme.bg,
                                ...(completed ? null : { color: barTheme.text })
                              }
                            : null),
                          ...(eventUnderline
                            ? { '--event-underline': eventUnderline }
                            : null)
                        } as CSSProperties
                      }
                      role="option"
                      data-series-id={seriesId}
                      aria-selected={isSelected}
                      tabIndex={0}
                      title={item.title}
                      draggable={canDrag}
                      onClick={() => {
                        if (rowDragMovedRef.current || suppressEventClickRef.current) {
                          rowDragMovedRef.current = false
                          suppressEventClickRef.current = false
                          return
                        }
                        setSelectedEvent(item)
                        onDismissEventDetail?.()
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement | null)?.closest?.('.day-quick-edit-check')) {
                          return
                        }
                        e.preventDefault()
                        suppressEventClickRef.current = true
                        setSelectedEvent(item)
                        if (isHoliday) return
                        onEditEvent?.(item)
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter' && e.key !== ' ') return
                        e.preventDefault()
                        setSelectedEvent(item)
                        onDismissEventDetail?.()
                        if (e.key === 'Enter' && !isHoliday) onEditEvent?.(item)
                      }}
                      onDragStart={(e) => {
                        if (!canDrag) return
                        rowDragMovedRef.current = true
                        suppressEventClickRef.current = true
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', seriesId)
                        setDragSeriesId(seriesId)
                        setSelectedEvent(item)
                      }}
                      onDragEnd={() => {
                        setDragSeriesId(null)
                        setDropSeriesId(null)
                        // Keep suppress through the synthetic click that follows dragend.
                        window.setTimeout(() => {
                          rowDragMovedRef.current = false
                          suppressEventClickRef.current = false
                        }, 0)
                      }}
                      onDragOver={(e) => {
                        if (!canDrag || !dragSeriesId || dragSeriesId === seriesId) return
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        if (dropSeriesId !== seriesId) setDropSeriesId(seriesId)
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                          setDropSeriesId((current) => (current === seriesId ? null : current))
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        const fromId = e.dataTransfer.getData('text/plain') || dragSeriesId
                        setDragSeriesId(null)
                        setDropSeriesId(null)
                        if (fromId) reorderMovable(fromId, seriesId)
                      }}
                    >
                      {/* Checkbox alone toggles complete; rest of row selects. */}
                      <input
                        type="checkbox"
                        className="day-quick-edit-check"
                        checked={completed}
                        disabled={!canEdit || isHoliday}
                        aria-label="일정 완료"
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          if (isHoliday) return
                          setSelectedEvent(item)
                          onToggleCompleted(item, e.target.checked)
                        }}
                      />
                      <span className="day-quick-edit-row-marks">
                        <EventAccentGlyph
                          shapeId={item.markerShape}
                          color={accent}
                          variant="dot"
                          className="shrink-0"
                          title={cal?.name}
                        />
                      </span>
                      <span className="day-quick-edit-item-main">
                        <span className="day-quick-edit-item-flow">
                          <EventTagIcons event={item} tags={tags} />
                          <span className="day-quick-edit-item-title">{item.title}</span>
                          {hasLinkOrAttach ? (
                            <span className="day-quick-edit-trailing">
                              <EventLinkIcon event={item} />
                              <EventAttachIcon event={item} />
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </div>
                  </li>
                )
              })
            )}
          </ul>
        </div>

        <footer className="day-quick-edit-footer">
          <div className="day-quick-edit-footer-left">
            {onEventHighlightChange ? (
              <button
                ref={highlightTriggerRef}
                type="button"
                className={`day-quick-edit-highlight-trigger${
                  displayEventHighlight ? ' has-highlight' : ''
                }`}
                title={
                  selectedEvent
                    ? '일정 강조 — 일정 바 색 · 날짜 옆 별'
                    : '일정을 선택한 뒤 강조할 수 있어요'
                }
                aria-label="일정 강조"
                aria-expanded={highlightOpen}
                disabled={!canEditEventHighlight}
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  if (!canEditEventHighlight) return
                  setUnderlineOpen(false)
                  setHighlightOpen((open) => !open)
                }}
              >
                <span className="day-quick-edit-highlight-icon" aria-hidden>
                  <svg viewBox="0 0 24 24" width="18" height="18">
                    <path
                      d="M12 2.6l2.7 5.48 6.05.88-4.38 4.27 1.03 6.02L12 16.4l-5.4 2.85 1.03-6.02-4.38-4.27 6.05-.88L12 2.6z"
                      fill={displayEventHighlight ?? 'currentColor'}
                    />
                  </svg>
                </span>
              </button>
            ) : null}
            {onEventUnderlineChange ? (
              <button
                ref={underlineTriggerRef}
                type="button"
                className={`day-quick-edit-underline-trigger${
                  displayEventUnderline ? ' has-underline' : ''
                }`}
                style={
                  displayEventUnderline
                    ? ({ '--event-underline': displayEventUnderline } as CSSProperties)
                    : undefined
                }
                title={
                  selectedEvent
                    ? '일정 밑줄 — 물결선'
                    : '일정을 선택한 뒤 밑줄을 넣을 수 있어요'
                }
                aria-label="일정 밑줄"
                aria-expanded={underlineOpen}
                disabled={!canEditEventUnderline}
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  if (!canEditEventUnderline) return
                  setHighlightOpen(false)
                  setUnderlineOpen((open) => !open)
                }}
              >
                <svg
                  className="day-quick-edit-underline-icon"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  aria-hidden
                >
                  <path
                    d="M3 16c2-2.5 4-2.5 6 0s4 2.5 6 0 4-2.5 6 0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            ) : null}
            <EventLinkButton
              links={linkList}
              onChange={handleLinksChange}
              disabled={
                !canEdit
                || Boolean(selectedEvent && selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID)
              }
            />
            <EventAttachButton
              count={Array.isArray(selectedEvent?.attachments) ? selectedEvent.attachments.length : 0}
              disabled={
                !canEdit
                || !selectedEvent
                || selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID
              }
              title="파일 첨부"
              onClick={() => {
                if (selectedEvent) void onAttachFiles?.(selectedEvent)
              }}
            />
            {(() => {
              const movable = dayEvents.filter(
                (event) => event.calendarId !== HOLIDAYS_KR_CALENDAR_ID
              )
              const selectedSid = selectedEvent
                ? getSeriesId(selectedEvent) || selectedEvent.id
                : null
              const selectedIndex = selectedSid
                ? movable.findIndex((event) => (getSeriesId(event) || event.id) === selectedSid)
                : -1
              const canReorder =
                canEdit &&
                Boolean(onReorderEvents) &&
                Boolean(selectedEvent) &&
                selectedEvent?.calendarId !== HOLIDAYS_KR_CALENDAR_ID &&
                selectedIndex >= 0
              return (
                <div className="day-quick-edit-action-group" role="group" aria-label="일정 순서 조정">
                  <button
                    type="button"
                    className="day-quick-edit-edit"
                    title="위로 이동"
                    aria-label="위로 이동"
                    disabled={!canReorder || selectedIndex <= 0}
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      moveSelectedBy(-1)
                    }}
                  >
                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                      <path fill="currentColor" d="M12 5.5 20 18H4z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="day-quick-edit-edit"
                    title="아래로 이동"
                    aria-label="아래로 이동"
                    disabled={!canReorder || selectedIndex >= movable.length - 1}
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      moveSelectedBy(1)
                    }}
                  >
                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                      <path fill="currentColor" d="M12 18.5 4 6h16z" />
                    </svg>
                  </button>
                </div>
              )
            })()}
            <div className="day-quick-edit-action-group" role="group" aria-label="날짜 변경 및 삭제">
            {[-1, 1].map((deltaDays) => {
              const label = deltaDays < 0 ? '-1D' : '+1D'
              const disabled =
                !canEdit ||
                !selectedEvent ||
                selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID ||
                !onShiftEvent
              return (
                <button
                  key={deltaDays}
                  type="button"
                  className="day-quick-edit-edit text-[9px] font-bold tabular-nums"
                  title={deltaDays < 0 ? '1일 전으로 이동' : '1일 후로 이동'}
                  aria-label={deltaDays < 0 ? '1일 전으로 이동' : '1일 후로 이동'}
                  disabled={disabled}
                  onClick={() => {
                    if (!selectedEvent || disabled) return
                    void onShiftEvent(selectedEvent, deltaDays)
                  }}
                >
                  {label}
                </button>
              )
            })}
            {(() => {
              const copyDisabled =
                !canEdit ||
                !selectedEvent ||
                selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID ||
                !onCopyEvent ||
                copyBusy
              return (
                <button
                  ref={copyTriggerRef}
                  type="button"
                  className="day-quick-edit-edit"
                  title="다른 날짜로 복사 또는 이동"
                  aria-label="다른 날짜로 복사 또는 이동"
                  aria-expanded={copyFlyoutOpen}
                  disabled={copyDisabled}
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    if (copyDisabled) return
                    setCopyFlyoutOpen((open) => !open)
                  }}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                    <path
                      fill="currentColor"
                      d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"
                    />
                  </svg>
                </button>
              )
            })()}
            {onDeleteEvent ? (
              <button
                type="button"
                className="day-quick-edit-edit"
                title={
                  selectedEvent && selectedEvent.calendarId !== HOLIDAYS_KR_CALENDAR_ID
                    ? '선택한 일정 삭제'
                    : '선택한 일정 삭제 (일정 선택 필요)'
                }
                aria-label="선택한 일정 삭제"
                disabled={
                  !canEdit ||
                  deletingEvent ||
                  !selectedEvent ||
                  selectedEvent.calendarId === HOLIDAYS_KR_CALENDAR_ID
                }
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  handleDeleteSelected()
                }}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                  <path
                    fill="currentColor"
                    d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"
                  />
                </svg>
              </button>
            ) : null}
            </div>
          </div>
        </footer>
      </InteractionUI>

      <EventCopyDateFlyout
        open={copyFlyoutOpen && Boolean(selectedEvent)}
        eventTitle={selectedEvent?.title ?? ''}
        defaultDate={shiftDateKey(dateKey, 1)}
        anchorRef={copyTriggerRef}
        busy={copyBusy}
        busyMode={copyBusyMode}
        onClose={() => {
          if (!copyBusy) setCopyFlyoutOpen(false)
        }}
        onCopy={async (targetDate) => {
          if (!selectedEvent || !onCopyEvent || copyBusy) return
          setCopyBusyMode('copy')
          setCopyBusy(true)
          try {
            await onCopyEvent(selectedEvent, targetDate)
            setCopyFlyoutOpen(false)
          } finally {
            setCopyBusy(false)
            setCopyBusyMode(null)
          }
        }}
        onMove={
          onShiftEvent
            ? async (targetDate) => {
                if (!selectedEvent || copyBusy) return
                const deltaDays = dateKeyDeltaDays(dateKey, targetDate)
                if (!deltaDays) {
                  setCopyFlyoutOpen(false)
                  return
                }
                setCopyBusyMode('move')
                setCopyBusy(true)
                try {
                  await onShiftEvent(selectedEvent, deltaDays)
                  setCopyFlyoutOpen(false)
                } finally {
                  setCopyBusy(false)
                  setCopyBusyMode(null)
                }
              }
            : undefined
        }
      />

      {highlightOpen && canEditEventHighlight && selectedEvent && onEventHighlightChange
        ? createPortal(
            <InteractionUI
              ref={highlightFlyoutRef}
              className="day-quick-edit-highlight-flyout"
              style={highlightStyle ?? { position: 'fixed', visibility: 'hidden', zIndex: 80 }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <DayHighlightPalette
                compact
                label="일정 강조"
                clearLabel="일정 강조 지우기"
                value={displayEventHighlight}
                onChange={(color) => onEventHighlightChange(selectedEvent, color)}
                onRequestClose={() => setHighlightOpen(false)}
              />
            </InteractionUI>,
            document.body
          )
        : null}

      {underlineOpen && canEditEventUnderline && selectedEvent && onEventUnderlineChange
        ? createPortal(
            <InteractionUI
              ref={underlineFlyoutRef}
              className="day-quick-edit-underline-flyout day-quick-edit-highlight-flyout"
              style={underlineStyle ?? { position: 'fixed', visibility: 'hidden', zIndex: 80 }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <DayHighlightPalette
                compact
                label="일정 밑줄"
                clearLabel="일정 밑줄 지우기"
                value={displayEventUnderline}
                onChange={(color) => onEventUnderlineChange(selectedEvent, color)}
                onRequestClose={() => setUnderlineOpen(false)}
              />
            </InteractionUI>,
            document.body
          )
        : null}
    </>
  )
}

export default DayQuickEditPopover
