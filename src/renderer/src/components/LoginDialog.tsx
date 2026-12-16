import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement
} from 'react'
import { InteractionUI } from './InteractionUI'
import { useAppDialog } from './AppDialogProvider'
import { confirmAndSwitchAgentToLocal, useAgentStatus } from './AgentModeSettings'
import { APP_NAME } from '../../../shared/constants'

export type LoginDialogProps = {
  open: boolean
  /**
   * `page` — full main-window login (no modal chrome).
   * `inline` — centered overlay card.
   * `floating` — dedicated panel window card.
   */
  surface?: 'page' | 'inline' | 'floating'
  busy?: boolean
  error?: string | null
  /** When false, backdrop/Escape/×/취소 cannot dismiss (login wall). */
  dismissible?: boolean
  onClose: () => void
  onSubmit: (loginId: string, password: string, remember: boolean) => void | Promise<void>
}

/** Meteorological seasons (Korea): 3–5 spring, 6–8 summer, 9–11 autumn, 12–2 winter. */
export type LoginSeason = 'spring' | 'summer' | 'autumn' | 'winter'

const LOGIN_SEASON_TAGLINE: Record<LoginSeason, string> = {
  spring: '새싹처럼 가벼운 하루의 시작',
  summer: '밝은 낮에도 차분한 바탕화면',
  autumn: '단풍처럼 남는 일정 기록',
  winter: '고요한 바탕화면에 머무는 달력'
}

export function loginSeasonFromDate(date: Date = new Date()): LoginSeason {
  const month = date.getMonth() + 1
  if (month >= 3 && month <= 5) return 'spring'
  if (month >= 6 && month <= 8) return 'summer'
  if (month >= 9 && month <= 11) return 'autumn'
  return 'winter'
}

function buildLoginMiniMonth(date: Date): {
  month: number
  today: number
  cells: Array<number | null>
  accentDays: Set<number>
} {
  const year = date.getFullYear()
  const monthIndex = date.getMonth()
  const today = date.getDate()
  const firstDow = new Date(year, monthIndex, 1).getDay()
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const cells: Array<number | null> = []
  for (let i = 0; i < firstDow; i += 1) cells.push(null)
  for (let day = 1; day <= daysInMonth; day += 1) cells.push(day)
  while (cells.length % 7 !== 0) cells.push(null)

  const accentDays = new Set<number>()
  const candidates = [today - 5, today + 4, 3, Math.min(daysInMonth, 22)]
  for (const day of candidates) {
    if (day >= 1 && day <= daysInMonth && day !== today) accentDays.add(day)
    if (accentDays.size >= 2) break
  }

  return { month: monthIndex + 1, today, cells, accentDays }
}

