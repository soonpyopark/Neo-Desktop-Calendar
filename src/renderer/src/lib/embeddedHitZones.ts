import { CHROME_TOOLBAR_ACTIONS, EMBEDDED_INTERACTIVE_ACTION } from '../../../shared/ipc'

export type EmbeddedHitRect = {
  x: number
  y: number
  width: number
  height: number
}

export type EmbeddedHitZone = EmbeddedHitRect & {
  action: string
}

/** Surfaces that block day-cell clicks while WorkerW-embedded. */
export const EMBEDDED_CAPTURE_SELECTOR = [
  '.app-dialog-root',
  '[data-embedded-capture]',
  '.neo-cal-shell--login-only'
].join(', ')

/** Login wall needs keyboard focus; dialogs use the hit-zone click hook instead. */
export const EMBEDDED_KEYBOARD_CAPTURE_SELECTOR = '.neo-cal-shell--login-only'

const CONTROL_SELECTOR = [
  '[data-toolbar-action]',
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="option"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="link"]'
].join(', ')

const SCAN_ROOT_SELECTOR = [
  '.neo-cal-shell',
  '.app-dialog-root',
  '.header-toolbar-more-menu',
  '[data-embedded-capture]',
  '.desktop-recovery-banner',
  '.mdc-login-page',
  '.mdc-login-backdrop'
].join(', ')

const CLICK_TARGET_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="option"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="link"]',
  '[data-toolbar-action]',
  'label'
].join(', ')

export function isEmbeddedClickCaptureActive(): boolean {
  return Boolean(document.querySelector(EMBEDDED_CAPTURE_SELECTOR))
}

export function isEmbeddedKeyboardCaptureActive(): boolean {
  return Boolean(document.querySelector(EMBEDDED_KEYBOARD_CAPTURE_SELECTOR))
}

function isVisibleControl(el: HTMLElement): boolean {
  if (el instanceof HTMLButtonElement && el.disabled) return false
  if (el instanceof HTMLInputElement && el.disabled) return false
  if (el instanceof HTMLSelectElement && el.disabled) return false
  if (el instanceof HTMLTextAreaElement && el.disabled) return false
  if (el.getAttribute('aria-hidden') === 'true') return false
  if (el.closest('.day-cell')) return false
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return false
  }
  const rect = el.getBoundingClientRect()
  return rect.width >= 1 && rect.height >= 1
}

function defaultRect(el: HTMLElement): EmbeddedHitRect | null {
  const rect = el.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return null
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  }
}

function padRect(rect: EmbeddedHitRect, padX: number, padY: number): EmbeddedHitRect {
  return {
    x: rect.x - padX,
    y: rect.y - padY,
    width: rect.width + padX * 2,
    height: rect.height + padY * 2
  }
}

/**
 * Publish every visible interactive control for WorkerW click forwarding.
 * New toolbar / dialog / overlay buttons work without a per-feature allowlist.
 * Day cells stay on the day-click bridge.
 */
export function collectEmbeddedInteractiveZones(
  rectForToolbar: (el: HTMLElement) => EmbeddedHitRect | null
): EmbeddedHitZone[] {
  const seen = new Set<HTMLElement>()
  const zones: EmbeddedHitZone[] = []
  const roots = Array.from(document.querySelectorAll<HTMLElement>(SCAN_ROOT_SELECTOR))
  const candidates: HTMLElement[] = []
  for (const root of roots) {
    if (root.matches(CONTROL_SELECTOR)) candidates.push(root)
    candidates.push(...Array.from(root.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)))
  }

  for (const el of candidates) {
    if (seen.has(el)) continue
    seen.add(el)
    if (!isVisibleControl(el)) continue

    const inPeriodChrome = Boolean(
      el.closest('[data-shell-chrome="period-header"], .header-period-row')
    )
    const rect = inPeriodChrome ? rectForToolbar(el) : defaultRect(el)
    if (!rect) continue

    const action = el.dataset.toolbarAction?.trim() || EMBEDDED_INTERACTIVE_ACTION
    let zone = { ...rect, action }
    if (el.classList.contains('year-month-title')) {
      zone = { ...padRect(rect, 0, 4), action }
    } else if (action === CHROME_TOOLBAR_ACTIONS.editHeaderTitle) {
      zone = { ...padRect(rect, 6, 8), action }
    }
    zones.push(zone)
  }
  return zones
}

export function collectEmbeddedCaptureExcludeRects(): EmbeddedHitRect[] {
  return Array.from(document.querySelectorAll<HTMLElement>(EMBEDDED_CAPTURE_SELECTOR)).flatMap(
    (el) => {
      const rect = defaultRect(el)
      return rect ? [rect] : []
    }
  )
}

function resolveClickTarget(start: Element): HTMLElement | null {
  const target = start.closest<HTMLElement>(CLICK_TARGET_SELECTOR)
  if (!target) return null
  if (target instanceof HTMLLabelElement) {
    const labeled =
      (target.htmlFor ? document.getElementById(target.htmlFor) : null) ??
      target.querySelector<HTMLElement>('button, input, select, textarea')
    return labeled ?? target
  }
  return target
}

/** Synthesize a click at a WorkerW-forwarded client point. */
export function clickEmbeddedInteractiveAt(clientX: number, clientY: number): boolean {
  const el = document.elementFromPoint(clientX, clientY)
  if (!(el instanceof Element)) return false
  if (el.closest('.day-cell') && !el.closest(EMBEDDED_CAPTURE_SELECTOR)) return false

  const target = resolveClickTarget(el)
  if (!target) return false
  if (target instanceof HTMLButtonElement && target.disabled) return false
  if (target instanceof HTMLInputElement && target.disabled) return false

  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    target.focus()
  }
  target.click()
  return true
}
