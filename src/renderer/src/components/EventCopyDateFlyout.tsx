import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { clampFixedPosition, getShellContentBounds } from '../lib/popoverPosition'
import { setIgnoreMouseEvents } from '../lib/mouseBridge'
import { blockPanelOutsideClose } from '../lib/recurrenceComplete'
import { shiftDateKey } from '../lib/shiftEventDates'
import DateInput from './DateInput'
import { InteractionUI } from './InteractionUI'

const FLYOUT_WIDTH = 280
const FLYOUT_PADDING = 5
const ANCHOR_GAP = 6

export type EventCopyDateFlyoutProps = {
  open: boolean
  eventTitle: string
  /** Default target date (usually occurrence + 1 day). */
  defaultDate: string
  anchorRef: RefObject<HTMLElement | null>
  busy?: boolean
  /** Which action is in flight — drives button labels. */
  busyMode?: 'copy' | 'move' | null
  onClose: () => void
  onCopy: (targetDate: string) => void | Promise<void>
  onMove?: (targetDate: string) => void | Promise<void>
}

/** Small date picker to copy or move an event onto another day. */
export function EventCopyDateFlyout({
  open,
  eventTitle,
  defaultDate,
  anchorRef,
  busy = false,
  busyMode = null,
  onClose,
  onCopy,
  onMove
}: EventCopyDateFlyoutProps): ReactElement | null {
  const panelRef = useRef<HTMLDivElement>(null)
  const subjectId = useId()
  const [date, setDate] = useState(defaultDate)
  const [style, setStyle] = useState<CSSProperties | null>(null)

  useEffect(() => {
    if (!open) return
    setDate(defaultDate || shiftDateKey(new Date().toISOString().slice(0, 10), 1))
  }, [open, defaultDate])

  useLayoutEffect(() => {
    if (!open) {
      setStyle(null)
      return
    }
    const panel = panelRef.current
    if (!panel) return
    const place = (): void => {
      const bounds = getShellContentBounds()
      const anchor = anchorRef.current?.getBoundingClientRect()
      const height = panel.scrollHeight + (panel.offsetHeight - panel.clientHeight)
      const below = (anchor?.bottom ?? bounds.top) + ANCHOR_GAP
      const top =
        anchor && below + height > bounds.top + bounds.height - FLYOUT_PADDING
          ? anchor.top - ANCHOR_GAP - height
          : below
      const clamped = clampFixedPosition({
        left: anchor?.left ?? bounds.left,
        top,
        width: FLYOUT_WIDTH,
        height,
        padding: FLYOUT_PADDING
      })
      setStyle({
        position: 'fixed',
        left: clamped.left,
        top: clamped.top,
        width: clamped.width,
        maxHeight: Math.max(0, bounds.height - FLYOUT_PADDING * 2),
        zIndex: 120
      })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    const shell = panel.closest('.neo-cal-shell') ?? document.querySelector('.neo-cal-shell')
    if (shell) observer.observe(shell)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [open, anchorRef])

  // Native <input type="date"> showPicker() paints outside the floating panel
  // footprint — keep main from treating those clicks as outside-dismiss.
  useEffect(() => {
    if (!open) return undefined
    const hold = (): void => blockPanelOutsideClose(500)
    hold()
    const id = window.setInterval(hold, 300)
    return () => window.clearInterval(id)
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    const onPointer = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target)) return
      if (anchorRef.current?.contains(target)) return
      // Chromium date picker UI is not in the page DOM while open.
      const active = document.activeElement
      if (
        active instanceof HTMLInputElement &&
        active.type === 'date' &&
        panelRef.current?.contains(active)
      ) {
        return
      }
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onPointer, true)
    }
  }, [open, onClose, anchorRef])

  if (!open) return null

  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(date)
  const canAct = !busy && dateOk
  const subject = eventTitle.trim() || '제목 없음'

  return createPortal(
    <InteractionUI
      ref={panelRef}
      className="event-copy-date-flyout interaction-ui"
      style={style ?? { position: 'fixed', visibility: 'hidden', width: FLYOUT_WIDTH }}
      role="dialog"
      aria-label="다른 날짜로 복사 또는 이동"
      aria-describedby={subjectId}
      onMouseDown={(event) => {
        event.stopPropagation()
        setIgnoreMouseEvents(false)
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <div>
        <p className="event-copy-date-flyout-title">복사·이동할 날짜</p>
        <p id={subjectId} className="event-copy-date-flyout-subject" title={subject}>{subject}</p>
      </div>
      <DateInput
        value={date}
        onChange={setDate}
        aria-label="복사 또는 이동 대상 날짜"
        disabled={busy}
      />
      <div className="event-copy-date-flyout-actions">
        <button
          type="button"
          className="event-copy-date-flyout-cancel"
          disabled={busy}
          onClick={onClose}
        >
          취소
        </button>
        <button
          type="button"
          className="event-copy-date-flyout-confirm"
          disabled={!canAct}
          onClick={() => {
            void onCopy(date)
          }}
        >
          {busy && busyMode === 'copy' ? '복사 중…' : '복사'}
        </button>
        {onMove ? (
          <button
            type="button"
            className="event-copy-date-flyout-move"
            disabled={!canAct}
            onClick={() => {
              void onMove(date)
            }}
          >
            {busy && busyMode === 'move' ? '이동 중…' : '이동'}
          </button>
        ) : null}
      </div>
    </InteractionUI>,
    document.body
  )
}

export default EventCopyDateFlyout
