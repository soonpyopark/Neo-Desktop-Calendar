import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement
} from 'react'
import { InteractionUI } from './InteractionUI'
import { clampFixedPosition } from '../lib/popoverPosition'
import { CHROME_TOOLBAR_ACTIONS, PERIOD_TOOLBAR_ACTIONS } from '../../../shared/ipc'
import {
  toolbarIconBtnActiveClass,
  toolbarIconBtnClass,
  toolbarIconBtnDangerActiveClass,
  iconBtnDisabledClass
} from '../lib/headerButtonClasses'
import {
  DesktopModeIcon,
  ExportIcon,
  HelpIcon,
  HideCompletedCheckIcon,
  HideEventsEyeIcon,
  MoreHorizIcon,
  ResetWindowSizeIcon,
  WebBrowserIcon,
  WindowModeIcon
} from './CalendarHeaderIcons'

function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

const LOGIN_REQUIRED_TITLE = '로그인 후 사용할 수 있습니다'
const LOGIN_MUTED_CLASS = 'cursor-not-allowed opacity-40'
const VIEWPORT_PAD = 5

export type HeaderToolbarMoreMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** After the fixed flyout is measured — republish WorkerW toolbar hit zones. */
  onMenuLaidOut?: () => void
  captureOnHover: boolean
  canEdit: boolean
  requireEdit: () => boolean
  eventsHidden: boolean
  completedHidden: boolean
  completedShowCheckMark: boolean
  completedShowStrikethrough: boolean
  onToggleEvents: () => void
  onToggleCompleted: () => void
  onToggleCompletedShowCheckMark: () => void
  onToggleCompletedShowStrikethrough: () => void
  webEditUrl: string | null | undefined
  /** True when the URL points at the agent server (not this PC’s local web server). */
  webEditIsAgent?: boolean
  onOpenWebEditor: () => void
  eventDensity: number
  eventLetterWidth: number
  eventLetterSpacing: number
  densityMin: number
  densityMax: number
  letterWidthMin: number
  letterWidthMax: number
  letterSpacingMin: number
  letterSpacingMax: number
  onDensityDown: () => void
  onDensityUp: () => void
  onDensityReset: () => void
  onLetterWidthDown: () => void
  onLetterWidthUp: () => void
  onLetterWidthReset: () => void
  onLetterSpacingDown: () => void
  onLetterSpacingUp: () => void
  onLetterSpacingReset: () => void
  exporting: boolean
  settingsOpen: boolean
  searchOpen: boolean
  exportOptionsOpen: boolean
  onOpenExport: () => void
  footerHelpOpen: boolean
  onOpenFooterHelp: () => void
  supportsDesktopEmbed: boolean
  mode: 'desktop' | 'window' | string
  modeBusy: boolean
  switchReady: boolean
  embedded?: boolean
  onEnterDesktop: () => void
  onEnterWindow: () => void
  isBrowserHost: boolean
  canResetAppearance: boolean
  onResetAppearance: () => void
}

