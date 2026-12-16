/** User chrome skin — hex overrides for calendar surfaces (per light/dark). */

export const SKIN_TOKEN_KEYS = [
  'weekdayFill',
  'saturdayFill',
  'sundayFill',
  'headerFill',
  'footerFill',
  'gridLine'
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
  gridLine: '--gcal-grid-line'
}

export const SKIN_TOKEN_LABELS: Record<SkinTokenKey, string> = {
  weekdayFill: '평일 날짜칸',
  saturdayFill: '토요일 칸',
  sundayFill: '일요일 칸',
  headerFill: '헤더',
  footerFill: '푸터',
  gridLine: '날짜칸 선'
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
  gridLine: '#b6bbc0'
}

export const DEFAULT_SKIN_DARK: Record<SkinTokenKey, string> = {
  weekdayFill: DARK_PAPER,
  saturdayFill: mixHex(SATURDAY_INK, DARK_PAPER, 0.2),
  sundayFill: mixHex(SUNDAY_INK, DARK_PAPER, 0.2),
  headerFill: DARK_PAPER,
  footerFill: DARK_PAPER,
  gridLine: '#6b7075'
}

export const EMPTY_CALENDAR_SKIN: CalendarSkin = { light: {}, dark: {} }

export type SkinPreset = {
  id: string
  label: string
  tokens: Record<SkinTokenKey, string>
}

/** Only light/dark defaults for now — extra named presets removed. */
export const SKIN_PRESETS_LIGHT: SkinPreset[] = [
  { id: 'default', label: '기본', tokens: { ...DEFAULT_SKIN_LIGHT } }
]

export const SKIN_PRESETS_DARK: SkinPreset[] = [
  { id: 'default', label: '기본', tokens: { ...DEFAULT_SKIN_DARK } }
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

export function applySkinPreset(
  skin: CalendarSkin,
  scheme: 'light' | 'dark',
  presetId: string
): CalendarSkin {
  const preset = skinPresetsFor(scheme).find((item) => item.id === presetId)
  if (!preset) return normalizeSkin(skin)
  // Default = drop overrides so theme CSS tokens stay in charge.
  if (preset.id === 'default') {
    return normalizeSkin({ ...skin, [scheme]: {} })
  }
  return normalizeSkin({ ...skin, [scheme]: { ...preset.tokens } })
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
