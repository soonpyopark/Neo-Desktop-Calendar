import { BrowserWindow, screen } from 'electron'
import koffi from 'koffi'
import { dipBoundsToPhysical } from './displayGeometry'
import type { DesktopEmbedIssue, WidgetBounds } from '../shared/ipc'

/**
 * Desktop wallpaper attachment.
 *
 * Principle #1: WorkerW SetParent (under icons).
 * Multi-monitor: WorkerW usually spans the virtual desktop; child position
 * is parent-relative via ScreenToClient / physical rect subtraction.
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
let embeddedFootprint: WidgetBounds | null = null
let lastOriginMismatch: string | null = null
const POSITION_TOLERANCE_PX = 4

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

/** Changes when Explorer replaces its desktop shell, even without a display event. */
export function getDesktopShellIdentity(): string | null {
  if (process.platform !== 'win32') return null
  try {
    const progman = asHwnd(getUser32().FindWindowW('Progman', null))
    const desktop = findDesktopShellWindow()
    const pid = progman ? windowProcessId(progman) : 0
    return pid && desktop && windowProcessId(desktop) === pid
      ? `${pid}:${progman}:${desktop}`
      : null
  } catch {
    return null
  }
}

/**
 * Locate an existing WorkerW behind SHELLDLL_DefView. Does not send 0x052C —
 * that message recreates the desktop host and can scatter icons, especially
 * when Explorer is still laying out a multi-monitor session at logon.
 */
function findExistingWorkerW(): bigint {
  const api = getUser32()
  const progman = asHwnd(api.FindWindowW('Progman', null))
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

  if (workerw !== 0n) return workerw
  return asHwnd(api.FindWindowExW(progman, 0n, 'WorkerW', null))
}

/** Progman + SHELLDLL_DefView exist — Explorer finished the desktop shell. */
export function isExplorerDesktopReady(): boolean {
  return getDesktopShellIdentity() !== null
}

/**
 * Find the WorkerW that sits behind SHELLDLL_DefView.
 * Reuse Explorer's existing host first. Spawn only when it is missing and
 * the desktop shell is already up — never on every topology / embed call.
 */
function findWorkerW(shellIdentity: string): bigint {
  let workerw = findExistingWorkerW()
  if (workerw || spawnedForShell === shellIdentity) return workerw

  const api = getUser32()
  const progman = asHwnd(api.FindWindowW('Progman', null))
  if (progman === 0n) return 0n

  // Never send (0xD, 0x1); that variant can rebuild the icon layout.
  spawnedForShell = shellIdentity
  console.log('[wallpaper] WorkerW missing — requesting host once for this Explorer shell')
  api.SendMessageTimeoutW(progman, WM_SPAWN_WORKERW, 0n, 0n, SMTO_ABORTIFHUNG, 300, null)
  workerw = findExistingWorkerW()
  return workerw
}

function findDesktopShellWindow(): bigint {
  const api = getUser32()
  const progman = asHwnd(api.FindWindowW('Progman', null))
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
    const workerw = findWorkerW(shellIdentity)
    if (!workerw) return 'host-unavailable'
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
    if (!placeVerifiedWallpaperChild(hwnd, workerw, target)) return 'placement-failed'
    cachedWorkerW = workerw
    embeddedHwnd = hwnd
    embeddedFootprint = { ...footprint }
    console.log(`[wallpaper] ${alreadyAttached ? 'Repositioned on' : 'Attached to'} WorkerW`, {
      footprint,
      displayId: display.id,
      scaleFactor: display.scaleFactor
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
