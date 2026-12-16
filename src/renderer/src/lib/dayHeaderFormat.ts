import { formatLunarDayLabel, getLunarInfo } from './lunar'

export const WEEKDAY_SHORT = ['일', '월', '화', '수', '목', '금', '토'] as const

export type DayHeaderTitleParts = {
  /** e.g. "7. 9.(목)" */
  solar: string
  /** e.g. "6.5" — without the "음" prefix / parentheses */
  lunarLabel: string | null
}

export function getDayHeaderTitleParts(date: Date): DayHeaderTitleParts {
  const y = date.getFullYear()
  const m = date.getMonth() + 1
  const d = date.getDate()
  const weekday = WEEKDAY_SHORT[date.getDay()]
  const lunarLabel = formatLunarDayLabel(getLunarInfo(y, m, d))
  return {
    solar: `${m}. ${d}.(${weekday})`,
    lunarLabel
  }
}

/** Compact day header: "7. 9.(목)" or "7. 9.(목) (음 6.5)". */
export function formatDayHeaderTitle(date: Date): string {
  const { solar, lunarLabel } = getDayHeaderTitleParts(date)
  return lunarLabel ? `${solar} (음 ${lunarLabel})` : solar
}
