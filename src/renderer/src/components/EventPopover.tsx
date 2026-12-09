import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type RefObject
} from 'react'
import { useAppDialog } from './AppDialogProvider'
import { EventCopyDateFlyout } from './EventCopyDateFlyout'
import { EventDetailCalendarName, EventDetailContent } from './EventDetailContent'
import { dateKeyDeltaDays, shiftDateKey } from '../lib/shiftEventDates'
import {
  getAnchoredPopoverPosition,
  getCenteredPanelStyle,
  resolvePopoverAnchor,
  useAnchoredPopoverStyle
} from '../lib/popoverPosition'
import { setIgnoreMouseEvents } from '../lib/mouseBridge'
import type { CalendarEvent, CalendarRecord, TagRecord } from '../../../shared/calendarTypes'
import {
  EVENT_DETAIL_PANEL_HEIGHT,
  EVENT_DETAIL_PANEL_WIDTH
} from '../../../shared/panelWindows'
import type { AnchorRect } from './DayQuickEditPopover'

const toolbarBtnClass =
  'inline-flex h-[34px] w-[34px] cursor-pointer items-center justify-center rounded-full border border-gcal-blue/25 bg-gcal-blue-soft/80 text-gcal-blue transition-colors hover:border-gcal-blue hover:bg-gcal-blue hover:text-white'
const shiftBtnClass = `${toolbarBtnClass} shrink-0 text-[10px] font-semibold tabular-nums leading-none disabled:cursor-wait disabled:opacity-50`

export type EventPopoverAnchor = AnchorRect | { x: number; y: number } | null

export type EventDetailPointer = {
  x: number
  y: number
  screenX?: number
  screenY?: number
}

export type EventPopoverProps = {
  event: CalendarEvent
  calendar?: CalendarRecord | null
  tags?: TagRecord[]
  dayKey?: string
  anchorRect: EventPopoverAnchor
  surface?: 'inline' | 'floating'
  canEdit?: boolean
  onClose: () => void
  onEdit: (event: CalendarEvent, pointer?: EventDetailPointer) => void
  onDelete: (event: CalendarEvent) => void
  onToggleCompleted?: (event: CalendarEvent, completed: boolean) => void
  onShiftDate?: (event: CalendarEvent, deltaDays: number) => void
  shifting?: boolean
  /** Copy this occurrence onto another date (single instance). */
  onCopyToDate?: (event: CalendarEvent, targetDateKey: string) => void | Promise<void>
  copying?: boolean
  /** Inline stack base z-index (wrapper); shell uses +1. Default 70. */
  zIndex?: number
  /** Raise this panel above sibling overlays (e.g. quick edit). */
  onRaise?: () => void
}

