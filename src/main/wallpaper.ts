import { BrowserWindow, screen } from 'electron'
import koffi from 'koffi'
import { isDesktopFogRiskProfile } from './desktopFogRisk'
import { dipBoundsToPhysical } from './displayGeometry'
import type { DesktopEmbedIssue, WidgetBounds } from '../shared/ipc'

/**
 * Desktop wallpaper attachment.
 *
 * Principle #1: WorkerW SetParent (under icons).
 * Multi-monitor: WorkerW usually spans the virtual desktop; child position
 * is parent-relative via ScreenToClient / physical rect subtraction.
 *
 * Win11 24H2+ / 25H2 / 26H2 (“raised desktop”): SHELLDLL_DefView stays under
 * Progman and the wallpaper host is a Progman *child* WorkerW. Spawning that
 * host requires SendMessageTimeout(Progman, 0x052C, 0xD, 1). Classic Win10
 * keeps DefView on a top-level WorkerW and uses (0, 0).
 */

const HWND_TOP = 0
const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOACTIVATE = 0x0010
const SWP_SHOWWINDOW = 0x0040
const SWP_NOZORDER = 0x0004
const GA_PARENT = 1
const SMTO_ABORTIFHUNG = 0x0002
const WM_SPAWN_WORKERW = 0x052c
const RDW_INVALIDATE = 0x0001
const RDW_ERASE = 0x0004
const RDW_ALLCHILDREN = 0x0080
const RDW_UPDATENOW = 0x0100

type User32Api = {
  FindWindowW: (...args: unknown[]) => unknown
  FindWindowExW: (...args: unknown[]) => unknown
  SendMessageTimeoutW: (...args: unknown[]) => unknown
  EnumWindows: (...args: unknown[]) => unknown
  SetParent: (...args: unknown[]) => unknown
  SetWindowPos: (...args: unknown[]) => unknown
  GetAncestor: (...args: unknown[]) => unknown
  GetDesktopWindow: (...args: unknown[]) => unknown
  GetWindowThreadProcessId: (...args: unknown[]) => unknown
  GetWindowRect: (...args: unknown[]) => unknown
  ScreenToClient: (...args: unknown[]) => unknown
  IsWindow: (...args: unknown[]) => unknown
  GetClassNameW: (...args: unknown[]) => unknown
  RedrawWindow: (...args: unknown[]) => unknown
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  EnumWindowsProc: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  RECT: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  POINT: any
}

let user32Api: User32Api | null = null
let embeddedHwnd: bigint | null = null
let cachedWorkerW = 0n
let spawnedForShell: string | null = null
let lastWorkerSpawnAt = 0
let embeddedFootprint: WidgetBounds | null = null
let lastOriginMismatch: string | null = null
const POSITION_TOLERANCE_PX = 4
/** Explorer sometimes finishes WorkerW late; allow another 0x052C after this gap. */
const WORKER_RESPAWN_GAP_MS = 5000

function hwndFromBuffer(handle: Buffer): bigint {
  return process.arch === 'x64' || process.arch === 'arm64'
    ? handle.readBigUInt64LE(0)
    : BigInt(handle.readUInt32LE(0))
}

function asHwnd(value: unknown): bigint {
  if (value == null) return 0n
  if (typeof value === 'bigint') return value
  if (typeof value === 'number') return BigInt(value)
  try {
    return BigInt(koffi.address(value as object))
  } catch {
    return 0n
  }
}

