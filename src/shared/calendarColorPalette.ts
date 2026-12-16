/** Default theme accent (테마 색상) — Material brown / 고동. */
export const DEFAULT_ACCENT_COLOR = '#795548'

/** MDC calendar / accent color palette (8-column grid). */
export const CALENDAR_COLOR_PALETTE = [
  '#1976d2',
  '#2196f3',
  '#3f51b5',
  '#388e3c',
  '#8bc34a',
  '#009688',
  '#9c27b0',
  '#673ab7',
  '#ba68c8',
  '#e53935',
  '#c62828',
  '#ff5722',
  '#ff9800',
  '#ffc107',
  '#ffeb3b',
  '#e91e63',
  '#d81b60',
  '#f06292',
  '#00bcd4',
  '#4dd0e1',
  '#795548',
  '#a1887f',
  '#bdbdbd'
] as const

export function getDefaultCalendarColor(index = 0): string {
  return CALENDAR_COLOR_PALETTE[Math.abs(index) % CALENDAR_COLOR_PALETTE.length] ?? '#1976d2'
}

/** 다크 모드 일정 바 배경 색 농도 — 파스텔이되 글자와 구분되게 */
export const CALENDAR_EVENT_BG_OPACITY = 0.26

/** 라이트 모드 일정 바 배경 색 농도 — 너무 옅으면 대비가 무너짐 */
export const CALENDAR_EVENT_BG_OPACITY_LIGHT = 0.2

/** 일정 바 글자·마크를 원색 대비 얼마나 진하게 (1.7 ≈ 더 읽기 쉬운 잉크) */
export const CALENDAR_EVENT_INK_DEPTH_LIGHT = 1.7
