import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactElement
} from 'react'
import { DAY_BRIGHT_COLOR_ROW } from '../../../shared/dayColorPalette'

export type DayNumberProps = {
  solar: number
  lunarLabel: string | null
  lunarDay: number | null
  solarTerm: string | null
  /** 형광펜 color painted behind the 양력 number. */
  highlight?: string | null
  onClick?: (event: MouseEvent<HTMLDivElement>) => void
  onDoubleClick?: (event: MouseEvent<HTMLDivElement>) => void
}

/** MDC DayNumber — 양력 + 음력(+좁은 칸 축약) + 절기/삼복. */
export function DayNumber({
  solar,
  lunarLabel,
  lunarDay,
  solarTerm,
  highlight = null,
  onClick,
  onDoubleClick
}: DayNumberProps): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLSpanElement | null>(null)
  const termSuffix = solarTerm ? ` ${solarTerm}` : ''
  const fullDisplay = `(${lunarLabel})${termSuffix}`
  const [useShortLabel, setUseShortLabel] = useState(false)

  const measure = useCallback(() => {
    const root = rootRef.current
    const measureEl = measureRef.current
    if (!root || !measureEl || lunarLabel == null) return

    const solarEl = root.querySelector('.solar')
    if (!(solarEl instanceof HTMLElement)) return

    const gap =
      Number.parseFloat(getComputedStyle(root).columnGap || getComputedStyle(root).gap) || 0
    setUseShortLabel(solarEl.offsetWidth + gap + measureEl.offsetWidth > root.clientWidth)
  }, [lunarLabel, termSuffix])

  useLayoutEffect(() => {
    measure()
    const root = rootRef.current
    if (!root) return

    let raf = 0
    const schedule = (): void => {
      if (raf) return
      raf = window.requestAnimationFrame(() => {
        raf = 0
        measure()
      })
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(root)
    return () => {
      observer.disconnect()
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [measure, solar, lunarLabel, termSuffix])

  const brightHighlight = DAY_BRIGHT_COLOR_ROW.some((color) => color === highlight?.toLowerCase())

  return (
    <div
      className={`day-number${highlight ? ' has-highlight' : ''}${brightHighlight ? ' has-bright-highlight' : ''}`}
      ref={rootRef}
      style={highlight ? ({ '--day-highlight': highlight } as CSSProperties) : undefined}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <span className="solar">{solar}</span>
      {lunarLabel != null && lunarDay != null ? (
        <>
          <span ref={measureRef} className="lunar-measure" aria-hidden>
            {fullDisplay}
          </span>
          <span className="lunar" title={useShortLabel ? fullDisplay : undefined}>
            ({useShortLabel ? lunarDay : lunarLabel})
          </span>
          {solarTerm ? <span className="solar-term">{solarTerm}</span> : null}
        </>
      ) : null}
    </div>
  )
}

export default DayNumber
