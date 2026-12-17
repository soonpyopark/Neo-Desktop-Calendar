import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject
} from 'react'
import { InteractionUI } from './InteractionUI'
import { APP_NAME, APP_VERSION } from '../../../shared/constants'
import { actionBtnBase } from '../lib/headerButtonClasses'
import type { HeaderTitleOptions } from '../../../shared/calendarTypes'
import { CloseIcon, MinimizeIcon } from './CalendarHeaderIcons'
import { normalizeHeaderTitle } from '../../../shared/headerTitle'
import type { AuthUser, LaunchMode } from '../../../shared/ipc'
import { CHROME_TOOLBAR_ACTIONS } from '../../../shared/ipc'

const CONFIRM_SECONDS = 5

function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/**
 * Two-press confirm with a 5…1 countdown. First `press()` arms and returns false;
 * a second press before the countdown ends returns true (confirmed).
 * Outside click, Escape, or `resetKey` change cancels.
 */
function useConfirmCountdown(
  buttonRef: RefObject<HTMLElement | null>,
  resetKey: string
): { armed: boolean; seconds: number; press: () => boolean; cancel: () => void } {
  const [until, setUntil] = useState<number | null>(null)
  const [seconds, setSeconds] = useState(CONFIRM_SECONDS)

  useEffect(() => {
    setUntil(null)
  }, [resetKey])

  useEffect(() => {
    if (until === null) return
    const reset = (): void => setUntil(null)
    const onOutsideClick = ({ target }: MouseEvent): void => {
      if (target instanceof Node && !buttonRef.current?.contains(target)) reset()
    }
    const onKeyDown = ({ key }: KeyboardEvent): void => {
      if (key === 'Escape') reset()
    }
    let timer: number
    const tick = (): void => {
      const remaining = until - Date.now()
      if (remaining <= 0) {
        reset()
        return
      }
      const left = Math.ceil(remaining / 1000)
      setSeconds(left)
      timer = window.setTimeout(tick, remaining - (left - 1) * 1000)
    }
    tick()
    // Capture also sees synthetic clicks from the WorkerW toolbar bridge.
    document.addEventListener('click', onOutsideClick, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('click', onOutsideClick, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [until, buttonRef])

  const press = (): boolean => {
    if (until === null || Date.now() >= until) {
      setSeconds(CONFIRM_SECONDS)
      setUntil(Date.now() + CONFIRM_SECONDS * 1000)
      return false
    }
    setUntil(null)
    return true
  }

  return { armed: until !== null, seconds, press, cancel: () => setUntil(null) }
}

export type AppChromeProps = {
  mode: LaunchMode
  user: AuthUser | null
  /** When set, overrides `Boolean(user)` for toolbar enablement (browser token fallback). */
  loggedIn?: boolean
  /** Optional personal calendar name centered in the expanded header. */
  headerTitle?: HeaderTitleOptions | null
  collapsed: boolean
  periodToolbar: ReactNode
  /** WorkerW-embedded: clicks via main bridge, not hover wake. */
  embedded?: boolean
  chromeRef?: Ref<HTMLDivElement | null>
  onAuthToggle: () => Promise<void>
  /** Open header-title editor (click / double-click on the title). */
  onHeaderTitleEdit?: () => void
  /** Logged-out click on edit-gated chrome controls. */
  onLoginRequired?: () => void
}

export function AppChrome({
  mode,
  user,
  loggedIn: loggedInProp,
  headerTitle: headerTitleProp = null,
  collapsed,
  periodToolbar,
  embedded = false,
  chromeRef,
  onAuthToggle,
  onHeaderTitleEdit,
  onLoginRequired
}: AppChromeProps): ReactElement {
  const isWindow = mode === 'window'
  const loggedIn = loggedInProp ?? Boolean(user)
  const captureOnHover = !embedded
  const headerTitle = normalizeHeaderTitle(headerTitleProp)
  const showHeaderTitle = !collapsed && headerTitle.enabled && Boolean(headerTitle.text.trim())
  const authButtonRef = useRef<HTMLElement>(null)
  // Electron only (browser tab has no tray / host window to hide).
  const canHideToTray = typeof window !== 'undefined' && Boolean(window.neoCalendar?.hideToTray)
  const minimizeButtonRef = useRef<HTMLElement>(null)
  const [logoutPending, setLogoutPending] = useState(false)
  const resetKey = `${loggedIn}|${user?.loginId ?? ''}|${collapsed}|${mode}|${embedded}`
  const logoutConfirm = useConfirmCountdown(authButtonRef, resetKey)
  const minimizeConfirm = useConfirmCountdown(minimizeButtonRef, resetKey)
  const logoutArmed = loggedIn && logoutConfirm.armed
  // Logged in: modal-style X button; armed = countdown digits only (5…1).
  const authLabel = !loggedIn ? '로그인' : logoutPending ? '…' : logoutArmed ? String(logoutConfirm.seconds) : '로그아웃'

  const handleMinimizePress = (): void => {
    if (!minimizeConfirm.press()) return
    void window.neoCalendar?.hideToTray?.()
  }

  const handleAuthPress = async (): Promise<void> => {
    if (logoutPending) return
    if (!loggedIn) {
      await onAuthToggle()
      return
    }
    if (!logoutConfirm.press()) return
    setLogoutPending(true)
    try {
      await onAuthToggle()
    } finally {
      setLogoutPending(false)
    }
  }

  const runHeaderTitleEdit = (): void => {
    if (!loggedIn) {
      onLoginRequired?.()
      return
    }
    onHeaderTitleEdit?.()
  }

  return (
    <div
      ref={chromeRef}
      className={cn('app-chrome-layout interaction-ui relative min-w-0', isWindow && 'is-window-mode')}
      data-shell-chrome="header-actions"
    >
      <div className="app-chrome-brand app-chrome-drag relative z-10 flex min-w-0 items-center whitespace-nowrap">
        <div className="app-chrome-brand-label flex min-w-0 items-baseline gap-1.5 text-[18px] tracking-tight text-gcal-muted">
          <span className="tracking-tighter">
            {APP_NAME.split(/(\b[A-Z])/).map((part, index) =>
              index % 2 === 0 ? part : <span key={index} className="text-gcal-heading">{part}</span>
            )}
          </span>{' '}
          <span className="shrink-0 text-xs font-medium tabular-nums">v{APP_VERSION}</span>
        </div>
      </div>

      {/* True horizontal center of the full header (not the leftover flex gap). */}
      {showHeaderTitle ? (
        <div className="app-chrome-header-title-slot relative z-20 flex items-center justify-center px-2">
          <InteractionUI
            as="button"
            type="button"
            className={cn(
              'app-chrome-header-title app-chrome-no-drag pointer-events-auto max-w-[min(100%,42%)] truncate border-0 bg-transparent px-1.5 py-1 font-semibold tracking-tight cursor-pointer'
            )}
            style={{
              color: headerTitle.color,
              fontSize: `${headerTitle.fontSizePx}px`,
              lineHeight: 1.2
            }}
            captureOnHover={captureOnHover}
            data-toolbar-action={CHROME_TOOLBAR_ACTIONS.editHeaderTitle}
            aria-label="내 캘린더 이름 편집"
            title={loggedIn ? `${headerTitle.text} (클릭하여 편집)` : headerTitle.text}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              runHeaderTitleEdit()
            }}
          >
            {headerTitle.text}
          </InteractionUI>
        </div>
      ) : null}

      {periodToolbar}

      <div className="app-chrome-auth app-chrome-no-drag relative z-10 flex min-w-0 flex-nowrap items-center justify-end">
        {loggedIn && canHideToTray ? (
          <InteractionUI
            ref={minimizeButtonRef}
            as="button"
            type="button"
            className={cn('app-chrome-minimize', minimizeConfirm.armed && 'is-armed')}
            captureOnHover={captureOnHover}
            data-toolbar-action={CHROME_TOOLBAR_ACTIONS.minimizeToTray}
            aria-label={
              minimizeConfirm.armed
                ? `${minimizeConfirm.seconds}초 — 한 번 더 누르면 트레이로 최소화`
                : '트레이로 최소화'
            }
            title={
              minimizeConfirm.armed
                ? `${CONFIRM_SECONDS}초 안에 한 번 더 누르면 트레이로 최소화합니다`
                : '트레이로 최소화 — 두 번 눌러 확인 (트레이 아이콘으로 다시 열기)'
            }
            disabled={logoutPending}
            onBlur={minimizeConfirm.cancel}
            onKeyDown={(event) => {
              if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
            }}
            onClick={handleMinimizePress}
          >
            {minimizeConfirm.armed ? (
              <span aria-live="polite">{minimizeConfirm.seconds}</span>
            ) : (
              <MinimizeIcon size={18} />
            )}
          </InteractionUI>
        ) : null}
        <InteractionUI
          ref={authButtonRef}
          as="button"
          className={cn(
            loggedIn
              ? cn('app-chrome-logout app-chrome-close', logoutArmed && 'is-armed')
              : cn(actionBtnBase, 'bg-gcal-blue-soft hover:bg-[#d2e3fc] dark:hover:bg-gcal-surface-2')
          )}
          captureOnHover={captureOnHover}
          data-toolbar-action={CHROME_TOOLBAR_ACTIONS.authToggle}
          disabled={logoutPending}
          aria-label={
            !loggedIn
              ? undefined
              : logoutPending
                ? '로그아웃 중'
                : logoutArmed
                  ? `${authLabel}초 — 한 번 더 누르면 로그아웃`
                  : '로그아웃'
          }
          title={!loggedIn ? '로그인' : logoutPending ? '로그아웃 중…' : logoutArmed
            ? `${CONFIRM_SECONDS}초 안에 한 번 더 누르면 로그아웃합니다`
            : `${user ? `${user.loginId} ` : ''}로그아웃 — 두 번 눌러 확인`}
          onBlur={logoutConfirm.cancel}
          onKeyDown={(event) => {
            if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
          }}
          onClick={() => { void handleAuthPress() }}
        >
          {loggedIn && !logoutArmed && !logoutPending ? (
            <CloseIcon size={18} />
          ) : (
            <span aria-live="polite">{authLabel}</span>
          )}
        </InteractionUI>
      </div>
    </div>
  )
}