function getUser32(): User32Api {
  if (user32Api) return user32Api

  const user32 = koffi.load('user32.dll')
  const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(void *hwnd, intptr lParam)')
  const RECT = koffi.struct('NEO_RECT', {
    left: 'long',
    top: 'long',
    right: 'long',
    bottom: 'long'
  })
  const POINT = koffi.struct('NEO_POINT', {
    x: 'long',
    y: 'long'
  })

  user32Api = {
    FindWindowW: user32.func('FindWindowW', 'void *', ['str16', 'str16']),
    FindWindowExW: user32.func('FindWindowExW', 'void *', ['void *', 'void *', 'str16', 'str16']),
    SendMessageTimeoutW: user32.func('SendMessageTimeoutW', 'void *', [
      'void *',
      'uint32',
      'void *',
      'void *',
      'uint32',
      'uint32',
      'void *'
    ]),
    EnumWindows: user32.func('EnumWindows', 'bool', ['EnumWindowsProc *', 'intptr']),
    SetParent: user32.func('SetParent', 'void *', ['void *', 'void *']),
    SetWindowPos: user32.func('SetWindowPos', 'bool', [
      'void *',
      'void *',
      'int',
      'int',
      'int',
      'int',
      'uint32'
    ]),
    GetAncestor: user32.func('GetAncestor', 'void *', ['void *', 'uint32']),
    GetDesktopWindow: user32.func('GetDesktopWindow', 'void *', []),
    GetWindowThreadProcessId: user32.func('GetWindowThreadProcessId', 'uint32', [
      'void *',
      koffi.out(koffi.pointer('uint32'))
    ]),
    GetWindowRect: user32.func('GetWindowRect', 'bool', ['void *', koffi.out(koffi.pointer(RECT))]),
    ScreenToClient: user32.func('ScreenToClient', 'bool', [
      'void *',
      koffi.inout(koffi.pointer(POINT))
    ]),
    IsWindow: user32.func('IsWindow', 'bool', ['void *']),
    GetClassNameW: user32.func('GetClassNameW', 'int', ['void *', 'void *', 'int']),
    RedrawWindow: user32.func('RedrawWindow', 'bool', ['void *', 'void *', 'void *', 'uint32']),
    EnumWindowsProc,
    RECT,
    POINT
  }

  return user32Api
}

function isWindowAlive(hwnd: bigint): boolean {
  if (hwnd === 0n) return false
  try {
    return Boolean(getUser32().IsWindow(hwnd))
  } catch {
    return false
  }
}

function windowProcessId(hwnd: bigint): number {
  const pid = [0]
  getUser32().GetWindowThreadProcessId(hwnd, pid)
  return pid[0] ?? 0
}

function windowClassName(hwnd: bigint): string {
  if (!hwnd) return ''
  try {
    const buf = Buffer.alloc(512)
    const n = Number(getUser32().GetClassNameW(hwnd, buf, 256) ?? 0)
    if (!n) return ''
    return buf.toString('utf16le', 0, n * 2)
  } catch {
    return ''
  }
}

/**
 * Progman HWND. Prefer FindWindowW; fall back to EnumWindows — some Windows
 * builds fail the class-name FindWindow path even when Progman exists.
 */
function findProgman(): bigint {
  const api = getUser32()
  const direct = asHwnd(api.FindWindowW('Progman', null))
  if (direct !== 0n) return direct
  let found = 0n
  const callback = koffi.register((topHwnd: unknown) => {
    const top = asHwnd(topHwnd)
    if (windowClassName(top) === 'Progman') {
      found = top
      return false
    }
    return true
  }, koffi.pointer(api.EnumWindowsProc as never))
  try {
    api.EnumWindows(callback, 0)
  } finally {
    koffi.unregister(callback)
  }
  return found
}

/** Changes when Explorer replaces its desktop shell, even without a display event. */
export function getDesktopShellIdentity(): string | null {
  if (process.platform !== 'win32') return null
  try {
    const progman = findProgman()
    const desktop = findDesktopShellWindow()
    const pid = progman ? windowProcessId(progman) : 0
    return pid && desktop && windowProcessId(desktop) === pid
      ? `${pid}:${progman}:${desktop}`
      : null
  } catch {
    return null
  }
}

function windowArea(hwnd: bigint): number {
  const rect = getWindowScreenRectPhysical(hwnd)
  if (!rect) return 0
  const w = rect.right - rect.left
  const h = rect.bottom - rect.top
  return w > 0 && h > 0 ? w * h : 0
}

