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

export type LoginDialogProps = {
  open: boolean
  surface?: 'inline' | 'floating'
  busy?: boolean
  error?: string | null
  /** When false, backdrop/Escape/×/취소 cannot dismiss (login wall). */
  dismissible?: boolean
  onClose: () => void
  onSubmit: (loginId: string, password: string, remember: boolean) => void | Promise<void>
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
 * MDC-style login dialog (centered modal, password reveal, remember-me row).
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

  const formBody = (
    <form className="mdc-login-form" onSubmit={handleSubmit}>
      {dismissible ? (
        <button
          type="button"
          className="mdc-login-close"
          onClick={onClose}
          onMouseDown={(event) => event.stopPropagation()}
          disabled={formBusy}
          aria-label="로그인 창 닫기"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path
              fill="currentColor"
              d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      ) : null}

      <h2 id="login-dialog-title" className="mdc-login-title">
        로그인
      </h2>
      <p className="mdc-login-subtitle">
        {agentOrigin
          ? agentDisconnected
            ? `서버에 연결할 수 없습니다. ${agentOrigin}`
            : `${agentOrigin} 서버 계정으로 로그인합니다.`
          : '회원 계정으로 로그인한 뒤 캘린더를 이용합니다.'}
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