function PasswordVisibilityIcon({ visible }: { visible: boolean }): ReactElement {
  if (visible) {
    return (
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5C21.27 7.61 17 4.5 12 4.5zm0 12.5c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"
        />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78 3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"
      />
    </svg>
  )
}

/**
 * Login form — page (main shell), inline modal card, or floating panel card.
 */
export function LoginDialog({
  open,
  surface = 'inline',
  busy = false,
  error = null,
  dismissible = true,
  onClose,
  onSubmit
}: LoginDialogProps): ReactElement | null {
  const isPage = surface === 'page'
  const isFloating = surface === 'floating'
  const agentStatus = useAgentStatus()
  const agentOrigin = agentStatus?.origin
  const agentDisconnected = Boolean(agentOrigin && !agentStatus?.connected)
  const { confirm } = useAppDialog()
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(true)
  const [showDefaultAdminHint, setShowDefaultAdminHint] = useState(false)
  const [localBusy, setLocalBusy] = useState(false)
  const idInputRef = useRef<HTMLInputElement | null>(null)
  const passwordInputRef = useRef<HTMLInputElement | null>(null)
  const prefilledIdRef = useRef(false)
  const formBusy = busy || localBusy

  useEffect(() => {
    if (!open) return
    setLoginId('')
    setPassword('')
    setShowPassword(false)
    setRemember(true)
    setShowDefaultAdminHint(false)
    prefilledIdRef.current = false

    let cancelled = false
    void (async () => {
      try {
        const show = await window.neoCalendar.showDefaultAdminHint?.()
        if (!cancelled) setShowDefaultAdminHint(Boolean(show))
      } catch {
        if (!cancelled) setShowDefaultAdminHint(false)
      }
      try {
        const lastId = (await window.neoCalendar.getLastLoginId?.())?.trim() ?? ''
        if (!cancelled && lastId) {
          setLoginId(lastId)
          prefilledIdRef.current = true
        }
      } catch {
        /* ignore — empty id field */
      }
    })()

    // Retry focus briefly — desktop undock/activate can steal focus once.
    // Prefer password when the last login id was prefilled.
    let attempts = 0
    const tryFocus = (): void => {
      if (cancelled) return
      const el = prefilledIdRef.current
        ? passwordInputRef.current ?? idInputRef.current
        : idInputRef.current
      if (!el) return
      el.focus({ preventScroll: true })
      attempts += 1
      if (document.activeElement !== el && attempts < 10) {
        window.setTimeout(tryFocus, 50)
      }
    }
    const focusAfterWindowActivation = (): void => {
      attempts = 0
      window.setTimeout(tryFocus, 0)
    }
    window.addEventListener('focus', focusAfterWindowActivation)
    const timer = window.setTimeout(tryFocus, 0)
    const focusAfterPrefill = window.setTimeout(tryFocus, 80)
    return () => {
      cancelled = true
      window.removeEventListener('focus', focusAfterWindowActivation)
      window.clearTimeout(timer)
      window.clearTimeout(focusAfterPrefill)
    }
  }, [open])

  useEffect(() => {
    if (!open || !dismissible) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, dismissible, onClose])

  if (!open) return null

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault()
    void onSubmit(loginId.trim(), password, remember)
  }

  const canSubmit = Boolean(loginId.trim() && password) && !formBusy

  const switchToLocal = async (): Promise<void> => {
    if (formBusy) return
    setLocalBusy(true)
    try {
      await confirmAndSwitchAgentToLocal(confirm)
    } finally {
      setLocalBusy(false)
    }
  }

  const quitApp = (): void => {
    void window.neoCalendar?.quitApp?.()
  }

  const closeIcon = (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        fill="currentColor"
        d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
      />
    </svg>
  )

  const formBody = (
    <form className="mdc-login-form" onSubmit={handleSubmit}>
      {dismissible && !isPage ? (
        <button
          type="button"
          className="mdc-login-close"
          onClick={onClose}
          onMouseDown={(event) => event.stopPropagation()}
          disabled={formBusy}
          aria-label="로그인 창 닫기"
        >
          {closeIcon}
        </button>
      ) : null}

      {isPage ? (
        <p className="mdc-login-brand">
          {APP_NAME.split(/(\b[A-Z])/).map((part, index) =>
            index % 2 === 0 ? (
              part
            ) : (
              <span key={index} className="mdc-login-brand-cap">
                {part}
              </span>
            )
          )}
        </p>
      ) : null}
      <h1 id="login-dialog-title" className="mdc-login-title">
        로그인
      </h1>
      <p className="mdc-login-subtitle">
        {agentOrigin
          ? agentDisconnected
            ? `서버에 연결할 수 없습니다. ${agentOrigin}`
            : `${agentOrigin} 서버 계정으로 로그인합니다.`
          : '일정을 보려면 계정으로 로그인해 주세요.'}
      </p>
      {showDefaultAdminHint ? (
        <p className="mdc-login-default-hint">
          최초 로그인 ID / PWD : admin / admin1234 (변경 후 사용)
        </p>
      ) : null}

      <div className="mdc-login-fields">
        <label className="mdc-login-label">
          아이디
          <input
            ref={idInputRef}
            type="text"
            className="mdc-login-input"
            value={loginId}
            autoFocus
            autoComplete="username"
            disabled={formBusy}
            onChange={(event) => setLoginId(event.target.value)}
          />
        </label>
        <label className="mdc-login-label">
          비밀번호
          <div className="mdc-login-password-wrap">
            <input
              ref={passwordInputRef}
              type={showPassword ? 'text' : 'password'}
              className="mdc-login-input mdc-login-input--password"
              value={password}
              autoComplete="current-password"
              disabled={formBusy}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              type="button"
              className="mdc-login-eye"
              aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 표시'}
              aria-pressed={showPassword}
              disabled={formBusy}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setShowPassword((prev) => !prev)}
            >
              <PasswordVisibilityIcon visible={showPassword} />
            </button>
          </div>
        </label>
      </div>

      {error ? <p className="mdc-login-error">{error}</p> : null}

      {agentOrigin ? (
        <div className="mdc-login-agent-escape">
          <button
            type="button"
            className="mdc-login-btn mdc-login-btn--local"
            disabled={formBusy}
            onClick={() => void switchToLocal()}
          >
            {localBusy ? '전환 중…' : '이 컴퓨터에서 사용'}
          </button>
          <p className="mdc-login-agent-escape-hint">
            서버 없이 이 PC의 로컬 일정으로 전환합니다.
          </p>
        </div>
      ) : null}

      <div className="mdc-login-footer">
        <label className="mdc-login-remember">
          <input
            type="checkbox"
            checked={remember}
            disabled={formBusy}
            onChange={(event) => setRemember(event.target.checked)}
          />
          로그인 유지
        </label>
        <div className="mdc-login-actions">
          {dismissible ? (
            <button type="button" className="mdc-login-btn" onClick={onClose} disabled={formBusy}>
              취소
            </button>
          ) : null}
          <button type="submit" className="mdc-login-btn mdc-login-btn--primary" disabled={!canSubmit}>
            {busy ? '로그인 중…' : '로그인'}
          </button>
        </div>
      </div>
    </form>
  )

  if (isPage) {
    const now = new Date()
    const season = loginSeasonFromDate(now)
    const miniMonth = buildLoginMiniMonth(now)

    return (
      <main
        className="mdc-login-page interaction-ui"
        data-season={season}
        aria-labelledby="login-dialog-title"
      >
        <button
          type="button"
          className="mdc-login-quit"
          onClick={quitApp}
          onMouseDown={(event) => event.stopPropagation()}
          disabled={formBusy}
          aria-label="프로그램 종료"
          title="프로그램 종료"
        >
          {closeIcon}
        </button>
        <div className="mdc-login-page-atmosphere" aria-hidden>
          <div className="mdc-login-page-orb mdc-login-page-orb--a" />
          <div className="mdc-login-page-orb mdc-login-page-orb--b" />
          <div className="mdc-login-page-grid" />
        </div>
        <div className="mdc-login-page-stage">
          <aside className="mdc-login-page-visual" aria-hidden>
            <div className="mdc-login-mini-cal">
              <div className="mdc-login-mini-cal-head">
                <span className="mdc-login-mini-cal-month">{miniMonth.month}</span>
                <span className="mdc-login-mini-cal-label">월</span>
              </div>
              <div className="mdc-login-mini-cal-weekdays">
                {['일', '월', '화', '수', '목', '금', '토'].map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div className="mdc-login-mini-cal-days">
                {miniMonth.cells.map((day, i) => (
                  <span
                    key={i}
                    className={[
                      'mdc-login-mini-cal-day',
                      day === miniMonth.today ? 'is-today' : '',
                      day != null && miniMonth.accentDays.has(day) ? 'is-accent' : '',
                      day == null ? 'is-empty' : ''
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {day ?? ''}
                  </span>
                ))}
              </div>
            </div>
            <p className="mdc-login-page-tagline">{LOGIN_SEASON_TAGLINE[season]}</p>
          </aside>
          <div className="mdc-login-page-inner">{formBody}</div>
        </div>
      </main>
    )
  }

  if (isFloating) {
    return (
      <InteractionUI
        as="div"
        className="login-panel-shell shell-solid-surface flex h-auto w-full shrink-0 flex-col overflow-hidden rounded-xl border border-[var(--gcal-border)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-dialog-title"
      >
        <div className="mdc-login-card mdc-login-card--floating">{formBody}</div>
      </InteractionUI>
    )
  }

  return (
    <div
      className="mdc-login-backdrop interaction-ui"
      role="presentation"
      onClick={dismissible ? onClose : undefined}
    >
      <InteractionUI
        as="div"
        className="mdc-login-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        {formBody}
      </InteractionUI>
    </div>
  )
}

export default LoginDialog