/** Win11 raised desktop: DefView is a direct child of Progman. */
function isRaisedDesktop(progman: bigint): boolean {
  if (progman === 0n) return false
  return asHwnd(getUser32().FindWindowExW(progman, 0n, 'SHELLDLL_DefView', null)) !== 0n
}

/**
 * Largest WorkerW child of Progman. Tiny Explorer WorkerWs (tooltips / chrome)
 * are ignored — wallpaper hosts span most of the virtual desktop.
 */
function findProgmanChildWorkerW(progman: bigint): bigint {
  if (progman === 0n) return 0n
  const api = getUser32()
  let best = 0n
  let bestArea = 0
  let child = 0n
  for (;;) {
    child = asHwnd(api.FindWindowExW(progman, child, 'WorkerW', null))
    if (child === 0n) break
    const area = windowArea(child)
    if (area > bestArea) {
      best = child
      bestArea = area
    }
  }
  // Require a real wallpaper plane (roughly ≥ one HD monitor).
  return bestArea >= 800 * 600 ? best : 0n
}

/**
 * Classic top-level WorkerW after the DefView host. Does not send 0x052C.
 */
function findClassicTopLevelWorkerW(): bigint {
  const api = getUser32()
  const progman = findProgman()
  const shellPid = progman ? windowProcessId(progman) : 0
  if (!shellPid) return 0n
  let workerw = 0n
  const callback = koffi.register((topHwnd: unknown) => {
    const top = asHwnd(topHwnd)
    if (windowProcessId(top) !== shellPid) return true
    const defView = asHwnd(api.FindWindowExW(top, 0n, 'SHELLDLL_DefView', null))
    if (defView !== 0n) {
      while (true) {
        const next = asHwnd(api.FindWindowExW(0n, workerw || top, 'WorkerW', null))
        if (!next || windowProcessId(next) === shellPid) {
          workerw = next
          break
        }
        workerw = next
      }
      return false
    }
    return true
  }, koffi.pointer(api.EnumWindowsProc as never))

  try {
    api.EnumWindows(callback, 0)
  } finally {
    koffi.unregister(callback)
  }

  return workerw !== 0n && windowArea(workerw) >= 800 * 600 ? workerw : 0n
}

/**
 * Locate an existing wallpaper WorkerW. Does not send 0x052C —
 * that message recreates the desktop host and can scatter icons, especially
 * when Explorer is still laying out a multi-monitor session at logon.
 */
function findExistingWorkerW(): bigint {
  const progman = findProgman()
  if (progman === 0n) return 0n

  // Raised desktop (24H2+): wallpaper host is a Progman child WorkerW.
  const child = findProgmanChildWorkerW(progman)
  if (child !== 0n) return child

  // Classic: top-level WorkerW after DefView host.
  return findClassicTopLevelWorkerW()
}

/** Progman + SHELLDLL_DefView exist — Explorer finished the desktop shell. */
export function isExplorerDesktopReady(): boolean {
  return getDesktopShellIdentity() !== null
}

function spawnWorkerHost(progman: bigint, raised: boolean): void {
  getUser32().SendMessageTimeoutW(
    progman,
    WM_SPAWN_WORKERW,
    raised ? 0xdn : 0n,
    raised ? 0x1n : 0n,
    SMTO_ABORTIFHUNG,
    1000,
    null
  )
}

/**
 * Find the WorkerW that sits behind SHELLDLL_DefView.
 * Reuse Explorer's existing host first. Spawn only when it is missing and
 * the desktop shell is already up — throttle re-requests so recovery retries
 * can recover after a late Explorer layout (Win11 multi-monitor / 26H2).
 *
 * Fog-risk (Intel iGPU + 24H2+): try classic (0,0) before raised (0xD,1);
 * fall back to the normal raised-first path if classic does not yield a host.
 */
