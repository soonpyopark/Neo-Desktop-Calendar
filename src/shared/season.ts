/** Meteorological seasons (Korea): 3–5 spring, 6–8 summer, 9–11 autumn, 12–2 winter. */
export type CalendarSeason = 'spring' | 'summer' | 'autumn' | 'winter'

export function calendarSeasonFromDate(date: Date = new Date()): CalendarSeason {
  const month = date.getMonth() + 1
  if (month >= 3 && month <= 5) return 'spring'
  if (month >= 6 && month <= 8) return 'summer'
  if (month >= 9 && month <= 11) return 'autumn'
  return 'winter'
}
