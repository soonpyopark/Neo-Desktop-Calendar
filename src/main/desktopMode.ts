import { BrowserWindow } from 'electron'
import { DEFAULT_WIDGET_BOUNDS, MIN_WIDGET_HEIGHT, MIN_WIDGET_WIDTH } from '../shared/constants'
import type { DesktopEmbedIssue, LaunchMode, ModeStatus, WidgetBounds, WidgetDisplayPlacement } from '../shared/ipc'
import type { SettingsStore } from './settingsStore'
import {
  attachedDisplayCount,
  captureDisplayPlacement,
  centerOnCursorDisplay,
  defaultWidgetBoundsInWorkArea,
  displayForBounds,
  findDisplayForPlacement,
  normalizeBoundsToDisplay,
  placementHasFingerprint,
  resolveDisplayPlacement,
  sameWidgetBounds
} from './displayGeometry'
import {
  clearWallpaperPin,
  getDesktopShellIdentity,
  getWindowDipScreenBounds,
  getWorkerEmbedIssue,
  isExplorerDesktopReady,
  isWorkerEmbedded,
  resizePinnedWallpaper,
  setAsWallpaper
} from './wallpaper'
import { ensureGlobalMouseHook } from './globalMouseHook'
import { focusWindowForTextInput } from './windowFocus'

type DesktopModeOptions = {
  getWindow: () => BrowserWindow | null
  store: SettingsStore
  onModeChanged?: (status: ModeStatus) => void
  canAutoRetry?: () => boolean
  recreateRecoveryWindow?: () => void
  /** WorkerW modal / login wall is open — do not restore click-through. */
  keepMouseCapture?: () => boolean
}

/**
 * Desktop = WorkerW under-icons + click-through (or temporary unlocked).
 * Window = normal movable/resizable app window.
 *
 * Cold-start after desktop quit → unlocked; 10s idle → embed.
 * Window UI → 바탕화면 모드 → embed immediately.
 * Tray → 창 모드.
 */
export class DesktopModeController {
  private mode: LaunchMode = 'window'
  private lockedBounds: WidgetBounds | null = null
  /** Preferred monitor footprint — kept even when that display is temporarily offline. */
  private preferredPlacement: WidgetDisplayPlacement | null = null
  private modeSwitchAllowed = true
  private switchGateGeneration = 0
  private switchGateTimer: ReturnType<typeof setTimeout> | null = null
  private topologyTimer: ReturnType<typeof setTimeout> | null = null
  private topologyRetryTimer: ReturnType<typeof setTimeout> | null = null
  private bootSettleTimers: ReturnType<typeof setTimeout>[] = []
  private bootEmbedDeadlineTimer: ReturnType<typeof setTimeout> | null = null
  /** Cold-start / auto-start: wait for Explorer + preferred monitor before WorkerW. */
  private desktopRestoreAt = 0
  /** Idle/outside-click asked to embed, but the desktop host was not ready yet. */
  private pendingIdleEmbed = false
  private static readonly EMBED_WAIT_MS = 25_000
  private static readonly RETRY_DELAYS_MS = [1_000, 2_500, 5_000, 10_000]
  private recoveryIssue: DesktopEmbedIssue | null = null
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null
  private recoveryAttempt = 0
  private lastShellIdentity: string | null = null
  private attaching = false
  private trayHidden = false
  private inputLockedUntil = 0
  private inputUnlockTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * Unlocked desktop: WorkerW detached, footprint locked, real mouse/IME.
   * Used for cold-start after a desktop session (10s idle then embeds).
   */
  private interactionSuspended = false
  /**
   * After cold-start window restore, ignore non-forced enterDesktop briefly.
   * Prevents a cursor sitting on the desktop-mode button from burying the UI.
   */
  private blockDesktopEnterUntil = 0
  private readonly getWindow: () => BrowserWindow | null
  private readonly store: SettingsStore
  private readonly onModeChanged?: (status: ModeStatus) => void
  private readonly canAutoRetry?: () => boolean
  private readonly recreateRecoveryWindow?: () => void
  private readonly keepMouseCapture?: () => boolean

  constructor(options: DesktopModeOptions) {
    this.getWindow = options.getWindow
    this.store = options.store
    this.onModeChanged = options.onModeChanged
    this.canAutoRetry = options.canAutoRetry
    this.recreateRecoveryWindow = options.recreateRecoveryWindow
    this.keepMouseCapture = options.keepMouseCapture
  }