function findWorkerW(shellIdentity: string): bigint {
  let workerw = findExistingWorkerW()
  if (workerw) return workerw

  const progman = findProgman()
  if (progman === 0n) return 0n

  const now = Date.now()
  const canSpawn =
    spawnedForShell !== shellIdentity || now - lastWorkerSpawnAt >= WORKER_RESPAWN_GAP_MS
  if (!canSpawn) return 0n

  const raised = isRaisedDesktop(progman)
  const fogRisk = isDesktopFogRiskProfile()
  spawnedForShell = shellIdentity
  lastWorkerSpawnAt = now

  if (fogRisk && raised) {
    console.log('[wallpaper] WorkerW missing — fog-risk bypass: classic (0,0) first')
    spawnWorkerHost(progman, false)
    workerw = findExistingWorkerW()
    if (workerw) return workerw
    console.log('[wallpaper] classic spawn missed — fallback raised-desktop (0xD,1)')
    spawnWorkerHost(progman, true)
    workerw = findExistingWorkerW()
    if (workerw) return workerw
    spawnWorkerHost(progman, false)
    return findExistingWorkerW()
  }

  console.log(
    `[wallpaper] WorkerW missing — requesting ${raised ? 'raised-desktop (0xD,1)' : 'classic (0,0)'} host`
  )
  // Win11 24H2+: (0xD, 1) creates the Progman-child wallpaper WorkerW.
  // Classic Win10: (0, 0) creates the top-level WorkerW after DefView.
  spawnWorkerHost(progman, raised)
  workerw = findExistingWorkerW()
  if (workerw) return workerw

  // Some shells need the classic spawn after a failed raised attempt (or vice versa).
  if (raised) {
    spawnWorkerHost(progman, false)
    workerw = findExistingWorkerW()
  }
  return workerw
}

/** Soft nudge so DWM may refresh wallpaper after detach on fog-risk GPUs. */
function nudgeDesktopComposition(): void {
  if (!isDesktopFogRiskProfile()) return
  try {
    const api = getUser32()
    const flags = RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN | RDW_UPDATENOW
    const progman = findProgman()
    if (progman) api.RedrawWindow(progman, null, null, flags)
    const workerw = findExistingWorkerW()
    if (workerw) api.RedrawWindow(workerw, null, null, flags)
  } catch {
    /* best-effort */
  }
}

function findDesktopShellWindow(): bigint {
  const api = getUser32()
  const progman = findProgman()
  if (progman !== 0n && asHwnd(api.FindWindowExW(progman, 0n, 'SHELLDLL_DefView', null)) !== 0n) {
    return progman
  }

  let shell = 0n
  const callback = koffi.register((topHwnd: unknown) => {
    const top = asHwnd(topHwnd)
    if (
      progman &&
      windowProcessId(top) === windowProcessId(progman) &&
      asHwnd(api.FindWindowExW(top, 0n, 'SHELLDLL_DefView', null)) !== 0n
    ) {
      shell = top
      return false
    }
    return true
  }, koffi.pointer(api.EnumWindowsProc as never))

  try {
    api.EnumWindows(callback, 0)
  } finally {
    koffi.unregister(callback)
  }
  return shell
}

function readScreenBounds(win: BrowserWindow): WidgetBounds {
  const b = win.getBounds()
  return { x: b.x, y: b.y, width: b.width, height: b.height }
}

function getWindowScreenRectPhysical(
  hwnd: bigint
): { left: number; top: number; right: number; bottom: number } | null {
  const api = getUser32()
  const rect = { left: 0, top: 0, right: 0, bottom: 0 }
  if (!api.GetWindowRect(hwnd, rect)) return null
  return rect
}