export function HeaderToolbarMoreMenu(props: HeaderToolbarMoreMenuProps): ReactElement {
  const {
    open,
    onOpenChange,
    onMenuLaidOut,
    captureOnHover,
    canEdit,
    requireEdit,
    eventsHidden,
    completedHidden,
    completedShowCheckMark,
    completedShowStrikethrough,
    onToggleEvents,
    onToggleCompleted,
    onToggleCompletedShowCheckMark,
    onToggleCompletedShowStrikethrough,
    webEditUrl,
    webEditIsAgent = false,
    onOpenWebEditor,
    eventDensity,
    eventLetterWidth,
    eventLetterSpacing,
    densityMin,
    densityMax,
    letterWidthMin,
    letterWidthMax,
    letterSpacingMin,
    letterSpacingMax,
    onDensityDown,
    onDensityUp,
    onDensityReset,
    onLetterWidthDown,
    onLetterWidthUp,
    onLetterWidthReset,
    onLetterSpacingDown,
    onLetterSpacingUp,
    onLetterSpacingReset,
    exporting,
    settingsOpen,
    searchOpen,
    exportOptionsOpen,
    onOpenExport,
    footerHelpOpen,
    onOpenFooterHelp,
    supportsDesktopEmbed,
    mode,
    modeBusy,
    switchReady,
    embedded,
    onEnterDesktop,
    onEnterWindow,
    isBrowserHost,
    canResetAppearance,
    onResetAppearance
  } = props

  const rootRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const onMenuLaidOutRef = useRef(onMenuLaidOut)
  onMenuLaidOutRef.current = onMenuLaidOut
  const [menuStyle, setMenuStyle] = useState<CSSProperties | null>(null)

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(null)
      return
    }
    const place = (): void => {
      const trigger = rootRef.current?.querySelector('button')
      const menu = menuRef.current
      if (!trigger || !menu) return
      const ar = trigger.getBoundingClientRect()
      const width = menu.offsetWidth || 280
      const height = menu.offsetHeight || 240
      let left = ar.right - width
      let top = ar.bottom + 6
      const clamped = clampFixedPosition({
        left,
        top,
        width,
        height,
        padding: VIEWPORT_PAD
      })
      setMenuStyle({
        position: 'fixed',
        left: Math.round(clamped.left),
        top: Math.round(clamped.top),
        zIndex: 85
      })
      // Hit zones must use the final fixed box (parent effect may have run earlier).
      onMenuLaidOutRef.current?.()
    }
    place()
    const raf = requestAnimationFrame(() => {
      place()
      onMenuLaidOutRef.current?.()
    })
    window.addEventListener('resize', place)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', place)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    // Close via Esc / ⋯ toggle / exclusive open of another panel / a click anywhere else in the app.
    // Clicks inside the menu (toggles stay open) and its trigger are ignored; the trigger toggles itself.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onOpenChange(false)
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (rootRef.current?.contains(target)) return
      // Confirm / alert dialogs spawned from a menu action must not dismiss the menu underneath.
      if (target.closest('.app-dialog-root')) return
      onOpenChange(false)
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [open, onOpenChange])

  const iconBtn = toolbarIconBtnClass
  const closeAfter = (fn: () => void): void => {
    fn()
    onOpenChange(false)
  }

  return (
    <div ref={rootRef} className="header-toolbar-more">
      <InteractionUI
        as="button"
        type="button"
        className={cn(iconBtn, open && toolbarIconBtnActiveClass)}
        captureOnHover={captureOnHover}
        data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.moreMenu}
        aria-label="더보기"
        aria-expanded={open}
        aria-haspopup="menu"
        title="더보기"
        onClick={() => onOpenChange(!open)}
      >
        <MoreHorizIcon />
      </InteractionUI>

      {open ? (
        <div
          ref={menuRef}
          className="header-toolbar-more-menu interaction-ui shell-solid-surface"
          style={menuStyle ?? { position: 'fixed', visibility: 'hidden' }}
          role="menu"
          aria-label="추가 도구"
        >
          <div className="header-toolbar-more-section" role="group" aria-label="일정 표시">
            <InteractionUI
              as="button"
              type="button"
              role="menuitemcheckbox"
              className={cn(
                'header-toolbar-more-row',
                eventsHidden && 'is-danger',
                !canEdit && LOGIN_MUTED_CLASS
              )}
              captureOnHover={captureOnHover}
              data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.toggleEvents}
              aria-checked={eventsHidden}
              title={!canEdit ? LOGIN_REQUIRED_TITLE : undefined}
              onClick={() => {
                if (!requireEdit()) return
                onToggleEvents()
              }}
            >
              <span className={cn(iconBtn, eventsHidden && toolbarIconBtnDangerActiveClass)}>
                <HideEventsEyeIcon open={!eventsHidden} />
              </span>
              <span>{eventsHidden ? '모든 일정 보이기' : '모든 일정 숨기기'}</span>
            </InteractionUI>
            <InteractionUI
              as="button"
              type="button"
              role="menuitemcheckbox"
              className={cn(
                'header-toolbar-more-row',
                completedHidden && 'is-danger',
                !canEdit && LOGIN_MUTED_CLASS
              )}
              captureOnHover={captureOnHover}
              data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.toggleCompleted}
              aria-checked={completedHidden}
              title={!canEdit ? LOGIN_REQUIRED_TITLE : undefined}
              onClick={() => {
                if (!requireEdit()) return
                onToggleCompleted()
              }}
            >
              <span className={cn(iconBtn, completedHidden && toolbarIconBtnDangerActiveClass)}>
                <HideCompletedCheckIcon checked={completedHidden} />
              </span>
              <span>{completedHidden ? '완료 일정 보이기' : '완료 일정 숨기기'}</span>
            </InteractionUI>
            <InteractionUI
              as="button"
              type="button"
              role="menuitemcheckbox"
              className={cn(
                'header-toolbar-more-row',
                completedShowCheckMark && 'is-danger',
                !canEdit && LOGIN_MUTED_CLASS
              )}
              captureOnHover={captureOnHover}
              data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.toggleCompletedShowCheckMark}
              aria-checked={completedShowCheckMark}
              title={
                !canEdit
                  ? LOGIN_REQUIRED_TITLE
                  : completedShowCheckMark
                    ? '완료 일정의 체크 아이콘 표시를 끕니다'
                    : '완료 일정의 마크를 체크 아이콘으로 표시합니다'
              }
              onClick={() => {
                if (!requireEdit()) return
                onToggleCompletedShowCheckMark()
              }}
            >
              <span
                className={cn(iconBtn, completedShowCheckMark && toolbarIconBtnDangerActiveClass)}
              >
                <HideCompletedCheckIcon checked={completedShowCheckMark} />
              </span>
              <span>
                {completedShowCheckMark
                  ? '완료 일정 체크 표시 끄기'
                  : '완료 일정 체크 표시 켜기'}
              </span>
            </InteractionUI>
            <InteractionUI
              as="button"
              type="button"
              role="menuitemcheckbox"
              className={cn(
                'header-toolbar-more-row',
                completedShowStrikethrough && 'is-danger',
                !canEdit && LOGIN_MUTED_CLASS
              )}
              captureOnHover={captureOnHover}
              data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.toggleCompletedShowStrikethrough}
              aria-checked={completedShowStrikethrough}
              title={
                !canEdit
                  ? LOGIN_REQUIRED_TITLE
                  : completedShowStrikethrough
                    ? '완료 일정 제목 취소선을 끕니다'
                    : '완료 일정 제목에 취소선을 표시합니다'
              }
              onClick={() => {
                if (!requireEdit()) return
                onToggleCompletedShowStrikethrough()
              }}
            >
              <span
                className={cn(
                  iconBtn,
                  completedShowStrikethrough && toolbarIconBtnDangerActiveClass
                )}
                aria-hidden
              >
                <svg viewBox="0 0 24 24" width="18" height="18" focusable="false">
                  <path
                    fill="currentColor"
                    d="M4 11h16v2H4v-2zm3.5-4h9v1.5h-9V7zm0 9.5h9V18h-9v-1.5z"
                  />
                </svg>
              </span>
              <span>
                {completedShowStrikethrough
                  ? '완료 일정 취소선 끄기'
                  : '완료 일정 취소선 켜기'}
              </span>
            </InteractionUI>
            <InteractionUI
              as="button"
              type="button"
              role="menuitem"
              className={cn(
                'header-toolbar-more-row',
                (!canEdit || !webEditUrl) && LOGIN_MUTED_CLASS
              )}
              captureOnHover={captureOnHover}
              data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.webEditor}
              disabled={canEdit && !webEditUrl}
              title={
                !canEdit
                  ? LOGIN_REQUIRED_TITLE
                  : webEditUrl
                    ? webEditIsAgent
                      ? `에이전트 서버에서 편집 (${webEditUrl})`
                      : `이 PC 웹 서버에서 편집 (${webEditUrl})`
                    : '로컬 웹 서버가 꺼져 있습니다 (.env의 PORT 확인)'
              }
              onClick={() => {
                if (!requireEdit() || !webEditUrl) return
                closeAfter(onOpenWebEditor)
              }}
            >
              <span className={iconBtn}>
                <WebBrowserIcon />
              </span>
              <span>브라우저에서 편집</span>
            </InteractionUI>
          </div>

          <div className="header-toolbar-more-section" role="group" aria-label="글자 옵션">
            <p className="header-toolbar-more-label">글자</p>
            <div className="header-toolbar-more-adjust">
              <div className="header-toolbar-more-adjust-row" role="group" aria-label="크기">
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(iconBtn, iconBtnDisabledClass, !canEdit && LOGIN_MUTED_CLASS)}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.densityDown}
                  disabled={!canEdit || eventDensity <= densityMin}
                  aria-label="일정 글자·막대 작게"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `일정 작게 (${eventDensity.toFixed(1)})`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onDensityDown()
                  }}
                >
                  −
                </InteractionUI>
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(
                    'header-toolbar-more-adjust-label',
                    !canEdit && LOGIN_MUTED_CLASS
                  )}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.densityReset}
                  disabled={!canEdit}
                  aria-label="크기 기본값으로"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `크기 기본값 (${eventDensity.toFixed(1)} → 기본)`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onDensityReset()
                  }}
                >
                  크기
                </InteractionUI>
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(iconBtn, iconBtnDisabledClass, !canEdit && LOGIN_MUTED_CLASS)}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.densityUp}
                  disabled={!canEdit || eventDensity >= densityMax}
                  aria-label="일정 글자·막대 크게"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `일정 크게 (${eventDensity.toFixed(1)})`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onDensityUp()
                  }}
                >
                  +
                </InteractionUI>
              </div>
              <div className="header-toolbar-more-adjust-row" role="group" aria-label="너비">
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(iconBtn, iconBtnDisabledClass, !canEdit && LOGIN_MUTED_CLASS)}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.letterWidthDown}
                  disabled={!canEdit || eventLetterWidth <= letterWidthMin}
                  aria-label="일정 글자 너비 좁히기"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `글자 너비 좁히기 (${eventLetterWidth.toFixed(2)})`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onLetterWidthDown()
                  }}
                >
                  −
                </InteractionUI>
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(
                    'header-toolbar-more-adjust-label',
                    !canEdit && LOGIN_MUTED_CLASS
                  )}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.letterWidthReset}
                  disabled={!canEdit}
                  aria-label="너비 기본값으로"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `너비 기본값 (${eventLetterWidth.toFixed(2)} → 기본)`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onLetterWidthReset()
                  }}
                >
                  너비
                </InteractionUI>
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(iconBtn, iconBtnDisabledClass, !canEdit && LOGIN_MUTED_CLASS)}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.letterWidthUp}
                  disabled={!canEdit || eventLetterWidth >= letterWidthMax}
                  aria-label="일정 글자 너비 넓히기"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `글자 너비 넓히기 (${eventLetterWidth.toFixed(2)})`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onLetterWidthUp()
                  }}
                >
                  +
                </InteractionUI>
              </div>
              <div className="header-toolbar-more-adjust-row" role="group" aria-label="자간">
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(iconBtn, iconBtnDisabledClass, !canEdit && LOGIN_MUTED_CLASS)}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.letterSpacingDown}
                  disabled={!canEdit || eventLetterSpacing <= letterSpacingMin}
                  aria-label="일정 자간 좁히기"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `자간 좁히기 (${eventLetterSpacing.toFixed(2)}em)`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onLetterSpacingDown()
                  }}
                >
                  −
                </InteractionUI>
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(
                    'header-toolbar-more-adjust-label',
                    !canEdit && LOGIN_MUTED_CLASS
                  )}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.letterSpacingReset}
                  disabled={!canEdit}
                  aria-label="자간 기본값으로"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `자간 기본값 (${eventLetterSpacing.toFixed(2)}em → 기본)`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onLetterSpacingReset()
                  }}
                >
                  자간
                </InteractionUI>
                <InteractionUI
                  as="button"
                  type="button"
                  className={cn(iconBtn, iconBtnDisabledClass, !canEdit && LOGIN_MUTED_CLASS)}
                  captureOnHover={captureOnHover}
                  data-toolbar-action={PERIOD_TOOLBAR_ACTIONS.letterSpacingUp}
                  disabled={!canEdit || eventLetterSpacing >= letterSpacingMax}
                  aria-label="일정 자간 넓히기"
                  title={
                    !canEdit
                      ? LOGIN_REQUIRED_TITLE
                      : `자간 넓히기 (${eventLetterSpacing.toFixed(2)}em)`
                  }
                  onClick={() => {
                    if (!requireEdit()) return
                    onLetterSpacingUp()
                  }}
                >
                  +
                </InteractionUI>
              </div>
            </div>
          </div>

          <div className="header-toolbar-more-section" role="group" aria-label="창 모드">
            {supportsDesktopEmbed ? (
              <InteractionUI
                as="button"
                type="button"
                role="menuitemradio"
                className={cn('header-toolbar-more-row', mode === 'desktop' && 'is-active')}
                captureOnHover={captureOnHover}
                data-toolbar-action={CHROME_TOOLBAR_ACTIONS.enterDesktop}
                aria-checked={mode === 'desktop'}
                disabled={modeBusy || mode === 'desktop' || !switchReady}
                title={
                  mode === 'desktop'
                    ? embedded
                      ? '바탕화면 모드 — 아이콘 아래'
                      : '바탕화면 모드 — 고정 대기 중'
                    : !switchReady
                      ? '잠시만 기다려 주세요'
                      : '바탕화면에 고정 (아이콘 아래로 들어감)'
                }
                onClick={() => {
                  if (!switchReady || modeBusy || mode === 'desktop') return
                  closeAfter(onEnterDesktop)
                }}
              >
                <span className={cn(iconBtn, mode === 'desktop' && toolbarIconBtnActiveClass)}>
                  <DesktopModeIcon />
                </span>
                <span>바탕화면 모드</span>
              </InteractionUI>
            ) : null}
            <InteractionUI
              as="button"
              type="button"
              role="menuitemradio"
              className={cn('header-toolbar-more-row', mode === 'window' && 'is-active')}
              captureOnHover={captureOnHover}
              data-toolbar-action={CHROME_TOOLBAR_ACTIONS.enterWindow}
              aria-checked={mode === 'window'}
              disabled={modeBusy || mode === 'window' || !switchReady}
              title={!switchReady ? '잠시만 기다려 주세요' : '창 모드 — 이동·크기조절 가능'}
              onClick={() => {
                if (!switchReady || modeBusy || mode === 'window') return
                closeAfter(onEnterWindow)
              }}
            >
              <span className={cn(iconBtn, mode === 'window' && toolbarIconBtnActiveClass)}>
                <WindowModeIcon />
              </span>
              <span>창 모드(창 크기 조절 가능)</span>
            </InteractionUI>
            {isBrowserHost || window.neoCalendar?.resetWindowSize ? (
              <InteractionUI
                as="button"
                type="button"
                role="menuitem"
                className={cn('header-toolbar-more-row', !canResetAppearance && LOGIN_MUTED_CLASS)}
                captureOnHover={captureOnHover}
                data-toolbar-action={CHROME_TOOLBAR_ACTIONS.resetWindowSize}
                disabled={modeBusy || !canResetAppearance}
                title={
                  isBrowserHost
                    ? canEdit
                      ? '일정 글자 크기·자간·장평을 기본값으로 초기화'
                      : LOGIN_REQUIRED_TITLE
                    : '달력 창 크기를 기본값으로 초기화'
                }
                onClick={() => {
                  if (modeBusy || !canResetAppearance) return
                  closeAfter(onResetAppearance)
                }}
              >
                <span className={iconBtn}>
                  <ResetWindowSizeIcon />
                </span>
                <span>{isBrowserHost ? '글자 모양 초기화' : '크기 초기화(창)'}</span>
              </InteractionUI>
            ) : null}
          </div>

          <div className="header-toolbar-more-section" role="group" aria-label="도구">
            <InteractionUI
              as="button"
              type="button"
              role="menuitem"
              className={cn(
                'header-toolbar-more-row',
                (!canEdit || exporting || settingsOpen || searchOpen) && LOGIN_MUTED_CLASS
              )}
              captureOnHover={captureOnHover}
              data-toolbar-action={CHROME_TOOLBAR_ACTIONS.export}
              aria-pressed={exportOptionsOpen}
              disabled={canEdit ? exporting || settingsOpen || searchOpen : false}
              title={!canEdit ? LOGIN_REQUIRED_TITLE : '내려받기'}
              onClick={() => {
                if (!requireEdit()) return
                if (exporting || settingsOpen || searchOpen) return
                closeAfter(onOpenExport)
              }}
            >
              <span className={iconBtn}>
                <ExportIcon />
              </span>
              <span>내려받기</span>
            </InteractionUI>
            <InteractionUI
              as="button"
              type="button"
              role="menuitem"
              className="header-toolbar-more-row"
              captureOnHover={captureOnHover}
              data-toolbar-action={CHROME_TOOLBAR_ACTIONS.footerHelp}
              aria-pressed={footerHelpOpen}
              title="도움말 — 모든 푸터 힌트"
              onClick={() => closeAfter(onOpenFooterHelp)}
            >
              <span className={iconBtn}>
                <HelpIcon />
              </span>
              <span>도움말</span>
            </InteractionUI>
          </div>
        </div>
      ) : null}
    </div>
  )
}
