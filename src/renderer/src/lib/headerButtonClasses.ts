/**
 * Header / period-toolbar button classes — neutral chrome; active via
 * `aria-pressed` CSS or the active helpers below.
 */

export const iconBtnClass =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-transparent text-gcal-muted transition-colors hover:bg-gcal-surface-2 hover:text-gcal-heading'

export const iconBtnDisabledClass =
  'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent'

/** Default square toolbar control (h-7). */
export const toolbarIconBtnClass =
  'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent text-gcal-muted transition-colors hover:bg-gcal-surface-2 hover:text-gcal-heading disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent'

export const toolbarIconBtnActiveClass =
  'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent bg-gcal-blue-soft text-gcal-blue-dark transition-colors hover:bg-gcal-blue-soft disabled:cursor-not-allowed disabled:opacity-40'

/** Hide-all / hide-completed when engaged. */
export const toolbarIconBtnDangerActiveClass =
  'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent bg-gcal-red-soft text-[#b71c1c] transition-colors hover:bg-gcal-red-soft dark:text-[#fce8e6] disabled:cursor-not-allowed disabled:opacity-40'

/** Text label buttons (오늘). */
export const toolbarTextBtnClass =
  'inline-flex h-7 shrink-0 items-center justify-center rounded-md border border-transparent px-2.5 text-xs font-medium text-gcal-heading transition-colors hover:bg-gcal-surface-2 disabled:cursor-not-allowed disabled:opacity-40'

export const periodTitleClass =
  'm-0 text-[19px] font-semibold leading-7 tracking-tight text-gcal-heading'

export const actionBtnBase =
  'inline-flex h-9 shrink-0 items-center justify-center rounded-md border border-gcal-border px-2 text-xs font-semibold text-gcal-heading disabled:cursor-not-allowed disabled:opacity-40 sm:min-w-[72px] sm:px-3 sm:text-sm'

export const headerShellClass =
  'relative z-[60] flex shrink-0 flex-col gap-2 border-b border-gcal-border-light px-4 py-2 neo-mdc-chrome'

export const footerShellClass =
  'relative z-20 flex shrink-0 items-center justify-between gap-3 border-t border-gcal-grid-line px-4 py-2 neo-mdc-chrome'

/* —— Compatibility aliases (same visual language) —— */

export const desktopModeIconBtnClass = toolbarIconBtnClass
export const densityIconBtnClass = toolbarIconBtnClass
export const navBtnClass = toolbarIconBtnClass
export const yearNavBtnClass = toolbarIconBtnClass
export const viewModeIconBtnClass = toolbarIconBtnClass
export const viewModeIconBtnActiveClass = toolbarIconBtnActiveClass
export const softBlueIconBtnClass = toolbarIconBtnClass
export const softBlueIconBtnActiveClass = toolbarIconBtnActiveClass
export const softRedIconBtnActiveClass = toolbarIconBtnDangerActiveClass
export const softBlueIconBtnMutedClass = 'opacity-45 hover:opacity-70'
export const dayListPreviewIconBtnClass = toolbarIconBtnClass
export const dayListPreviewIconBtnActiveClass = toolbarIconBtnActiveClass
export const todayBtnClass = toolbarTextBtnClass
export const todayIconBtnClass = toolbarIconBtnClass