/** Place child so its screen footprint matches DIP `bounds` on any monitor. */
function placeChildOnVirtualDesktop(hwnd: bigint, parent: bigint, physical: WidgetBounds): boolean {
  const api = getUser32()

  // Prefer ScreenToClient — correct across negative / multi-monitor origins.
  const pt = { x: physical.x, y: physical.y }
  const ok = api.ScreenToClient(parent, pt)
  let relX = pt.x
  let relY = pt.y

  if (!ok) {
    const parentRect = getWindowScreenRectPhysical(parent)
    if (parentRect) {
      relX = physical.x - parentRect.left
      relY = physical.y - parentRect.top
    }
  }

  return Boolean(api.SetWindowPos(
    hwnd,
    HWND_TOP,
    relX,
    relY,
    physical.width,
    physical.height,
    SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOZORDER
  ))
}

function fitsWallpaperHost(parent: bigint, target: WidgetBounds): boolean {
  const host = getWindowScreenRectPhysical(parent)
  return Boolean(host &&
    target.x >= host.left - POSITION_TOLERANCE_PX &&
    target.y >= host.top - POSITION_TOLERANCE_PX &&
    target.x + target.width <= host.right + POSITION_TOLERANCE_PX &&
    target.y + target.height <= host.bottom + POSITION_TOLERANCE_PX)
}

function placeVerifiedWallpaperChild(hwnd: bigint, parent: bigint, target: WidgetBounds): boolean {
  if (!placeChildOnVirtualDesktop(hwnd, parent, target)) return false
  const actual = getWindowScreenRectPhysical(hwnd)
  if (!actual ||
    Math.abs(actual.left - target.x) > POSITION_TOLERANCE_PX ||
    Math.abs(actual.top - target.y) > POSITION_TOLERANCE_PX ||
    Math.abs(actual.right - (target.x + target.width)) > POSITION_TOLERANCE_PX ||
    Math.abs(actual.bottom - (target.y + target.height)) > POSITION_TOLERANCE_PX
  ) {
    console.warn('[wallpaper] WorkerW position verification failed', { target, actual })
    return false
  }
  return true
}

export function isWorkerEmbedded(): boolean {
  return embeddedHwnd !== null
}

/** Native liveness check; used outside the mouse hot path. */
export function getWorkerEmbedIssue(win: BrowserWindow | null): DesktopEmbedIssue | null {
  if (!win || win.isDestroyed() || !embeddedHwnd) return 'connection-lost'
  try {
    const hwnd = hwndFromBuffer(win.getNativeWindowHandle())
    return hwnd === embeddedHwnd &&
      isWindowAlive(hwnd) &&
      isWindowAlive(cachedWorkerW) &&
      asHwnd(getUser32().GetAncestor(hwnd, GA_PARENT)) === cachedWorkerW
      ? null
      : 'connection-lost'
  } catch {
    return 'connection-lost'
  }
}

