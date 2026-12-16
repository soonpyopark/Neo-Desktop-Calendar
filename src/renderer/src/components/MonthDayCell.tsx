import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactElement
} from 'react'
import { DayNumber } from './DayNumber'
import { EventAccentGlyph } from './EventAccentGlyph'
import { EventAttachIcon } from './EventAttachIcon'
import { EventLinkIcon } from './EventLinkIcon'
import { EventMoreButton } from './EventMoreButton'
import { EventTagIcons } from './EventTagIcons'
import { getCalendarTheme } from '../lib/colors'
import { getDayParts } from '../lib/lunar'
import { getEventLinks } from '../lib/eventLinks'
import { resolveDayVisibleEventLimit } from '../hooks/useMaxVisibleEvents'
import { getSeriesId } from '../../../shared/mdcExport/eventOccurrences.js'
import type { CalendarEvent, CalendarRecord, TagRecord } from '../../../shared/calendarTypes'

export type DayCellModel = {
  day: number
  dateKey: string
  inMonth: boolean
  isToday: boolean
  weekday: number
  date: Date
}

export type DaySegment = {
  event: CalendarEvent
  segment: 'single' | 'start' | 'middle' | 'end'
  lane: number
  label?: { time?: string; dayIndex?: number | null; title?: string } | null
  continuation?: boolean
}

export type MonthDayCellProps = {
  cell: DayCellModel
  segments: DaySegment[]
  calendarsById: Map<string, CalendarRecord>
  tags: TagRecord[]
  selected: boolean
  isKrHoliday: boolean
  eventCapacity: { maxAll: number; maxWithMore: number }
  wrapEventTitles: boolean
  eventsHidden?: boolean
  completedHidden?: boolean
  completedShowCheckMark?: boolean
  completedShowStrikethrough?: boolean
  canEdit?: boolean
  tall?: boolean
  /** Calendar-month padding is visually muted except in the four-week view. */
  dimOutsideMonth?: boolean
  /** WorkerW embedded: day dblclick via main-process bridge, not renderer. */
  desktopEmbedded?: boolean
  themeEpoch?: number
  onLoginRequired?: () => void
  onSelectDay: (dateKey: string) => void
  onDayQuickEdit: (date: Date, anchorRect: DOMRect) => void
}

