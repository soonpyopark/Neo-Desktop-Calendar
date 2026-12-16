import type { CSSProperties, ReactElement } from 'react'
import { getMarkerShapeGlyph } from '../lib/eventMarkerShapes'
import { cn } from '../lib/cn'

export type EventAccentGlyphProps = {
  shapeId?: string | null
  color?: string
  variant?: 'bar' | 'dot'
  className?: string
  /** Hover tooltip (e.g. calendar name); also exposes the glyph to screen readers. */
  title?: string
  /** When true, show a check mark instead of the calendar/shape mark. */
  completedCheck?: boolean
}

function CompletedCheckIcon({
  variant,
  color,
  className,
  labelProps
}: {
  variant: 'bar' | 'dot'
  color?: string
  className?: string
  labelProps: Record<string, unknown>
}): ReactElement {
  return (
    <span
      className={cn(
        variant === 'dot' ? 'event-accent-check event-accent-check--dot' : 'event-accent-check',
        className
      )}
      style={color ? ({ color } as CSSProperties) : undefined}
      {...labelProps}
    >
      <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden focusable="false">
        <path
          fill="currentColor"
          d="M9.55 17.6 4.4 12.45l1.4-1.4 3.75 3.75 8.65-8.65 1.4 1.4L9.55 17.6z"
        />
      </svg>
    </span>
  )
}

/**
 * Leading indicator: bar (month event) or list preview matching the shape picker.
 * Custom markerShape glyphs use the same characters as EventMarkerShapePicker.
 */
export function EventAccentGlyph({
  shapeId,
  color,
  variant = 'bar',
  className,
  title,
  completedCheck = false
}: EventAccentGlyphProps): ReactElement {
  const glyph = getMarkerShapeGlyph(shapeId)
  const labelProps = title
    ? ({ title, role: 'img', 'aria-label': title } as const)
    : ({ 'aria-hidden': 'true' } as const)
  const roundBar = shapeId === 'bar-round'

  if (completedCheck) {
    return (
      <CompletedCheckIcon
        variant={variant}
        color={color}
        className={className}
        labelProps={labelProps}
      />
    )
  }

  if (!glyph) {
    // Match picker: vertical bar (not a plain circle) for bar / bar-round / default.
    if (variant === 'dot') {
      return (
        <span
          className={cn(
            'event-accent-bar-preview',
            roundBar && 'event-accent-bar-preview--round',
            className
          )}
          style={{ background: color } as CSSProperties}
          {...labelProps}
        />
      )
    }
    return (
      <span
        className={cn('event-bar-accent', roundBar && 'event-bar-accent--round', className)}
        {...labelProps}
      />
    )
  }

  return (
    <span
      className={cn(variant === 'dot' ? 'event-dot-glyph' : 'event-bar-glyph', className)}
      style={{ color } as CSSProperties}
      {...labelProps}
    >
      {glyph}
    </span>
  )
}

export default EventAccentGlyph