/** Actual content footprint in screen DIP (matches renderer getBoundingClientRect). */
export function getWindowDipScreenBounds(win: BrowserWindow): WidgetBounds | null {
  if (win.isDestroyed()) return null

  try {
    const content = win.getContentBounds()
    if (
      embeddedHwnd === null &&
      Number.isFinite(content.x) &&
      Number.isFinite(content.y) &&
      content.width > 0 &&
      content.height > 0
    ) {
      return {
        x: Math.round(content.x),
        y: Math.round(content.y),
        width: Math.round(content.width),
        height: Math.round(content.height)
      }
    }
  } catch {
    /* fall through */
  }

  try {
    const api = getUser32()
    const hwnd = hwndFromBuffer(win.getNativeWindowHandle())
    const rect = { left: 0, top: 0, right: 0, bottom: 0 }
    if (!api.GetWindowRect(hwnd, rect)) {
      const b = win.getBounds()
      return { x: b.x, y: b.y, width: b.width, height: b.height }
    }

    const physical = {
      x: rect.left,
      y: rect.top,
      width: rect.right - rect.left,
      height: rect.bottom - rect.top
    }

    try {
      const dip = screen.screenToDipRect(null, physical)
      const expected = embeddedFootprint
      const mismatch =
        expected && hwnd === embeddedHwnd &&
        (Math.abs(dip.x - expected.x) > 4 || Math.abs(dip.y - expected.y) > 4)
      if (mismatch) {
        const key = `${dip.x},${dip.y}:${expected.x},${expected.y}`
        if (key !== lastOriginMismatch) {
          lastOriginMismatch = key
          console.warn('[desktop-input] embedded hit-test origin differs from target', {
            actual: { x: dip.x, y: dip.y },
            expected: { x: expected.x, y: expected.y }
          })
        }
      } else {
        lastOriginMismatch = null
      }
      return {
        x: Math.round(dip.x),
        y: Math.round(dip.y),
        width: Math.round(dip.width),
        height: Math.round(dip.height)
      }
    } catch {
      const display = screen.getDisplayNearestPoint({ x: physical.x, y: physical.y })
      const s = display.scaleFactor || 1
      return {
        x: Math.round(physical.x / s),
        y: Math.round(physical.y / s),
        width: Math.round(physical.width / s),
        height: Math.round(physical.height / s)
      }
    }
  } catch {
    try {
      const b = win.getBounds()
      return { x: b.x, y: b.y, width: b.width, height: b.height }
    } catch {
      return null
    }
  }
}

/**
 * Last-resort host when no wallpaper WorkerW exists: parent under Progman and
 * push the window below SHELLDLL_DefView so icons stay on top (Win11 24H2+).
 */
function resolveWallpaperParent(shellIdentity: string): { parent: bigint; insertAfter: bigint } | null {
  const workerw = findWorkerW(shellIdentity)
  if (workerw) return { parent: workerw, insertAfter: 0n }

  const api = getUser32()
  const progman = findProgman()
  if (progman === 0n) return null
  const defView = asHwnd(api.FindWindowExW(progman, 0n, 'SHELLDLL_DefView', null))
  if (defView === 0n) return null
  console.log('[wallpaper] Using Progman + DefView Z-order fallback (no WorkerW host)')
  return { parent: progman, insertAfter: defView }
}

export function setAsWallpaper(win: BrowserWindow, bounds?: WidgetBounds): DesktopEmbedIssue | null {
  if (process.platform !== 'win32') {
    return 'host-unavailable'
  }

  const footprint = bounds ?? readScreenBounds(win)
  const display = screen.getDisplayMatching({
    x: footprint.x,
    y: footprint.y,
    width: footprint.width,
    height: footprint.height
  })

  try {
    const api = getUser32()
    const hwnd = hwndFromBuffer(win.getNativeWindowHandle())
    const shellIdentity = getDesktopShellIdentity()
    if (!shellIdentity) return 'explorer-not-ready'
    if (!isWindowAlive(hwnd)) return 'connection-lost'
    const host = resolveWallpaperParent(shellIdentity)
    if (!host) return 'host-unavailable'
    const { parent: workerw, insertAfter } = host
    const target = dipBoundsToPhysical(footprint)
    if (!fitsWallpaperHost(workerw, target)) return 'placement-failed'
    win.setAlwaysOnTop(false)
    const alreadyAttached = asHwnd(api.GetAncestor(hwnd, GA_PARENT)) === workerw
    if (!alreadyAttached) {
      win.setBounds(footprint)
      api.SetParent(hwnd, workerw)
    }
    // SetParent returns the old parent (which may be null), not a success flag.
    if (asHwnd(api.GetAncestor(hwnd, GA_PARENT)) !== workerw) return 'parent-rejected'
    if (insertAfter !== 0n) {
      // Place calendar below DefView so desktop icons stay clickable above us.
      api.SetWindowPos(
        hwnd,
        insertAfter,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW
      )
    }
    if (!placeVerifiedWallpaperChild(hwnd, workerw, target)) return 'placement-failed'
    cachedWorkerW = workerw
    embeddedHwnd = hwnd
    embeddedFootprint = { ...footprint }
    console.log(`[wallpaper] ${alreadyAttached ? 'Repositioned on' : 'Attached to'} WorkerW`, {
      footprint,
      displayId: display.id,
      scaleFactor: display.scaleFactor,
      parent: workerw.toString(),
      insertAfter: insertAfter ? insertAfter.toString() : null
    })
    return null
  } catch (error) {
    console.error('[wallpaper] Failed to attach under icons:', error)
    return 'parent-rejected'
  }
}