function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/** Month/week day cell — select on click, open quick edit on double-click. */
export function MonthDayCell({
  cell,
  segments,
  calendarsById,
  tags,
  selected,
  isKrHoliday,
  eventCapacity,
  wrapEventTitles,
  eventsHidden = false,
  completedHidden = false,
  completedShowCheckMark = true,
  completedShowStrikethrough = true,
  canEdit = true,
  tall = false,
  dimOutsideMonth = true,
  desktopEmbedded = false,
  themeEpoch = 0,
  onLoginRequired,
  onSelectDay,
  onDayQuickEdit
}: MonthDayCellProps): ReactElement {
  const interactive = canEdit
  const gateEdit = (): boolean => {
    if (canEdit) return true
    onLoginRequired?.()
    return false
  }
  const dayKey = cell.dateKey

  const uiSegments = completedHidden
    ? segments.filter((segment) => !segment.event?.completed)
    : segments
  const wrapTitles = wrapEventTitles && !eventsHidden && uiSegments.length > 0
  // Wrapping can't fit more bars than the single-line layout. Limit how many we measure.
  const candidateCount = wrapTitles ? Math.min(uiSegments.length, eventCapacity.maxAll) : 0
  const eventListRef = useRef<HTMLDivElement>(null)
  const wrappedStackRef = useRef<HTMLDivElement>(null)
  const [wrappedVisibleCount, setWrappedVisibleCount] = useState(0)

  useLayoutEffect(() => {
    const list = eventListRef.current
    const stack = wrappedStackRef.current
    if (!wrapTitles || !list || !stack) return

    const measure = (): void => {
      const bottom = list.getBoundingClientRect().bottom
      const bars = Array.from(stack.children)
      const last = bars.at(-1)
      if (bars.length === uiSegments.length && last && last.getBoundingClientRect().bottom <= bottom) {
        setWrappedVisibleCount(bars.length)
        return
      }

      // The stack's bottom padding is the space reserved for the existing more button.
      const limit = bottom - (Number.parseFloat(getComputedStyle(stack).paddingBottom) || 0)
      const firstOverflow = bars.findIndex((bar) => bar.getBoundingClientRect().bottom > limit)
      setWrappedVisibleCount(firstOverflow < 0 ? bars.length : firstOverflow)
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    observer.observe(stack)
    for (const bar of stack.children) observer.observe(bar)
    return () => observer.disconnect()
  }, [wrapTitles, candidateCount, segments, uiSegments.length, completedHidden])

  const visibleCount = wrapTitles
    ? Math.min(wrappedVisibleCount, candidateCount)
    : resolveDayVisibleEventLimit(uiSegments, eventCapacity).visibleCount
  const hiddenEventCount = uiSegments.length - visibleCount
  const renderedSegments = eventsHidden
    ? []
    : uiSegments.slice(0, wrapTitles ? candidateCount : visibleCount)
  // One star per unique event that has 일정 강조 (event.color) on this day.
  const highlightColors: string[] = []
  if (!eventsHidden) {
    const seen = new Set<string>()
    for (const segment of uiSegments) {
      const color = segment.event.color?.trim()
      if (!color) continue
      const id = getSeriesId(segment.event) || segment.event.id
      if (seen.has(id)) continue
      seen.add(id)
      highlightColors.push(color)
    }
  }

  const weekdayClass = cell.weekday === 0 ? 'sunday' : cell.weekday === 6 ? 'saturday' : ''
  const { solar, lunar, lunarDay, solarTerm } = getDayParts(
    cell.date.getFullYear(),
    cell.date.getMonth() + 1,
    cell.day
  )

  const openQuickEditFromCell = (target: HTMLElement): void => {
    const cellEl = target.closest('.day-cell') as HTMLElement | null
    const rect = (cellEl ?? target).getBoundingClientRect()
    onDayQuickEdit(cell.date, rect)
  }

  const handleQuickEditFromControl = (event: MouseEvent<HTMLElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    if (!gateEdit()) return
    openQuickEditFromCell(event.currentTarget)
  }
  const handleCellDoubleClick = (event: MouseEvent<HTMLDivElement>): void => {
    if ((event.target as Element | null)?.closest?.('[data-shell-chrome]')) return
    if ((event.target as Element | null)?.closest?.('.event-bar, .event-more')) return
    event.preventDefault()
    event.stopPropagation()
    if (!interactive) {
      onLoginRequired?.()
      return
    }
    openQuickEditFromCell(event.currentTarget)
  }

  const bars = renderedSegments.map(({ event, segment, label, continuation, lane }, index) => {
    const cal = calendarsById.get(event.calendarId)
    const eventHighlight = event.color?.trim() || null
    const eventUnderline = event.underlineColor?.trim() || null
    const markColor = eventHighlight || cal?.color || '#f6bf26'
    // Keep 일정 강조 paint/mark even when completed; mute only unmarked completed events.
    const barTheme = eventHighlight ? getCalendarTheme(eventHighlight) : null
    const accent = event.completed && !eventHighlight ? '#9aa0a6' : markColor
    const hasLinkOrAttach =
      getEventLinks(event).length > 0 ||
      (Array.isArray(event.attachments) && event.attachments.length > 0)
    const seriesId = getSeriesId(event) || event.id
    const overflow = wrapTitles && index >= visibleCount
    const time = label?.time ? <span className="event-time">{label.time}</span> : null
    const dayIndex = label?.dayIndex != null
      ? <span className="event-day-index">({label.dayIndex})</span>
      : null
    const tagIcons = <EventTagIcons event={event} tags={tags} />

    return (
      <div
        key={`${event.id}-${dayKey}-${themeEpoch}`}
        data-event-id={seriesId}
        data-day-key={dayKey}
        className={cn(
          'event-bar',
          'interaction-ui',
          segment === 'single' && 'event-bar--single',
          segment === 'start' && 'event-bar--start',
          segment === 'middle' && 'event-bar--middle',
          segment === 'end' && 'event-bar--end',
          continuation && 'event-bar--continuation',
          event.completed && 'is-completed',
          event.completed && completedShowStrikethrough && 'is-completed-strike',
          overflow && 'event-bar--overflow',
          eventUnderline && 'has-underline'
        )}
        style={
          {
            '--event-lane': Number.isFinite(lane) ? lane : 0,
            '--event-accent': accent,
            ...(eventUnderline ? { '--event-underline': eventUnderline } : null),
            ...(barTheme
              ? {
                  backgroundColor: barTheme.bg,
                  // Completed + highlight: keep muted title, still show highlight fill.
                  ...(event.completed ? null : { color: barTheme.text })
                }
              : null)
          } as CSSProperties
        }
        inert={overflow || undefined}
        onClick={(domEvent) => {
          domEvent.stopPropagation()
          if (desktopEmbedded) return
          if (!gateEdit()) return
          // Select the day only — event detail opens from search, not the bar.
          onSelectDay(dayKey)
        }}
        onDoubleClick={desktopEmbedded ? undefined : handleQuickEditFromControl}
      >
        <EventAccentGlyph
          shapeId={event.markerShape}
          color={accent}
          variant="bar"
          completedCheck={Boolean(event.completed && completedShowCheckMark)}
        />
        {wrapTitles && label ? (
          <span className="event-title">
            <span className="event-title-text">
              {tagIcons}
              {time || dayIndex ? (
                <>
                  <span className="event-title-prefix">{time}{time && dayIndex ? ' ' : null}{dayIndex}</span>
                  {' '}
                </>
              ) : null}
              <span className="event-title-name">{label.title}</span>
              {hasLinkOrAttach ? (
                <span className="event-bar-trailing">
                  <EventLinkIcon event={event} />
                  <EventAttachIcon event={event} />
                </span>
              ) : null}
            </span>
          </span>
        ) : (
          <>
            {time}
            {dayIndex}
            {label ? (
              <span className="event-title">
                {tagIcons}
                <span className="event-title-name">{label.title}</span>
                {hasLinkOrAttach ? (
                  <span className="event-bar-trailing">
                    <EventLinkIcon event={event} />
                    <EventAttachIcon event={event} />
                  </span>
                ) : null}
              </span>
            ) : (
              <>
                {tagIcons}
                {hasLinkOrAttach ? (
                  <span className="event-bar-trailing">
                    <EventLinkIcon event={event} />
                    <EventAttachIcon event={event} />
                  </span>
                ) : null}
              </>
            )}
          </>
        )}
      </div>
    )
  })

  return (
    <div
      className={cn(
        'day-cell',
        'interaction-ui',
        weekdayClass,
        isKrHoliday && 'holiday',
        dimOutsideMonth && !cell.inMonth && 'other-month',
        cell.isToday && 'today',
        selected && 'selected',
        tall && 'day-cell--tall'
      )}
      data-date-key={dayKey}
      aria-current={cell.isToday && (cell.inMonth || !dimOutsideMonth) ? 'date' : undefined}
      onClick={(event) => {
        if (!interactive) {
          onLoginRequired?.()
          return
        }
        if (desktopEmbedded) return
        if ((event.target as Element | null)?.closest?.('.event-bar, .event-more')) return
        onSelectDay(dayKey)
      }}
      onDoubleClick={desktopEmbedded ? undefined : handleCellDoubleClick}
    >
      <DayNumber
        solar={solar}
        lunarLabel={lunar}
        lunarDay={lunarDay}
        solarTerm={solarTerm}
        highlightColors={highlightColors}
      />

      <div ref={eventListRef} className={cn('day-events', eventsHidden && 'is-hidden')}>
        {wrapTitles ? (
          <div ref={wrappedStackRef} className="day-event-stack">{bars}</div>
        ) : bars}
        {!eventsHidden && hiddenEventCount > 0 ? (
          <EventMoreButton
            count={hiddenEventCount}
            lane={visibleCount}
            onClick={wrapTitles && !desktopEmbedded ? handleQuickEditFromControl : undefined}
            onDoubleClick={!wrapTitles && !desktopEmbedded ? handleQuickEditFromControl : undefined}
          />
        ) : null}
      </div>
    </div>
  )
}

export default MonthDayCell
