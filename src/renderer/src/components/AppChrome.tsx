import { useEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react'
import { InteractionUI } from './InteractionUI'
import { APP_NAME, APP_VERSION } from '../../../shared/constants'
import { actionBtnBase } from '../lib/headerButtonClasses'
import type { HeaderTitleOptions } from '../../../shared/calendarTypes'
import { normalizeHeaderTitle } from '../../../shared/headerTitle'
import type { AuthUser, LaunchMode } from '../../../shared/ipc'
import { CHROME_TOOLBAR_ACTIONS } from '../../../shared/ipc'

const LOGOUT_CONFIRM_SECONDS = 3

function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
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
  const [logoutUntil, setLogoutUntil] = useState<number | null>(null)
  const [logoutSeconds, setLogoutSeconds] = useState(LOGOUT_CONFIRM_SECONDS)
  const [logoutPending, setLogoutPending] = useState(false)
  const logoutArmed = loggedIn && logoutUntil !== null
  const authLabel = !loggedIn ? '로그인' : logoutPending ? '…' : logoutArmed ? `YES(${logoutSeconds})` : '로그아웃'

  useEffect(() => {
    setLogoutUntil(null)
  }, [loggedIn, user?.loginId, collapsed, mode, embedded])

  useEffect(() => {
    if (logoutUntil === null) return
    const reset = (): void => setLogoutUntil(null)
    const onOutsideClick = ({ target }: MouseEvent): void => {
      if (target instanceof Node && !authButtonRef.current?.contains(target)) reset()
    }
    const onKeyDown = ({ key }: KeyboardEvent): void => {
      if (key === 'Escape') reset()
    }
    let timer: number
    const tick = (): void => {
      const remaining = logoutUntil - Date.now()
      if (remaining <= 0) {
        reset()
        return
      }
      const seconds = Math.ceil(remaining / 1000)
      setLogoutSeconds(seconds)
      timer = window.setTimeout(tick, remaining - (seconds - 1) * 1000)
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
  }, [logoutUntil])

  const handleAuthPress = async (): Promise<void> => {
    if (logoutPending) return
    if (!loggedIn) {
      await onAuthToggle()
      return
    }
    if (logoutUntil === null || Date.now() >= logoutUntil) {
      setLogoutSeconds(LOGOUT_CONFIRM_SECONDS)
      setLogoutUntil(Date.now() + LOGOUT_CONFIRM_SECONDS * 1000)
      return
    }
    setLogoutUntil(null)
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
        <div className="app-chrome-brand-label flex min-w-0 items-baseline gap-1.5 text-[22px] tracking-tight text-gcal-muted">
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
        <div className="app-chrome-header-title-slot pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-2">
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
        <InteractionUI
          ref={authButtonRef}
          as="button"
          className={cn(
            actionBtnBase,
            loggedIn && 'app-chrome-logout',
            logoutArmed
              ? 'bg-gcal-red-soft'
              : 'bg-gcal-blue-soft hover:bg-[#d2e3fc] dark:hover:bg-gcal-surface-2'
          )}
          captureOnHover={captureOnHover}
          data-toolbar-action={CHROME_TOOLBAR_ACTIONS.authToggle}
          disabled={logoutPending}
          aria-label={logoutPending ? '로그아웃 중' : logoutArmed ? `${authLabel} — 로그아웃 확인` : undefined}
          title={!loggedIn ? '로그인' : logoutPending ? '로그아웃 중…' : logoutArmed
            ? '3초 안에 한 번 더 누르면 로그아웃합니다'
            : `${user ? `${user.loginId} ` : ''}로그아웃 — 두 번 눌러 확인`}
          onBlur={() => setLogoutUntil(null)}
          onKeyDown={(event) => {
            if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
          }}
          onClick={() => { void handleAuthPress() }}
        >
          <span aria-live="polite">{authLabel}</span>
        </InteractionUI>
      </div>
    </div>
  )
}