  private applyEmbeddedClickThrough(win: BrowserWindow): void {
    win.setIgnoreMouseEvents(!this.keepMouseCapture?.())
  }

  lockInput(ms: number): void {
    this.inputLockedUntil = Math.max(this.inputLockedUntil, Date.now() + ms)
    const win = this.getWindow()
    if (win && !win.isDestroyed()) {
      this.applyEmbeddedClickThrough(win)
    }
    if (this.inputUnlockTimer) clearTimeout(this.inputUnlockTimer)
    this.inputUnlockTimer = setTimeout(() => {
      this.inputUnlockTimer = null
      this.releaseInputWhenSafe()
    }, ms + 20)
  }

  private releaseInputWhenSafe(): void {
    const current = this.getWindow()
    if (!current || current.isDestroyed()) return
    if (Date.now() < this.inputLockedUntil) return

    if (this.mode === 'window') {
      current.setIgnoreMouseEvents(false)
      current.setAlwaysOnTop(false)
      current.show()
      current.focus()
      current.moveTop()
    } else if (this.interactionSuspended) {
      current.setIgnoreMouseEvents(false)
    } else {
      this.applyEmbeddedClickThrough(current)
    }
  }

  isInputLocked(): boolean {
    return Date.now() < this.inputLockedUntil
  }

  private armModeSwitchGate(ms = 280): void {
    this.modeSwitchAllowed = false
    this.switchGateGeneration += 1
    const generation = this.switchGateGeneration

    if (this.switchGateTimer) clearTimeout(this.switchGateTimer)

    this.onModeChanged?.(this.getStatus())

    this.switchGateTimer = setTimeout(() => {
      if (generation !== this.switchGateGeneration) return
      this.modeSwitchAllowed = true
      console.log('[desktop] Mode switch ready')
      this.onModeChanged?.(this.getStatus())
    }, ms)
  }

  private blurRendererChrome(): void {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return
    void win.webContents
      .executeJavaScript(
        `(() => { try { document.activeElement instanceof HTMLElement && document.activeElement.blur(); } catch {} })()`,
        true
      )
      .catch(() => undefined)
  }

  /**
   * After WorkerW attach + showInactive, pin HWND opacity to 1.
   * Header/shell transparency stays on CSS `--neo-*-opacity` (settings 일반).
   */
  private settleDesktopVisuals(win: BrowserWindow): void {
    try {
      win.setOpacity(1)
    } catch {
      /* ignore */
    }
  }

  private readStoredPlacement(): WidgetDisplayPlacement | null {
    const stored = this.store.getSettings().widget.displayPlacement
    return stored ? { ...stored } : null
  }

  /**
   * Normalize absolute bounds.
   * When `updatePreferred` is true (default), also remember the monitor as preferred.
   * Use `updatePreferred: false` for temporary hosts (preferred display offline).
   */
  private commitFootprint(
    bounds: WidgetBounds,
    options: { persist?: boolean; updatePreferred?: boolean; preserveBounds?: boolean } = {}
  ): WidgetBounds {
    const updatePreferred = options.updatePreferred !== false
    const next = options.preserveBounds || sameWidgetBounds(bounds, this.lockedBounds)
      ? bounds : normalizeBoundsToDisplay(bounds)
    this.lockedBounds = next
    if (updatePreferred) {
      this.preferredPlacement = captureDisplayPlacement(next, true)
    }
    if (options.persist !== false) {
      if (updatePreferred) {
        this.store.setWidget({
          launchMode: this.mode,
          bounds: next,
          displayPlacement: this.preferredPlacement
        })
      } else {
        this.store.setWidget({ launchMode: this.mode, bounds: next })
      }
    }
    return next
  }