export function EventPopover({
  event,
  calendar,
  tags = [],
  dayKey,
  anchorRect,
  surface = 'inline',
  canEdit = false,
  onClose,
  onEdit,
  onDelete,
  onToggleCompleted,
  onShiftDate,
  shifting = false,
  onCopyToDate,
  copying = false,
  zIndex = 70,
  onRaise
}: EventPopoverProps): ReactElement | null {
  const isFloating = surface === 'floating'
  const { confirm } = useAppDialog()
  const shellZIndex = zIndex + 1
  const [copyFlyoutOpen, setCopyFlyoutOpen] = useState(false)
  const [flyoutBusy, setFlyoutBusy] = useState(false)
  const [flyoutBusyMode, setFlyoutBusyMode] = useState<'copy' | 'move' | null>(null)
  const copyTriggerRef = useRef<HTMLButtonElement>(null)
  const popoverOptions = {
    width: EVENT_DETAIL_PANEL_WIDTH,
    estimatedHeight: EVENT_DETAIL_PANEL_HEIGHT,
    padding: 12
  }
  const resolvedAnchor = resolvePopoverAnchor(anchorRect)
  const { ref, style: anchoredStyle } = useAnchoredPopoverStyle(anchorRect, popoverOptions)

  useEffect(() => {
    if (!event || isFloating) return undefined
    const handlePointerDown = (e: MouseEvent): void => {
      const target = e.target
      if (!(target instanceof Node)) return
      const panel = ref.current as HTMLElement | null
      if (panel?.contains(target)) return
      if (target instanceof Element && target.closest('.day-events-popover')) return
      if (target instanceof Element && target.closest('.app-dialog-root')) return
      if (target instanceof Element && target.closest('.recurrence-scope-shell')) return
      if (target instanceof Element && target.closest('.day-quick-edit')) return
      // Portaled copy-date flyout (and its native date picker) live outside the shell.
      if (target instanceof Element && target.closest('.event-copy-date-flyout')) return
      // Keep detail open while the copy flyout is up; the flyout dismisses itself.
      if (copyFlyoutOpen) return
      // Keep detail open while browsing search results (search stays open too).
      if (target instanceof Element && target.closest('.search-panel-shell')) return
      onClose()
    }
    document.addEventListener('mousedown', handlePointerDown, true)
    return () => document.removeEventListener('mousedown', handlePointerDown, true)
  }, [event, isFloating, onClose, ref, copyFlyoutOpen])

  if (!event) return null

  const completed = Boolean(event.completed)

  const handleDeleteClick = (): void => {
    void (async () => {
      // Same copy as EventEditor. AppDialog uses z-[100] so it paints above this shell (z-71).
      const ok = await confirm('이 일정을 정말 삭제하시겠습니까?', {
        variant: 'danger',
        confirmLabel: '삭제'
      })
      if (!ok) return
      onDelete(event)
    })()
  }

  const panelStyle = isFloating
    ? ({ top: 0, left: 0, width: '100%', height: '100%' } as CSSProperties)
    : resolvedAnchor
      ? (anchoredStyle ??
        getAnchoredPopoverPosition(resolvedAnchor.rect, {
          ...popoverOptions,
          anchorMode: resolvedAnchor.mode
        }))
      : getCenteredPanelStyle({ padding: 16, maxWidth: EVENT_DETAIL_PANEL_WIDTH })

  const emitEdit = (nativeEvent?: {
    clientX: number
    clientY: number
    screenX: number
    screenY: number
  }): void => {
    onEdit(
      event,
      nativeEvent
        ? {
            x: nativeEvent.clientX,
            y: nativeEvent.clientY,
            screenX: nativeEvent.screenX,
            screenY: nativeEvent.screenY
          }
        : undefined
    )
  }

  return (
    <div
      className={
        isFloating
          ? 'h-full w-full'
          : anchorRect
            ? 'pointer-events-none fixed inset-0'
            : 'pointer-events-none fixed inset-0 flex items-center justify-center overflow-y-auto p-4'
      }
      style={isFloating ? undefined : { zIndex }}
      role="presentation"
    >
      <div
        ref={ref as RefObject<HTMLDivElement | null>}
        className={`interaction-ui event-detail-shell ${isFloating || resolvedAnchor ? 'fixed' : 'relative'} pointer-events-auto flex max-w-full flex-col overflow-hidden rounded-xl bg-gcal-surface${isFloating ? '' : ' shadow-g-lg'} ${isFloating ? 'h-full w-full max-w-none' : ''}`}
        style={
          isFloating
            ? (panelStyle as CSSProperties)
            : ({
                ...(panelStyle as CSSProperties),
                width: EVENT_DETAIL_PANEL_WIDTH,
                height: EVENT_DETAIL_PANEL_HEIGHT,
                maxHeight: EVENT_DETAIL_PANEL_HEIGHT,
                zIndex: shellZIndex
              } as CSSProperties)
        }
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => {
          e.stopPropagation()
          onRaise?.()
        }}
        onMouseEnter={isFloating ? undefined : () => setIgnoreMouseEvents(false)}
        onMouseLeave={
          isFloating ? undefined : () => setIgnoreMouseEvents(true, { forwardToOverlay: true })
        }
        role="dialog"
        aria-label="일정 상세"
      >
        <div className="event-detail-header flex shrink-0 items-center justify-between gap-2 pl-5 pr-3 pt-2 pb-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <label
              className="inline-flex h-[34px] shrink-0 cursor-pointer items-center"
              title={completed ? '완료 해제' : '완료로 표시'}
            >
              <input
                type="checkbox"
                className="event-popover-check"
                checked={completed}
                disabled={!canEdit}
                aria-label={completed ? '완료 해제' : '완료로 표시'}
                onChange={(e) => {
                  if (!canEdit) return
                  void onToggleCompleted?.(event, e.target.checked)
                }}
              />
            </label>
            <EventDetailCalendarName calendar={calendar} color={calendar?.color ?? event.color} />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {canEdit ? (
              <>
                {onShiftDate ? (
                  <>
                    <button
                      type="button"
                      className={shiftBtnClass}
                      onClick={() => onShiftDate(event, -1)}
                      aria-label="1일 전으로 이동"
                      title="1일 전으로 이동"
                      disabled={shifting}
                    >
                      -1D
                    </button>
                    <button
                      type="button"
                      className={shiftBtnClass}
                      onClick={() => onShiftDate(event, 1)}
                      aria-label="1일 후로 이동"
                      title="1일 후로 이동"
                      disabled={shifting}
                    >
                      +1D
                    </button>
                  </>
                ) : null}
                {onCopyToDate ? (
                  <button
                    ref={copyTriggerRef}
                    type="button"
                    className={toolbarBtnClass}
                    onClick={() => setCopyFlyoutOpen((open) => !open)}
                    aria-label="다른 날짜로 복사 또는 이동"
                    title="다른 날짜로 복사 또는 이동"
                    aria-expanded={copyFlyoutOpen}
                    disabled={copying || shifting}
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                      <path
                        fill="currentColor"
                        d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"
                      />
                    </svg>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={toolbarBtnClass}
                  onClick={(e) => emitEdit(e.nativeEvent)}
                  aria-label="수정"
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1.003 1.003 0 0 0 0-1.42l-2.34-2.34a1.003 1.003 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.84-1.82z"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  className={toolbarBtnClass}
                  onClick={handleDeleteClick}
                  aria-label="삭제"
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"
                    />
                  </svg>
                </button>
              </>
            ) : null}
            <button type="button" className={toolbarBtnClass} onClick={onClose} aria-label="닫기">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
                />
              </svg>
            </button>
          </div>
        </div>

        <div
          className={`event-detail-scroll settings-scroll min-h-0 flex-1 overflow-y-auto px-5 pt-1${isFloating ? ' pb-4' : ' pb-5'}`}
        >
          <EventDetailContent
            event={event}
            calendar={calendar}
            dayKey={dayKey}
            tags={tags}
            onTitleDoubleClick={canEdit ? () => emitEdit() : undefined}
          />
        </div>
      </div>

      {onCopyToDate ? (
        <EventCopyDateFlyout
          open={copyFlyoutOpen}
          eventTitle={event.title}
          defaultDate={shiftDateKey(dayKey || event.startDate, 1)}
          anchorRef={copyTriggerRef}
          busy={copying || shifting || flyoutBusy}
          busyMode={flyoutBusyMode}
          onClose={() => {
            if (!copying && !shifting && !flyoutBusy) setCopyFlyoutOpen(false)
          }}
          onCopy={async (targetDate) => {
            if (copying || shifting || flyoutBusy) return
            setFlyoutBusyMode('copy')
            setFlyoutBusy(true)
            try {
              await onCopyToDate(event, targetDate)
              setCopyFlyoutOpen(false)
            } finally {
              setFlyoutBusy(false)
              setFlyoutBusyMode(null)
            }
          }}
          onMove={
            onShiftDate
              ? async (targetDate) => {
                  if (copying || shifting || flyoutBusy) return
                  const baseDate = dayKey || event.startDate
                  const deltaDays = dateKeyDeltaDays(baseDate, targetDate)
                  if (!deltaDays) {
                    setCopyFlyoutOpen(false)
                    return
                  }
                  setFlyoutBusyMode('move')
                  setFlyoutBusy(true)
                  try {
                    onShiftDate(event, deltaDays)
                    setCopyFlyoutOpen(false)
                  } finally {
                    setFlyoutBusy(false)
                    setFlyoutBusyMode(null)
                  }
                }
              : undefined
          }
        />
      ) : null}
    </div>
  )
}

export default EventPopover
