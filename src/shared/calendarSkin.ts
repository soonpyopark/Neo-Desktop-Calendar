/** User chrome skin — hex overrides for calendar surfaces (per light/dark). */

export const SKIN_TOKEN_KEYS = [
  'weekdayFill',
  'saturdayFill',
  'sundayFill',
  'headerFill',
  'footerFill',
  'gridLine',
  'accent'
] as const

export type SkinTokenKey = (typeof SKIN_TOKEN_KEYS)[number]

export type SkinTokens = Partial<Record<SkinTokenKey, string>>

export type CalendarSkin = {
  light: SkinTokens
  dark: SkinTokens
}

export const SKIN_CSS_VARS: Record<SkinTokenKey, string> = {
  weekdayFill: '--gcal-in-month-fill',
  saturdayFill: '--gcal-saturday-fill',
  sundayFill: '--gcal-sunday-fill',
  headerFill: '--neo-header-fill',
  footerFill: '--neo-footer-fill',
  gridLine: '--gcal-grid-line',
  accent: '--neo-soft-accent'
}

export const SKIN_TOKEN_LABELS: Record<SkinTokenKey, string> = {
  weekdayFill: '평일 날짜칸',
  saturdayFill: '토요일 칸',
  sundayFill: '일요일 칸',
  headerFill: '헤더',
  footerFill: '푸터',
  gridLine: '날짜칸 선',
  accent: '그라데이션 포인트'
}

const HEX6 = /^#[0-9a-fA-F]{6}$/
const HEX3 = /^#[0-9a-fA-F]{3}$/

const LIGHT_PAPER = '#fafbfc'
const DARK_PAPER = '#303134'
const SUNDAY_INK = '#d50000'
const SATURDAY_INK = '#039be5'

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = hex.replace('#', '')
  return {
    r: parseInt(n.slice(0, 2), 16),
    g: parseInt(n.slice(2, 4), 16),
    b: parseInt(n.slice(4, 6), 16)
  }
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')
}

/** `weight` is the portion of `hex` kept; rest is `into`. */
function mixHex(hex: string, into: string, weight: number): string {
  const a = hexToRgb(hex)
  const b = hexToRgb(into)
  return `#${[
    toHexByte(a.r * weight + b.r * (1 - weight)),
    toHexByte(a.g * weight + b.g * (1 - weight)),
    toHexByte(a.b * weight + b.b * (1 - weight))
  ].join('')}`
}