  /** Resolve preferred monitor placement → absolute DIP bounds. */
  private resolveFootprint(fallback?: WidgetBounds | null): {
    bounds: WidgetBounds
    matchedPreferredDisplay: boolean
  } {
    const preferred = this.preferredPlacement ?? this.readStoredPlacement()
    const absolute =
      fallback ?? this.lockedBounds ?? this.store.getWidgetBounds() ?? DEFAULT_WIDGET_BOUNDS
    const resolved = resolveDisplayPlacement(preferred, absolute)
    this.lockedBounds = resolved.bounds
    if (resolved.matchedPreferredDisplay) {
      // Do not stamp a recycled Electron id as a new fingerprint while the
      // saved placement is still id-only and topology may be incomplete.
      if (!preferred || placementHasFingerprint(preferred) || attachedDisplayCount() > 1) {
        this.preferredPlacement = captureDisplayPlacement(resolved.bounds, true)
      } else if (!this.preferredPlacement) {
        this.preferredPlacement = preferred
      }
    } else if (!this.preferredPlacement && preferred) {
      this.preferredPlacement = preferred
    } else if (!this.preferredPlacement) {
      this.preferredPlacement = captureDisplayPlacement(resolved.bounds, true)
    }
    return {
      bounds: resolved.bounds,
      matchedPreferredDisplay: resolved.matchedPreferredDisplay
    }
  }

  getLaunchMode(): LaunchMode {
    return this.mode
  }

  isWorkerEmbedded(): boolean {
    return this.mode === 'desktop' && isWorkerEmbedded() && !this.interactionSuspended
  }

  isInteractionSuspended(): boolean {
    return this.interactionSuspended
  }

  getStatus(): ModeStatus {
    return {
      mode: this.mode,
      embedded: this.isWorkerEmbedded(),
      bounds: this.lockedBounds ?? this.store.getWidgetBounds(),
      switchReady: this.modeSwitchAllowed,
      ...(this.recoveryIssue && {
        desktopRecovery: { issue: this.recoveryIssue, retrying: this.recoveryTimer !== null }
      })
    }
  }

  setTrayHidden(hidden: boolean): void {
    this.trayHidden = hidden
  }