/** Resize the live WorkerW child in place without detaching, focusing, or re-parenting. */
export function resizePinnedWallpaper(win: BrowserWindow, bounds: WidgetBounds): boolean {
  const child = embeddedHwnd
  const parent = cachedWorkerW
  if (!child || !parent || getWorkerEmbedIssue(win)) return false
  try {
    const target = dipBoundsToPhysical(bounds)
    if (!fitsWallpaperHost(parent, target)) return false
    const previous = getWindowScreenRectPhysical(child)
    // Electron rejects HWND size changes while the child is marked non-resizable.
    // Unlock sizing only for this synchronous operation; the parent and input stay intact.
    const wasResizable = win.isResizable()
    const [minWidth, minHeight] = win.getMinimumSize()
    const lowerMinimum = bounds.width < minWidth || bounds.height < minHeight
    let placed = false
    if (!wasResizable) win.setResizable(true)
    try {
      if (lowerMinimum) win.setMinimumSize(Math.min(bounds.width, minWidth), Math.min(bounds.height, minHeight))
      placed = placeVerifiedWallpaperChild(child, parent, target)
      if (!placed) {
        if (previous) placeChildOnVirtualDesktop(child, parent, {
          x: previous.left,
          y: previous.top,
          width: previous.right - previous.left,
          height: previous.bottom - previous.top
        })
        return false
      }
    } finally {
      if (lowerMinimum && !placed) win.setMinimumSize(minWidth, minHeight)
      if (!wasResizable) win.setResizable(false)
    }
    embeddedFootprint = { ...bounds }
    return true
  } catch (error) {
    console.warn('[wallpaper] Could not resize the WorkerW child', error)
    return false
  }
}

export function clearWallpaperPin(win?: BrowserWindow | null, bounds?: WidgetBounds): boolean {
  embeddedHwnd = null
  cachedWorkerW = 0n
  embeddedFootprint = null
  lastOriginMismatch = null
  if (!win || win.isDestroyed()) return false
  if (process.platform !== 'win32') return true

  const footprint = bounds ?? readScreenBounds(win)

  try {
    const api = getUser32()
    const hwnd = hwndFromBuffer(win.getNativeWindowHandle())

    if (!isWindowAlive(hwnd)) return false
    const parent = asHwnd(api.GetAncestor(hwnd, GA_PARENT))
    const desktop = asHwnd(api.GetDesktopWindow())
    if (parent && parent !== desktop) {
      api.SetParent(hwnd, 0n)
      const currentParent = asHwnd(api.GetAncestor(hwnd, GA_PARENT))
      // A detached top-level HWND can report the desktop window, not zero.
      if (currentParent && currentParent !== desktop) return false
      api.SetWindowPos(
        hwnd,
        HWND_TOP,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW
      )
      console.log('[wallpaper] Detached from WorkerW — footprint restored', footprint)
      nudgeDesktopComposition()
    }
    win.setBounds(footprint)
    return true
  } catch (error) {
    console.error('[wallpaper] Failed to detach wallpaper pin:', error)
    return false
  }
}

export type WallpaperBrowserWindow = BrowserWindow & {
  setAsWallpaper: () => void
}

export function withWallpaperApi(win: BrowserWindow): WallpaperBrowserWindow {
  const wallpaperWindow = win as WallpaperBrowserWindow
  wallpaperWindow.setAsWallpaper = () => {
    setAsWallpaper(win)
  }
  return wallpaperWindow
}
