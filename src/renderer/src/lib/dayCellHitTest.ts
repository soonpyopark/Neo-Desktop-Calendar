import type { ClientHitRect } from '../../../shared/ipc'

export const DAY_CELL_SELECTOR =
  '.day-cell[data-date-key], .year-day[data-date-key]:not(:disabled)'

type Edges = { left: number; top: number; right: number; bottom: number }

export function getDayGridViewport(grid: HTMLElement, shell: HTMLElement): Edges {
  const outer = shell.getBoundingClientRect()
  const body = grid.getBoundingClientRect()
  const left = body.left + grid.clientLeft
  const top = body.top + grid.clientTop
  return {
    left: Math.max(0, outer.left, left),
    top: Math.max(0, outer.top, top),
    right: Math.min(window.innerWidth, outer.right, left + grid.clientWidth),
    bottom: Math.min(window.innerHeight, outer.bottom, top + grid.clientHeight)
  }
}

export function getVisibleDayCellRect(cell: HTMLElement, viewport: Edges): ClientHitRect | null {
  const rect = cell.getBoundingClientRect()
  const x = Math.max(viewport.left, rect.left)
  const y = Math.max(viewport.top, rect.top)
  const width = Math.min(viewport.right, rect.right) - x
  const height = Math.min(viewport.bottom, rect.bottom) - y
  if (width <= 0 || height <= 0) return null
  // Fractional row sizing can leave a subpixel strip of the following week at
  // the clip edge. It is not a displayed date unless its number can be read.
  const label = cell.querySelector('.day-number .solar')?.getBoundingClientRect()
  if (label && (label.left < x || label.right > x + width || label.top < y || label.bottom > y + height)) {
    return null
  }
  return { x, y, width, height }
}

export function visibleDayCellAtPoint(x: number, y: number): HTMLElement | null {
  const target = document.elementFromPoint(x, y)
  if (target?.closest('[data-shell-chrome]')) return null
  const cell = target?.closest<HTMLElement>(DAY_CELL_SELECTOR)
  const grid = cell?.closest<HTMLElement>('.month-body, .year-view')
  const shell = grid?.closest<HTMLElement>('.neo-cal-shell')
  if (!cell || !grid || !shell) return null
  const rect = getVisibleDayCellRect(cell, getDayGridViewport(grid, shell))
  return rect && x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
    ? cell
    : null
}
