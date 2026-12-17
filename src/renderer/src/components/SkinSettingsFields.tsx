import { useEffect, useState, type ReactElement } from 'react'
import {
  applySkinPreset,
  isSkinCustomized,
  matchSkinPreset,
  normalizeSkin,
  resolveSkinToken,
  setSkinToken,
  skinPresetsFor,
  SKIN_TOKEN_KEYS,
  SKIN_TOKEN_LABELS,
  type CalendarSkin,
  type SkinTokenKey
} from '../../../shared/calendarSkin'
import {
  applySkin,
  effectiveColorScheme,
  getColorScheme,
  type ColorScheme
} from '../lib/colorScheme'

export type SkinSettingsFieldsProps = {
  skin: CalendarSkin | null | undefined
  colorScheme: ColorScheme
  onChange: (next: CalendarSkin) => void
}

function schemeLabel(scheme: 'light' | 'dark'): string {
  return scheme === 'dark' ? '다크' : '라이트'
}

type EyeDropperResult = { sRGBHex: string }

function supportsEyeDropper(): boolean {
  return typeof window !== 'undefined' && 'EyeDropper' in window
}

async function pickViaEyeDropper(): Promise<string | null> {
  if (!supportsEyeDropper()) return null
  try {
    // Windows Electron confines EyeDropper to the BrowserWindow; prefer native picker.
    const EyeDropperCtor = (
      window as unknown as Window & {
        EyeDropper: new () => { open: () => Promise<EyeDropperResult> }
      }
    ).EyeDropper
    const result = await new EyeDropperCtor().open()
    const hex = String(result?.sRGBHex ?? '').trim().toLowerCase()
    return /^#[0-9a-f]{6}$/.test(hex) ? hex : null
  } catch {
    return null
  }
}

async function pickScreenColor(): Promise<string | null> {
  const nativePick = window.neoCalendar?.pickScreenColor
  if (typeof nativePick === 'function') {
    try {
      const hex = await nativePick()
      const normalized = String(hex ?? '').trim().toLowerCase()
      if (/^#[0-9a-f]{6}$/.test(normalized)) return normalized
      // null = cancelled; empty/invalid falls through to EyeDropper only when native missing.
      if (hex === null) return null
    } catch {
      /* fall through */
    }
  }
  return pickViaEyeDropper()
}

function EyeDropperIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M20.71 5.63l-2.34-2.34a1 1 0 0 0-1.41 0l-3.12 3.12-1.23-1.21-1.42 1.42 1.21 1.23-6.89 6.88c-.39.39-.39 1.02 0 1.41l2.34 2.34c.2.2.45.29.71.29s.51-.1.7-.29l6.89-6.88 1.23 1.21 1.42-1.42-1.21-1.23 3.12-3.12a1 1 0 0 0 0-1.41zM7.29 17.71 5.7 16.12l6.17-6.17 1.59 1.59-6.17 6.17z"
      />
    </svg>
  )
}

