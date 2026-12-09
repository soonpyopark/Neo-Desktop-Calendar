import koffi from 'koffi'
import type { WidgetBounds } from '../shared/ipc'
import { subscribeGlobalMouseDown, type MouseButton, type ScreenPoint } from './globalMouseHook'

/** Fallback if GetDoubleClickTime is unavailable. */
const DEFAULT_DBLCLICK_MS = 500
const COOLDOWN_MS = 400
/** Maximum pointer drift for a synthesized double-click, in screen DIP. */
const CLICK_JITTER_PX = 4

export type DayCellClientZone = {
  x: number
  y: number
  width: number
  height: number
  dateKey: string
}

type Point = { x: number; y: number }
type Press = {
  dateKey: string
  at: number
  point: Point
  origin: Point
  revision: number
}

export type EmbeddedDayDoubleClick = {
  dateKey: string
  first: Point
  second: Point
  screenPoint: Point
  origin: Point
  revision: number
}

type BridgeOptions = {
  isArmed: () => boolean
  /** Same screen DIP origin as header hover wake. */
  getScreenOrigin: () => { x: number; y: number } | null
  getZones: () => DayCellClientZone[]
  getRevision: () => number
  /** Shell chrome rects (header, footer, etc.) — clicks here must not open day quick edit. */
  getExcludeZones?: () => Array<Pick<WidgetBounds, 'x' | 'y' | 'width' | 'height'>>
  /** First direct press on a candidate day. Does not consume the OS click. */
  onSelectDay?: (payload: { dateKey: string; clientX: number; clientY: number }) => void
  /** Called once a full double-click is confirmed on a day header zone. */
  onQuickEditClick: (payload: EmbeddedDayDoubleClick) => void
  /** Dev-only: mirror main-process logs into renderer DevTools. */
  onDebug?: (msg: string, data?: Record<string, unknown>) => void
  /** Skip when click should not reach the embedded calendar. */
  shouldProcessEmbeddedClick?: (pt: ScreenPoint) => boolean
}

/**
 * WorkerW child windows do not receive reliable in-window clicks on date headers.
 * Uses the shared WH_MOUSE_LL hook + GetDoubleClickTime().
 */
export class DayCellDblClickBridge {
  private unsubscribe: (() => void) | null = null
  private lastPress: Press | null = null
  private lastOpenAt = 0
  private lastOpenedKey: string | null = null
  private lastZoneCount = -1
  private lastMissLogAt = 0
  private GetDoubleClickTime: () => number = () => DEFAULT_DBLCLICK_MS
  private readonly options: BridgeOptions

  private debug(msg: string, data?: Record<string, unknown>): void {
    if (data) console.log(msg, data)
    else console.log(msg)
    this.options.onDebug?.(msg, data)
  }

  constructor(options: BridgeOptions) {
    this.options = options
  }

  start(): void {
    if (process.platform !== 'win32' || this.unsubscribe) return
    try {
      const user32 = koffi.load('user32.dll')
      this.GetDoubleClickTime = user32.func('GetDoubleClickTime', 'uint', []) as () => number
    } catch (error) {
      console.warn('[day-dblclick] user32 load skipped', error)
      this.GetDoubleClickTime = () => DEFAULT_DBLCLICK_MS
    }
    this.unsubscribe = subscribeGlobalMouseDown((pt, button) => {
      this.handleMouseDown(pt, button)
    })
    console.log('[day-dblclick] global mouse hook armed (GetDoubleClickTime)')
    this.debug('[day-dblclick] hook ready — waiting for embedded clicks')
  }

  stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.lastPress = null
    this.lastZoneCount = -1
  }

  private handleMouseDown(pt: ScreenPoint, button: MouseButton): void {
    if (button === 'right' || !this.options.isArmed()) {
      this.lastPress = null
      this.lastZoneCount = -1
      return
    }
    if (this.options.shouldProcessEmbeddedClick && !this.options.shouldProcessEmbeddedClick(pt)) {
      // Icon / foreign click — drop half-finished double-click pairing.
      this.lastPress = null
      return
    }

    const zones = this.options.getZones()
    if (zones.length !== this.lastZoneCount) {
      this.lastZoneCount = zones.length
      this.debug('[day-dblclick] tracking', { zones: zones.length })
    }

    const origin = this.options.getScreenOrigin()
    const revision = this.options.getRevision()
    if (!origin || !revision || this.isExcluded(pt, origin)) {
      this.lastPress = null
      return
    }

    const now = Date.now()
    const dblWindow = this.GetDoubleClickTime() || DEFAULT_DBLCLICK_MS
    const prev = this.lastPress
    const point = { x: pt.x - origin.x, y: pt.y - origin.y }
    const hit = this.hitDayCell(point, zones)
    if (!hit) {
      if (now - this.lastMissLogAt > 800) {
        this.lastMissLogAt = now
        this.debug('[day-dblclick] click missed all zones', {
          x: pt.x,
          y: pt.y,
          origin,
          zones: zones.length
        })
      }
      this.lastPress = null
      return
    }

    if (hit === this.lastOpenedKey && now - this.lastOpenAt < COOLDOWN_MS) {
      this.lastPress = null
      return
    }

    if (
      prev && prev.dateKey === hit && prev.revision === revision &&
      prev.origin.x === origin.x && prev.origin.y === origin.y &&
      now - prev.at <= dblWindow &&
      Math.abs(point.x - prev.point.x) <= CLICK_JITTER_PX &&
      Math.abs(point.y - prev.point.y) <= CLICK_JITTER_PX
    ) {
      this.lastPress = null
      this.lastOpenAt = now
      this.lastOpenedKey = hit
      this.options.onQuickEditClick({
        dateKey: hit,
        first: prev.point,
        second: point,
        screenPoint: pt,
        origin,
        revision
      })
      return
    }

    // An OS dblclick still requires our own prior accepted press on the exact same cell.
    if (button === 'left-dblclick') {
      this.lastPress = null
      return
    }

    this.lastPress = { dateKey: hit, at: now, point, origin, revision }
    this.options.onSelectDay?.({ dateKey: hit, clientX: point.x, clientY: point.y })
    this.debug('[day-dblclick] first click recorded', {
      dateKey: hit,
      dblWindowMs: dblWindow
    })
  }

  private isExcluded(pt: Point, origin: { x: number; y: number }): boolean {
    const zones = this.options.getExcludeZones?.() ?? []
    for (const zone of zones) {
      const screenZone: WidgetBounds = {
        x: origin.x + zone.x,
        y: origin.y + zone.y,
        width: zone.width,
        height: zone.height
      }
      if (contains(screenZone, pt)) return true
    }
    return false
  }

  private hitDayCell(pt: Point, zones: DayCellClientZone[]): string | null {
    let hit: string | null = null
    for (const zone of zones) {
      if (!contains(zone, pt)) continue
      if (hit && hit !== zone.dateKey) return null
      hit = zone.dateKey
    }
    return hit
  }
}

function contains(bounds: WidgetBounds, pt: Point): boolean {
  return (
    pt.x >= bounds.x &&
    pt.y >= bounds.y &&
    pt.x < bounds.x + bounds.width &&
    pt.y < bounds.y + bounds.height
  )
}