function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const t = value.trim()
  if (HEX6.test(t)) return t.toLowerCase()
  if (HEX3.test(t)) {
    return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`.toLowerCase()
  }
  return null
}

export const DEFAULT_SKIN_LIGHT: Record<SkinTokenKey, string> = {
  weekdayFill: LIGHT_PAPER,
  saturdayFill: mixHex(SATURDAY_INK, LIGHT_PAPER, 0.12),
  sundayFill: mixHex(SUNDAY_INK, LIGHT_PAPER, 0.12),
  headerFill: LIGHT_PAPER,
  footerFill: LIGHT_PAPER,
  gridLine: '#4a4d4f',
  accent: '#795548'
}

export const DEFAULT_SKIN_DARK: Record<SkinTokenKey, string> = {
  weekdayFill: DARK_PAPER,
  saturdayFill: mixHex(SATURDAY_INK, DARK_PAPER, 0.2),
  sundayFill: mixHex(SUNDAY_INK, DARK_PAPER, 0.2),
  headerFill: DARK_PAPER,
  footerFill: DARK_PAPER,
  gridLine: '#6b7075',
  accent: '#a89188'
}

export const EMPTY_CALENDAR_SKIN: CalendarSkin = { light: {}, dark: {} }

export type SkinPreset = {
  id: string
  label: string
  tokens: Record<SkinTokenKey, string>
}

/** Weekend fills are derived from the paper so each preset keeps the same weekend contrast as 기본. */
function namedPreset(
  id: string,
  label: string,
  scheme: 'light' | 'dark',
  colors: { paper: string; chrome: string; gridLine: string; accent: string }
): SkinPreset {
  const weekendWeight = scheme === 'dark' ? 0.2 : 0.12
  return {
    id,
    label,
    tokens: {
      weekdayFill: colors.paper,
      saturdayFill: mixHex(SATURDAY_INK, colors.paper, weekendWeight),
      sundayFill: mixHex(SUNDAY_INK, colors.paper, weekendWeight),
      headerFill: colors.chrome,
      footerFill: colors.chrome,
      gridLine: colors.gridLine,
      accent: colors.accent
    }
  }
}

export const SKIN_PRESETS_LIGHT: SkinPreset[] = [
  { id: 'default', label: '기본', tokens: { ...DEFAULT_SKIN_LIGHT } },
  namedPreset('sakura', '벚꽃', 'light', { paper: '#fff7f9', chrome: '#fdeef2', gridLine: '#c98a9c', accent: '#e5738f' }),
  namedPreset('lavender', '라벤더', 'light', { paper: '#f8f6fd', chrome: '#efeafa', gridLine: '#9d8fc4', accent: '#8e7cc3' }),
  namedPreset('mint', '민트', 'light', { paper: '#f4fbf8', chrome: '#e6f5ee', gridLine: '#80b39c', accent: '#3fa98a' }),
  namedPreset('cream', '크림', 'light', { paper: '#fdfaf3', chrome: '#f6efe0', gridLine: '#b5a27f', accent: '#b8894d' }),
  namedPreset('sky', '스카이', 'light', { paper: '#f5f9fe', chrome: '#e8f1fc', gridLine: '#85a5d1', accent: '#4a8fe0' }),
  namedPreset('peach', '피치', 'light', { paper: '#fff8f3', chrome: '#fdebdc', gridLine: '#d9a382', accent: '#f0915a' }),
  namedPreset('lemon', '레몬', 'light', { paper: '#fffdf2', chrome: '#fcf6d6', gridLine: '#c7b670', accent: '#d4b000' }),
  namedPreset('sage', '세이지', 'light', { paper: '#f6f8f3', chrome: '#e9efe2', gridLine: '#9fb091', accent: '#6f8f5a' }),
  namedPreset('ocean', '오션', 'light', { paper: '#f2f9fb', chrome: '#dff0f5', gridLine: '#7fb3c4', accent: '#2a8fb0' }),
  namedPreset('rose', '로즈', 'light', { paper: '#fdf5f6', chrome: '#f8e3e6', gridLine: '#c48a93', accent: '#c2556a' }),
  namedPreset('mocha', '모카', 'light', { paper: '#f9f6f3', chrome: '#ede5dd', gridLine: '#a89382', accent: '#8a6a52' }),
  namedPreset('stone', '스톤', 'light', { paper: '#f7f7f7', chrome: '#ececec', gridLine: '#9e9e9e', accent: '#616161' }),
  namedPreset('midnight', '미드나잇', 'light', { paper: '#f4f5fa', chrome: '#e3e6f2', gridLine: '#8d94b8', accent: '#3f4a8a' })
]

export const SKIN_PRESETS_DARK: SkinPreset[] = [
  { id: 'default', label: '기본', tokens: { ...DEFAULT_SKIN_DARK } },
  namedPreset('sakura', '벚꽃', 'dark', { paper: '#3a2f33', chrome: '#33292d', gridLine: '#6e5560', accent: '#e79bb0' }),
  namedPreset('lavender', '라벤더', 'dark', { paper: '#2f2c3a', chrome: '#2a2734', gridLine: '#5f5878', accent: '#b4a5e6' }),
  namedPreset('mint', '민트', 'dark', { paper: '#2a3532', chrome: '#252f2c', gridLine: '#52706a', accent: '#7fcfb4' }),
  namedPreset('cream', '크림', 'dark', { paper: '#35312a', chrome: '#2f2b25', gridLine: '#6d6250', accent: '#d8b47e' }),
  namedPreset('sky', '스카이', 'dark', { paper: '#2b3140', chrome: '#262b39', gridLine: '#55617c', accent: '#8ab8f0' }),
  namedPreset('peach', '피치', 'dark', { paper: '#3a302a', chrome: '#332a25', gridLine: '#6e5a4c', accent: '#f2ad84' }),
  namedPreset('lemon', '레몬', 'dark', { paper: '#36342a', chrome: '#302e25', gridLine: '#6b6648', accent: '#e6cf5c' }),
  namedPreset('sage', '세이지', 'dark', { paper: '#2e332b', chrome: '#292d26', gridLine: '#5b6652', accent: '#a5c290' }),
  namedPreset('ocean', '오션', 'dark', { paper: '#28343a', chrome: '#232e33', gridLine: '#4d6872', accent: '#6cc2de' }),
  namedPreset('rose', '로즈', 'dark', { paper: '#3a2d30', chrome: '#33282a', gridLine: '#6e525a', accent: '#e08a9c' }),
  namedPreset('mocha', '모카', 'dark', { paper: '#342f2b', chrome: '#2e2a26', gridLine: '#625850', accent: '#c4a284' }),
  namedPreset('stone', '스톤', 'dark', { paper: '#2f2f30', chrome: '#29292a', gridLine: '#5f5f62', accent: '#b0b0b0' }),
  namedPreset('midnight', '미드나잇', 'dark', { paper: '#2a2d3d', chrome: '#252837', gridLine: '#535978', accent: '#8f9ae0' })
]

function tokensEqual(
  a: Record<SkinTokenKey, string>,
  b: Record<SkinTokenKey, string>
): boolean {
  return SKIN_TOKEN_KEYS.every((key) => a[key].toLowerCase() === b[key].toLowerCase())
}

export function skinPresetsFor(scheme: 'light' | 'dark'): SkinPreset[] {
  return scheme === 'dark' ? SKIN_PRESETS_DARK : SKIN_PRESETS_LIGHT
}

export function resolvedSkinTokens(
  skin: CalendarSkin,
  scheme: 'light' | 'dark'
): Record<SkinTokenKey, string> {
  return Object.fromEntries(
    SKIN_TOKEN_KEYS.map((key) => [key, resolveSkinToken(skin, scheme, key)])
  ) as Record<SkinTokenKey, string>
}

/** Matching preset id, or null when the current scheme is custom. */
export function matchSkinPreset(
  skin: CalendarSkin,
  scheme: 'light' | 'dark'
): string | null {
  const resolved = resolvedSkinTokens(skin, scheme)
  const found = skinPresetsFor(scheme).find((preset) => tokensEqual(resolved, preset.tokens))
  return found?.id ?? null
}

/**
 * Apply a named preset. Always writes both light and dark for the same id so
 * switching color scheme keeps the chosen mood (포인트 색 포함).
 * `scheme` is kept for callers / active-card matching; both buckets update.
 */
export function applySkinPreset(
  skin: CalendarSkin,
  scheme: 'light' | 'dark',
  presetId: string
): CalendarSkin {
  void scheme
  const light = SKIN_PRESETS_LIGHT.find((item) => item.id === presetId)
  const dark = SKIN_PRESETS_DARK.find((item) => item.id === presetId)
  if (!light || !dark) return normalizeSkin(skin)
  // Default = drop overrides so theme CSS tokens stay in charge.
  if (presetId === 'default') {
    return normalizeSkin({ light: {}, dark: {} })
  }
  return normalizeSkin({
    light: { ...light.tokens },
    dark: { ...dark.tokens }
  })
}

function normalizeTokens(input: unknown): SkinTokens {
  if (!input || typeof input !== 'object') return {}
  const raw = input as Record<string, unknown>
  const next: SkinTokens = {}
  for (const key of SKIN_TOKEN_KEYS) {
    const hex = normalizeHex(raw[key])
    if (hex) next[key] = hex
  }
  return next
}

export function normalizeSkin(input: unknown): CalendarSkin {
  if (!input || typeof input !== 'object') return { light: {}, dark: {} }
  const raw = input as Partial<CalendarSkin>
  return {
    light: normalizeTokens(raw.light),
    dark: normalizeTokens(raw.dark)
  }
}

export function isSkinCustomized(skin: CalendarSkin): boolean {
  return SKIN_TOKEN_KEYS.some((key) => Boolean(skin.light[key] || skin.dark[key]))
}

export function resolveSkinToken(
  skin: CalendarSkin,
  scheme: 'light' | 'dark',
  key: SkinTokenKey
): string {
  const override = skin[scheme][key]
  if (override) return override
  return scheme === 'dark' ? DEFAULT_SKIN_DARK[key] : DEFAULT_SKIN_LIGHT[key]
}

export function setSkinToken(
  skin: CalendarSkin,
  scheme: 'light' | 'dark',
  key: SkinTokenKey,
  hex: string | null
): CalendarSkin {
  const nextTokens = { ...skin[scheme] }
  const normalized = hex ? normalizeHex(hex) : null
  if (normalized) nextTokens[key] = normalized
  else delete nextTokens[key]
  return normalizeSkin({ ...skin, [scheme]: nextTokens })
}

export function skinDecls(tokens: SkinTokens): string {
  return SKIN_TOKEN_KEYS.filter((key) => tokens[key])
    .map((key) => `${SKIN_CSS_VARS[key]}:${tokens[key]}`)
    .join(';')
}