  private stopRecoveryRetries(): void {
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer)
    this.recoveryTimer = null
    this.recoveryAttempt = 0
  }

  private scheduleRecoveryRetry(): void {
    if (!this.recoveryIssue || this.recoveryTimer) return
    const delay = DesktopModeController.RETRY_DELAYS_MS[this.recoveryAttempt]
    if (delay === undefined) return
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null
      if (!this.recoveryIssue) return
      this.recoveryAttempt += 1
      const win = this.getWindow()
      // Do not steal input or re-open a window the user hid/minimized while waiting.
      if (
        !this.trayHidden && win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() &&
        !win.isFocused() && this.canAutoRetry?.() !== false
      ) {
        this.tryEmbed(win, this.resolveFootprint().bounds, 'auto-retry')
      } else {
        this.scheduleRecoveryRetry()
        this.onModeChanged?.(this.getStatus())
      }
    }, delay)
  }

  /** Explorer can replace WorkerW without a display/resume notification. */
  checkDesktopShell(): void {
    if (this.trayHidden || (this.mode !== 'desktop' && !this.recoveryIssue)) return
    const identity = getDesktopShellIdentity()
    const changed = identity !== this.lastShellIdentity
    if (this.mode === 'desktop' && !this.interactionSuspended) {
      const win = this.getWindow()
      const issue = getWorkerEmbedIssue(win)
      if (issue || changed) {
        this.lastShellIdentity = identity
        this.enterRecoveryWindow(issue ?? 'connection-lost', this.getStatus().bounds)
      }
    } else {
      this.lastShellIdentity = identity
      if (changed && identity) this.nudgeRecovery()
    }
  }

  private nudgeRecovery(): void {
    if (!this.recoveryIssue || this.recoveryTimer) return
    this.recoveryAttempt = 0
    this.scheduleRecoveryRetry()
    this.onModeChanged?.(this.getStatus())
  }

  private configureWindowChrome(win: BrowserWindow, bounds: WidgetBounds): void {
    win.setSkipTaskbar(false)
    const area = displayForBounds(bounds).workArea
    win.setMinimumSize(Math.min(MIN_WIDGET_WIDTH, area.width), Math.min(MIN_WIDGET_HEIGHT, area.height))
    win.setResizable(true)
    win.setMovable(true)
    win.setMinimizable(true)
    win.setMaximizable(false)
    win.setFullScreenable(false)
    win.setHasShadow(true)
    win.setOpacity(1)
    win.setAlwaysOnTop(false)
    win.setBounds(bounds)
    win.setIgnoreMouseEvents(false)
  }

  showRecoveryWindow(win: BrowserWindow): void {
    if (!this.recoveryIssue || win.isDestroyed()) return
    this.configureWindowChrome(win, this.getStatus().bounds)
    win.showInactive()
    this.onModeChanged?.(this.getStatus())
  }

  private enterRecoveryWindow(issue: DesktopEmbedIssue, bounds: WidgetBounds): void {
    const alreadyRecovering = this.recoveryIssue !== null
    if (this.recoveryIssue !== issue) {
      console.warn('[desktop] using a normal window; desktop preference retained', {
        issue, bounds, attempt: this.recoveryAttempt
      })
    }
    this.mode = 'window'
    this.recoveryIssue = issue
    this.interactionSuspended = false
    this.pendingIdleEmbed = false
    this.clearBootSettleTimers()
    this.inputLockedUntil = 0
    if (this.inputUnlockTimer) clearTimeout(this.inputUnlockTimer)
    this.inputUnlockTimer = null
    const win = this.getWindow()
    if (win && !win.isDestroyed() && clearWallpaperPin(win, bounds)) {
      if (!alreadyRecovering) this.configureWindowChrome(win, bounds)
      if (!win.isVisible()) win.showInactive()
    } else {
      console.warn('[desktop] native HWND could not be recovered; recreating the calendar window')
      this.recreateRecoveryWindow?.()
    }
    this.scheduleRecoveryRetry()
    this.onModeChanged?.(this.getStatus())
  }

  private tryEmbed(win: BrowserWindow, bounds: WidgetBounds, reason: string): void {
    const alreadyEmbedded = this.isWorkerEmbedded()
    const fallbackBounds =
      this.recoveryIssue ? normalizeBoundsToDisplay(win.getBounds()) : bounds
    this.lastShellIdentity = getDesktopShellIdentity()
    let issue: DesktopEmbedIssue | null
    this.attaching = true
    try {
      issue = ensureGlobalMouseHook() ? setAsWallpaper(win, bounds) : 'mouse-hook-unavailable'
    } finally {
      this.attaching = false
    }
    if (issue) {
      console.warn('[desktop] WorkerW attempt failed', { reason, issue, attempt: this.recoveryAttempt })
      this.enterRecoveryWindow(issue, fallbackBounds)
      return
    }
    this.lastShellIdentity = getDesktopShellIdentity()
    this.mode = 'desktop'
    this.recoveryIssue = null
    this.stopRecoveryRetries()
    this.clearBootSettleTimers()
    this.pendingIdleEmbed = false
    this.interactionSuspended = false
    if (!alreadyEmbedded) {
      win.setSkipTaskbar(true)
      win.setResizable(false)
      win.setMovable(false)
      win.setMinimizable(false)
      win.setMaximizable(false)
      win.setHasShadow(false)
      this.applyEmbeddedClickThrough(win)
      win.showInactive()
      this.settleDesktopVisuals(win)
      this.blurRendererChrome()
    }
    const postShowIssue = getWorkerEmbedIssue(win)
    if (postShowIssue) {
      this.enterRecoveryWindow(postShowIssue, fallbackBounds)
      return
    }
    console.log('[desktop] verified under-icons', { reason, bounds })
    this.onModeChanged?.(this.getStatus())
  }

  /** Temporary undock for header hover wake / text IME. */
  suspendForInteraction(): void {
    if (this.mode !== 'desktop' || this.interactionSuspended) return
    const win = this.getWindow()
    if (!win || win.isDestroyed() || !this.lockedBounds) return

    const footprint = { ...this.lockedBounds }
    if (!clearWallpaperPin(win, footprint)) {
      this.enterRecoveryWindow('connection-lost', footprint)
      return
    }
    this.interactionSuspended = true
    win.setSkipTaskbar(true)
    win.setResizable(false)
    win.setMovable(false)
    win.setAlwaysOnTop(false)
    win.setHasShadow(false)
    win.setBounds(footprint)
    win.setIgnoreMouseEvents(false)
    win.setBounds(footprint)
    focusWindowForTextInput(win)
    win.setBounds(footprint)
    console.log('[desktop] Suspended under-icons — window-like input', footprint)
    this.onModeChanged?.(this.getStatus())
  }

  private clearBootSettleTimers(): void {
    for (const timer of this.bootSettleTimers) clearTimeout(timer)
    this.bootSettleTimers = []
    if (this.bootEmbedDeadlineTimer) {
      clearTimeout(this.bootEmbedDeadlineTimer)
      this.bootEmbedDeadlineTimer = null
    }
  }

  private armBootDisplaySettle(): void {
    this.clearBootSettleTimers()
    this.desktopRestoreAt = Date.now()
    for (const ms of [2000, 6000, 12_000]) {
      this.bootSettleTimers.push(
        setTimeout(() => {
          if (this.mode === 'desktop') this.applyDisplayTopology(`boot-settle-${ms}`)
        }, ms)
      )
    }
    this.bootEmbedDeadlineTimer = setTimeout(() => {
      this.bootEmbedDeadlineTimer = null
      if (this.pendingIdleEmbed && this.interactionSuspended) {
        this.resumeUnderIcons()
      }
    }, DesktopModeController.EMBED_WAIT_MS + 800)
  }

  /**
   * Auto-start often races Explorer and secondary GPUs. Do not SetParent until
   * the preferred monitor is attached and Explorer is ready (or we time out).
   */
  private shouldDeferWorkerWAttach(): boolean {
    if (process.platform !== 'win32') return false
    const waited = this.desktopRestoreAt ? Date.now() - this.desktopRestoreAt : 0
    if (waited >= DesktopModeController.EMBED_WAIT_MS) return false

    const preferred = this.preferredPlacement ?? this.readStoredPlacement()
    if (preferred && !findDisplayForPlacement(preferred, this.lockedBounds)) {
      return true
    }
    return !isExplorerDesktopReady()
  }

  /** Embed unlocked desktop under icons (WorkerW). */
  resumeUnderIcons(): void {
    if (this.mode !== 'desktop' || !this.interactionSuspended) return
    const win = this.getWindow()
    if (this.trayHidden) return
    if (!win || win.isDestroyed() || !this.lockedBounds) {
      this.interactionSuspended = false
      this.pendingIdleEmbed = false
      this.clearBootSettleTimers()
      return
    }

    if (this.shouldDeferWorkerWAttach()) {
      this.pendingIdleEmbed = true
      console.log('[desktop] Deferring WorkerW attach — waiting for Explorer / preferred display', {
        explorerReady: isExplorerDesktopReady(),
        displayId: this.preferredPlacement?.displayId,
        isPrimary: this.preferredPlacement?.isPrimary
      })
      return
    }

    const { bounds } = this.resolveFootprint(this.lockedBounds)
    this.tryEmbed(win, bounds, 'resume-under-icons')
  }

  /** IME/focus helper; undocks if still embedded unless `keepEmbedded`. */
  focusForTextInput(options?: { keepEmbedded?: boolean }): void {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return
    if (this.mode === 'desktop' && !this.interactionSuspended && !options?.keepEmbedded) {
      this.suspendForInteraction()
      return
    }
    win.setIgnoreMouseEvents(false)
    focusWindowForTextInput(win)
  }

  /**
   * Next launch: restore last quit mode + footprint.
   * Desktop quit → start unlocked; 10s idle embeds under icons.
   */
  restoreFromSettings(): void {
    const settings = this.store.getSettings()
    this.preferredPlacement = settings.widget.displayPlacement
      ? { ...settings.widget.displayPlacement }
      : null
    const saved = settings.widget.bounds
    const fallback = saved
      ? saved
      : centerOnCursorDisplay(DEFAULT_WIDGET_BOUNDS.width, DEFAULT_WIDGET_BOUNDS.height)
    const { bounds, matchedPreferredDisplay } = this.resolveFootprint(fallback)
    if (!this.preferredPlacement) {
      this.preferredPlacement = captureDisplayPlacement(bounds, true)
    } else if (
      matchedPreferredDisplay &&
      (placementHasFingerprint(this.preferredPlacement) || attachedDisplayCount() > 1)
    ) {
      this.preferredPlacement = captureDisplayPlacement(bounds, true)
    }

    // WorkerW desktop embed is Windows-only — macOS always restores as a normal window.
    const mode =
      process.platform === 'win32' && settings.widget.launchMode === 'desktop'
        ? 'desktop'
        : 'window'
    console.log('[desktop] Restoring session', {
      mode,
      bounds,
      displayId: this.preferredPlacement.displayId,
      isPrimary: this.preferredPlacement.isPrimary,
      displayCount: this.preferredPlacement.displayCount,
      matchedPreferredDisplay
    })

    if (mode === 'desktop') {
      this.restoreDesktopUnlocked(bounds, {
        updatePreferred:
          !this.preferredPlacement ||
          (matchedPreferredDisplay &&
            (placementHasFingerprint(this.preferredPlacement) || attachedDisplayCount() > 1))
      })
      return
    }

    this.enterWindow({ persist: true, fromRestore: true, force: true })
    setTimeout(() => {
      if (this.mode !== 'window') return
      const w = this.getWindow()
      if (!w || w.isDestroyed()) return
      w.setAlwaysOnTop(true, 'floating')
      w.show()
      w.focus()
      w.moveTop()
      setTimeout(() => {
        if (this.mode === 'window' && !w.isDestroyed()) w.setAlwaysOnTop(false)
      }, 1500)
    }, 200)
  }

  /**
   * Cold-start desktop: locked footprint + unlocked (not WorkerW yet).
   * Idle embed bridge attaches under icons after 10s without input.
   */
  private restoreDesktopUnlocked(
    bounds: WidgetBounds,
    options: { updatePreferred?: boolean } = {}
  ): void {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return

    // Set desktop before commitFootprint — otherwise launchMode is persisted as the
    // controller default (`window`) and the next reboot/auto-start restores window mode.
    this.mode = 'desktop'
    this.interactionSuspended = true
    this.pendingIdleEmbed = false
    this.armBootDisplaySettle()
    const footprint = this.commitFootprint(bounds, {
      persist: true,
      updatePreferred: options.updatePreferred !== false
    })
    this.armModeSwitchGate(250)

    clearWallpaperPin(win, footprint)
    win.setSkipTaskbar(true)
    win.setResizable(false)
    win.setMovable(false)
    win.setMinimizable(false)
    win.setMaximizable(false)
    win.setHasShadow(false)
    win.setOpacity(1)
    win.setBounds(footprint)
    win.setIgnoreMouseEvents(false)
    win.setAlwaysOnTop(true, 'floating')
    win.show()
    win.focus()
    win.moveTop()
    focusWindowForTextInput(win)
    win.setBounds(footprint)

    console.log('[desktop] Restored desktop unlocked (no WorkerW yet)', {
      bounds: footprint,
      displayId: this.preferredPlacement?.displayId
    })
    this.onModeChanged?.(this.getStatus())

    setTimeout(() => {
      if (this.mode !== 'desktop' || !this.interactionSuspended) return
      const w = this.getWindow()
      if (!w || w.isDestroyed()) return
      w.setAlwaysOnTop(false)
    }, 1500)
  }

  /** Save mode + size/position for the next cold start (call on quit). */
  persistSession(): void {
    // A temporary normal window must not replace the original desktop placement.
    if (this.recoveryIssue) return
    const win = this.getWindow()
    let bounds: WidgetBounds
    if (this.mode === 'desktop') {
      bounds = this.lockedBounds ?? this.store.getWidgetBounds() ?? DEFAULT_WIDGET_BOUNDS
    } else if (win && !win.isDestroyed()) {
      bounds = win.getBounds()
    } else {
      bounds = this.lockedBounds ?? this.store.getWidgetBounds() ?? DEFAULT_WIDGET_BOUNDS
    }
    const preferred = this.preferredPlacement ?? this.readStoredPlacement()
    this.commitFootprint(bounds, {
      persist: true,
      updatePreferred: !preferred || Boolean(findDisplayForPlacement(preferred, bounds))
    })
    console.log('[desktop] Persisted session on quit', {
      mode: this.mode,
      bounds: this.lockedBounds,
      displayId: this.preferredPlacement?.displayId
    })
  }

  /**
   * Debounced re-clamp / re-pin after monitor plug/unplug, DPI change, or sleep wake.
   * Keeps preferred displayId even when that monitor is briefly offline.
   */
  onDisplayTopologyChanged(): void {
    if (this.topologyTimer) clearTimeout(this.topologyTimer)
    this.topologyTimer = setTimeout(() => {
      this.topologyTimer = null
      this.applyDisplayTopology('topology')
      // Sleep/wake often brings secondary monitors online a moment later.
      if (this.topologyRetryTimer) clearTimeout(this.topologyRetryTimer)
      this.topologyRetryTimer = setTimeout(() => {
        this.topologyRetryTimer = null
        this.applyDisplayTopology('topology-retry')
      }, 1500)
    }, 400)
  }

  /** Immediate re-apply after OS resume (sleep/hibernate). */
  onPowerResume(): void {
    if (this.topologyTimer) clearTimeout(this.topologyTimer)
    this.topologyTimer = setTimeout(() => {
      this.topologyTimer = null
      this.applyDisplayTopology('power-resume')
      if (this.topologyRetryTimer) clearTimeout(this.topologyRetryTimer)
      this.topologyRetryTimer = setTimeout(() => {
        this.topologyRetryTimer = null
        this.applyDisplayTopology('power-resume-retry')
      }, 2000)
    }, 800)
  }

  private applyDisplayTopology(reason: string): void {
    if (!this.preferredPlacement && !this.lockedBounds && !this.readStoredPlacement()) return
    if (this.recoveryIssue) {
      this.nudgeRecovery()
      return
    }

    const { bounds: next, matchedPreferredDisplay } = this.resolveFootprint(this.lockedBounds)
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return

    if (this.mode === 'desktop' && !this.interactionSuspended) {
      if (this.trayHidden) return
      this.tryEmbed(win, next, reason)
      if (this.recoveryIssue) return
    } else {
      win.setBounds(next)
    }

    if (matchedPreferredDisplay) {
      this.preferredPlacement = captureDisplayPlacement(next, true)
      this.store.setWidget({
        launchMode: this.mode,
        bounds: next,
        displayPlacement: this.preferredPlacement
      })
      console.log(`[desktop] Re-applied footprint (${reason}) on preferred display`, {
        bounds: next,
        displayId: this.preferredPlacement.displayId
      })
    } else {
      // Temporary host only — keep preferred displayPlacement in settings.
      this.store.setWidget({ launchMode: this.mode, bounds: next })
      console.log(`[desktop] Preferred display offline (${reason}) — temporary clamp`, {
        bounds: next,
        preferredDisplayId: this.preferredPlacement?.displayId
      })
    }
    this.onModeChanged?.(this.getStatus())

    if (this.pendingIdleEmbed && this.interactionSuspended && !this.shouldDeferWorkerWAttach()) {
      this.resumeUnderIcons()
    }
  }

  enterDesktop(
    options: {
      persist?: boolean
      bounds?: WidgetBounds
      intentional?: boolean
      force?: boolean
      /** Tray / explicit restore only — bypasses startup window lock. */
      fromTray?: boolean
    } = {}
  ): ModeStatus {
    const win = this.getWindow()
    if (!win) return this.getStatus()

    if (process.platform !== 'win32') {
      console.log('[desktop] Ignoring enterDesktop — desktop embed is Windows-only')
      return this.getStatus()
    }

    if (!options.intentional) {
      console.log('[desktop] Ignoring non-intentional enterDesktop')
      return this.getStatus()
    }

    if (this.mode === 'desktop') {
      return this.getStatus()
    }

    if (!options.fromTray && Date.now() < this.blockDesktopEnterUntil) {
      console.log('[desktop] Ignoring enterDesktop — startup window lock', {
        force: Boolean(options.force),
        remainingMs: this.blockDesktopEnterUntil - Date.now()
      })
      return this.getStatus()
    }

    if (!options.force && !this.modeSwitchAllowed) {
      console.log('[desktop] Ignoring enterDesktop — mode switch gate')
      return this.getStatus()
    }

    const retry = this.recoveryIssue !== null
    this.stopRecoveryRetries()
    let bounds: WidgetBounds
    if (retry) {
      bounds = this.resolveFootprint().bounds
    } else {
      bounds = normalizeBoundsToDisplay(options.bounds ?? win.getBounds())
      this.lockedBounds = bounds
      this.preferredPlacement = captureDisplayPlacement(bounds)
      if (options.persist !== false) {
        this.store.setWidget({
          launchMode: 'desktop',
          bounds,
          displayPlacement: this.preferredPlacement
        })
      }
    }
    this.armModeSwitchGate(250)
    this.tryEmbed(win, bounds, retry ? 'manual-retry' : 'manual-enter')
    if (this.isWorkerEmbedded()) this.lockInput(200)
    return this.getStatus()
  }

  enterWindow(
    options: { persist?: boolean; fromRestore?: boolean; force?: boolean } = {}
  ): ModeStatus {
    const win = this.getWindow()
    if (!win) return this.getStatus()

    // `force` (login/logout IME) must always detach + apply window chrome — even if
    // mode is already 'window' after a partial/failed leave from WorkerW.
    if (!options.fromRestore && !options.force && this.mode === 'window' && !this.recoveryIssue) {
      win.show()
      win.focus()
      win.moveTop()
      return this.getStatus()
    }

    if (!options.fromRestore && !options.force && !this.modeSwitchAllowed) {
      console.log('[desktop] Ignoring enterWindow — mode switch gate')
      return this.getStatus()
    }

    const recoveryBounds = this.recoveryIssue ? win.getBounds() : null
    this.recoveryIssue = null
    this.stopRecoveryRetries()
    this.mode = 'window'
    this.interactionSuspended = false
    this.pendingIdleEmbed = false
    this.clearBootSettleTimers()
    if (options.fromRestore) {
      this.blockDesktopEnterUntil = Date.now() + 4000
    }
    this.armModeSwitchGate(options.fromRestore ? 1500 : 250)
    this.lockInput(options.fromRestore ? 250 : 200)

    const { bounds, matchedPreferredDisplay } = this.resolveFootprint(
      this.lockedBounds ?? this.store.getWidgetBounds() ?? win.getBounds() ?? DEFAULT_WIDGET_BOUNDS
    )
    this.lockedBounds = this.commitFootprint(recoveryBounds ?? bounds, {
      persist: options.persist !== false,
      // Cold-start restore may land on a temporary host — keep preferred monitor id.
      updatePreferred: !options.fromRestore || matchedPreferredDisplay || !this.preferredPlacement
    })

    clearWallpaperPin(win, this.lockedBounds)
    this.configureWindowChrome(win, this.lockedBounds)
    win.setAlwaysOnTop(true, 'floating')
    win.setIgnoreMouseEvents(false)
    win.show()
    win.focus()
    win.moveTop()
    this.blurRendererChrome()

    console.log('[desktop] Window mode bounds', {
      bounds: this.lockedBounds,
      displayId: this.preferredPlacement?.displayId
    })

    const status = this.getStatus()
    this.onModeChanged?.(status)
    return status
  }

  persistWindowBounds(): void {
    const win = this.getWindow()
    if (!win || this.recoveryIssue || this.attaching) return
    this.commitFootprint(win.getBounds(), { persist: true })
  }

  getWindowBounds(): WidgetBounds {
    const win = this.getWindow()
    if (!win) return this.lockedBounds ?? this.store.getWidgetBounds()
    return normalizeBoundsToDisplay(win.getBounds())
  }

  getLockedBounds(): WidgetBounds | null {
    return this.lockedBounds ? { ...this.lockedBounds } : null
  }

  resetWindowSize(): void {
    const win = this.getWindow()
    if (!win || win.isDestroyed() || this.attaching || this.isInputLocked() || !this.modeSwitchAllowed) {
      throw new Error('잠시 후 크기 초기화를 다시 시도해 주세요.')
    }

    const embedded = this.isWorkerEmbedded()
    if (this.mode === 'desktop' && !this.interactionSuspended && !embedded) {
      throw new Error('바탕화면 고정을 확인한 후 다시 시도해 주세요.')
    }
    const current = embedded
      ? getWindowDipScreenBounds(win) ?? this.lockedBounds ?? this.store.getWidgetBounds()
      : win.getBounds()
    const area = displayForBounds(current).workArea
    const next = defaultWidgetBoundsInWorkArea(current, area)

    this.attaching = true
    try {
      if (embedded) {
        if (!resizePinnedWallpaper(win, next)) {
          throw new Error('바탕화면에 고정된 달력의 크기를 초기화하지 못했습니다.')
        }
      } else {
        win.setMinimumSize(Math.min(MIN_WIDGET_WIDTH, area.width), Math.min(MIN_WIDGET_HEIGHT, area.height))
        win.setBounds(next)
      }

      // A temporary recovery window must not overwrite the saved desktop placement.
      if (!this.recoveryIssue) {
        const preferred = this.preferredPlacement ?? this.readStoredPlacement()
        this.commitFootprint(embedded ? next : win.getBounds(), {
          preserveBounds: true,
          updatePreferred: !preferred || Boolean(findDisplayForPlacement(preferred, current))
        })
      }
    } finally {
      this.attaching = false
    }
    this.onModeChanged?.(this.getStatus())
  }

  setWindowBounds(bounds: WidgetBounds): WidgetBounds {
    const win = this.getWindow()
    if (!win || this.mode !== 'window') {
      return this.getWindowBounds()
    }
    const next = this.recoveryIssue
      ? normalizeBoundsToDisplay(bounds)
      : this.commitFootprint(bounds, { persist: true })
    win.setBounds(next)
    return next
  }
}