export function SkinSettingsFields({
  skin,
  colorScheme,
  onChange
}: SkinSettingsFieldsProps): ReactElement {
  const normalized = normalizeSkin(skin)
  const [effective, setEffective] = useState<'light' | 'dark'>(() =>
    effectiveColorScheme(getColorScheme({ colorScheme }))
  )

  useEffect(() => {
    const update = (): void => {
      setEffective(effectiveColorScheme(getColorScheme({ colorScheme })))
    }
    update()
    if (colorScheme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [colorScheme])

  const persist = (next: CalendarSkin): void => {
    const normalizedNext = normalizeSkin(next)
    applySkin(normalizedNext)
    onChange(normalizedNext)
  }

  const handleToken = (key: SkinTokenKey, hex: string): void => {
    persist(setSkinToken(normalized, effective, key, hex))
  }

  const clearToken = (key: SkinTokenKey): void => {
    persist(setSkinToken(normalized, effective, key, null))
  }

  const resetAll = (): void => {
    persist({ light: {}, dark: {} })
  }

  const customized = isSkinCustomized(normalized)
  const presets = skinPresetsFor(effective)
  const activePresetId = matchSkinPreset(normalized, effective)
  const canEyeDrop =
    typeof window.neoCalendar?.pickScreenColor === 'function' || supportsEyeDropper()

  const handlePreset = (presetId: string): void => {
    persist(applySkinPreset(normalized, effective, presetId))
  }

  const handleEyeDrop = async (key: SkinTokenKey): Promise<void> => {
    const hex = await pickScreenColor()
    if (hex) handleToken(key, hex)
  }

  return (
    <fieldset className="mt-8 border-0 p-0">
      <legend className="mb-3 text-[22px] font-normal text-gcal-heading">사용자 스킨</legend>
      <p className="mb-4 text-sm text-gcal-muted">
        프리셋을 고르면 라이트와 다크가 같은 분위기로 함께 맞춰져요. 아래에서 색을 직접 바꾸면 지금 화면의{' '}
        {schemeLabel(effective)}만 바뀝니다.
        {canEyeDrop
          ? ' 스포이드는 화면 전체(다른 창·바탕화면)에서 색을 집을 수 있어요.'
          : null}
      </p>
      <div className="skin-preset-grid" role="listbox" aria-label={`${schemeLabel(effective)} 스킨 프리셋`}>
        {presets.map((preset) => {
          const active = activePresetId === preset.id
          return (
            <button
              key={preset.id}
              type="button"
              role="option"
              aria-selected={active}
              className={active ? 'skin-preset-card is-active' : 'skin-preset-card'}
              title={preset.label}
              onClick={() => handlePreset(preset.id)}
            >
              <span className="skin-preset-preview" aria-hidden>
                <span
                  className="skin-preset-preview-header"
                  style={{
                    backgroundColor: preset.tokens.headerFill,
                    backgroundImage: `linear-gradient(90deg, ${preset.tokens.accent}59, transparent)`
                  }}
                />
                <span
                  className="skin-preset-preview-days"
                  style={{ backgroundColor: preset.tokens.gridLine }}
                >
                  {(['sundayFill', 'weekdayFill', 'saturdayFill'] as const).map((key) => (
                    <span key={key} style={{ backgroundColor: preset.tokens[key] }} />
                  ))}
                </span>
                <span
                  className="skin-preset-preview-footer"
                  style={{ backgroundColor: preset.tokens.footerFill }}
                />
              </span>
              <span className="skin-preset-name">{preset.label}</span>
            </button>
          )
        })}
      </div>
      <ul className="skin-token-list">
        {SKIN_TOKEN_KEYS.map((key) => {
          const value = resolveSkinToken(normalized, effective, key)
          const overridden = Boolean(normalized[effective][key])
          return (
            <li key={key} className="skin-token-row">
              <label className="skin-token-label" htmlFor={`skin-token-${key}`}>
                {SKIN_TOKEN_LABELS[key]}
              </label>
              <input
                id={`skin-token-${key}`}
                className="skin-token-swatch"
                type="color"
                value={value}
                title={SKIN_TOKEN_LABELS[key]}
                aria-label={SKIN_TOKEN_LABELS[key]}
                onChange={(event) => handleToken(key, event.target.value)}
              />
              {canEyeDrop ? (
                <button
                  type="button"
                  className="skin-token-eyedropper"
                  title="화면에서 색 집기"
                  aria-label={`${SKIN_TOKEN_LABELS[key]} 스포이드`}
                  onClick={() => void handleEyeDrop(key)}
                >
                  <EyeDropperIcon />
                </button>
              ) : null}
              <span className="skin-token-hex">{value}</span>
              <button
                type="button"
                className="skin-token-clear"
                disabled={!overridden}
                onClick={() => clearToken(key)}
              >
                기본
              </button>
            </li>
          )
        })}
      </ul>
      <div className="mt-4">
        <button
          type="button"
          className="skin-token-reset"
          disabled={!customized}
          onClick={resetAll}
        >
          스킨 초기화
        </button>
      </div>
    </fieldset>
  )
}
