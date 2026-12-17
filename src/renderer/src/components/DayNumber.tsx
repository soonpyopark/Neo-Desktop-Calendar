import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement
} from 'react'

export type DayNumberProps = {
  solar: number
  lunarLabel: string | null
  lunarDay: number | null
  solarTerm: string | null
  /** One star per highlighted event that day — each entry is that event’s color. */
  highlightColors?: string[]
  onClick?: (event: MouseEvent<HTMLDivElement>) => void
  onDoubleClick?: (event: MouseEvent<HTMLDivElement>) => void
}

const STAR_PATH =
  'M12 2.6l2.7 5.48 6.05.88-4.38 4.27 1.03 6.02L12 16.4l-5.4 2.85 1.03-6.02-4.38-4.27 6.05-.88L12 2.6z'

/** MDC DayNumber — 양력 + 음력(+좁은 칸 축약) + 절기/삼복. */
export function DayNumber({
  solar,
  lunarLabel,
  lunarDay,
  solarTerm,
  highlightColors = [],
  onClick,
  onDoubleClick
}: DayNumberProps): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLSpanElement | null>(null)
  const termSuffix = solarTerm ? ` ${solarTerm}` : ''
  const fullDisplay = `(${lunarLabel})${termSuffix}`
  const [useShortLabel, setUseShortLabel] = useState(false)
  const stars = highlightColors.filter(Boolean)
  const hasStars = stars.length > 0

  const measure = useCallback(() => {
    const root = rootRef.current
    const measureEl = measureRef.current
    if (!root || !measureEl || lunarLabel == null) return

    const solarEl = root.querySelector('.solar')
    if (!(solarEl instanceof HTMLElement)) return

    const gap =
      Number.parseFloat(getComputedStyle(root).getPropertyValue('--day-number-gap')) || 0
    const starsEl = root.querySelector('.day-highlight-stars')
    const starWidth = starsEl instanceof HTMLElement ? starsEl.offsetWidth : 0
    setUseShortLabel(
      solarEl.offsetWidth + gap + measureEl.offsetWidth + starWidth > root.clientWidth
    )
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
  }, [measure, solar, lunarLabel, termSuffix, stars.length])

  return (
    <div
      className={`day-number${hasStars ? ' has-highlight' : ''}`}
      ref={rootRef}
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
          {solarTerm && !useShortLabel ? <span className="solar-term">{solarTerm}</span> : null}
        </>
      ) : null}
      {hasStars ? (
        <span className="day-highlight-stars" aria-hidden>
          {stars.map((color, index) => (
            <svg
              key={`${color}-${index}`}
              className="day-highlight-star"
              viewBox="0 0 24 24"
              focusable="false"
              style={{ color }}
            >
              <path d={STAR_PATH} fill="currentColor" />
            </svg>
          ))}
        </span>
      ) : null}
    </div>
  )
}

export default DayNumber
