import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactElement
} from 'react'

export type DayNumberProps = {
  solar: number
  lunarLabel: string | null
  lunarDay: number | null
  solarTerm: string | null
  /** Highlight color for the star marker at the right end of the date row. */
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
      Number.parseFloat(getComputedStyle(root).getPropertyValue('--day-number-gap')) || 0
    const starEl = root.querySelector('.day-highlight-star')
    const starWidth = starEl instanceof HTMLElement ? starEl.offsetWidth : 0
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
  }, [measure, solar, lunarLabel, termSuffix, highlight])

  return (
    <div
      className={`day-number${highlight ? ' has-highlight' : ''}`}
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
      {highlight ? (
        <svg
          className="day-highlight-star"
          viewBox="0 0 24 24"
          aria-hidden
          focusable="false"
        >
          <path
            d="M12 2.6l2.7 5.48 6.05.88-4.38 4.27 1.03 6.02L12 16.4l-5.4 2.85 1.03-6.02-4.38-4.27 6.05-.88L12 2.6z"
            fill="currentColor"
          />
        </svg>
      ) : null}
    </div>
  )
}

export default DayNumber
