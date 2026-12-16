import { useEffect, useMemo, type ReactElement } from 'react'
import { EventResourceListDialog } from '../../components/EventResourceListDialog'
import { useCalendarStore } from '../../hooks/useCalendarStore'
import type { PanelWindowInit } from '../../../../shared/panelWindows'
import { usePanelRouter, usePanelTheme } from '../usePanelEventHelpers'

type Init = Extract<PanelWindowInit, { kind: 'eventResourceList' }>

export function EventResourceListPanelHost({ init }: { init: Init }): ReactElement | null {
  const { closePanel } = usePanelRouter()
  const { store, loading, ensureEvent } = useCalendarStore()
  usePanelTheme(store.settings, loading)

  useEffect(() => {
    void ensureEvent(init.eventId)
  }, [ensureEvent, init.eventId])

  const event = useMemo(() => {
    const seriesId = init.eventId.split('::')[0] ?? init.eventId
    return store.events.find((item) => item.id === seriesId) ?? null
  }, [init.eventId, store.events])

  if (loading) return null

  if (!event) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-xl bg-gcal-surface px-4 text-sm text-gcal-muted">
        일정을 찾을 수 없습니다.
        <button
          type="button"
          className="ml-3 inline-flex h-9 w-9 items-center justify-center rounded-full text-gcal-muted transition-colors hover:bg-gcal-surface-2 hover:text-gcal-heading"
          onClick={closePanel}
          aria-label="닫기"
          title="닫기"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path
              fill="currentColor"
              d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      </div>
    )
  }

  return (
    <EventResourceListDialog
      type={init.type}
      event={event}
      surface="floating"
      onClose={closePanel}
    />
  )
}

export default EventResourceListPanelHost
