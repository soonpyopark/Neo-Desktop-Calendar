import { type ReactElement } from 'react'
import { SearchPanel } from '../../components/SearchPanel'
import { useCalendarStore } from '../../hooks/useCalendarStore'
import type { PanelWindowInit } from '../../../../shared/panelWindows'
import { usePanelRouter, usePanelTheme } from '../usePanelEventHelpers'

type Init = Extract<PanelWindowInit, { kind: 'search' }>

export function SearchPanelHost({ init }: { init: Init }): ReactElement | null {
  const { closePanel, routePanel } = usePanelRouter()
  const { store, loading, visibleEvents, ensureEvent } = useCalendarStore()
  usePanelTheme(store.settings, loading)

  // Mount immediately so the query input can focus on panel ready-to-show
  // (do not wait for store loading).
  return (
    <div className="neo-panel-shell h-screen w-screen overflow-hidden">
      <SearchPanel
        surface="floating"
        open
        events={loading || init.eventsHidden ? [] : visibleEvents}
        calendars={store.calendars}
        tags={store.tags}
        onClose={closePanel}
        onSelectResult={({ event, dayKey }) => {
          void ensureEvent(event.id)
          void window.neoCalendar.revealCalendarDate?.(dayKey)
          // Open that day's list with the found event selected.
          routePanel({
            kind: 'quickEdit',
            dateKey: dayKey,
            viewMode: 'month',
            eventsHidden: init.eventsHidden,
            focusEventId: event.id,
            anchor: null
          })
        }}
        onEditResult={({ event, dayKey }) => {
          void ensureEvent(event.id)
          void window.neoCalendar.revealCalendarDate?.(dayKey)
          routePanel({
            kind: 'eventEditor',
            eventId: event.id,
            defaultDate: dayKey,
            occurrenceDate: dayKey,
            returnQuickEdit: null
          })
        }}
      />
    </div>
  )
}

export default SearchPanelHost
