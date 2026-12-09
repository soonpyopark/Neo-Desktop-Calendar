import { screen } from 'electron'
import koffi from 'koffi'

const WH_MOUSE_LL = 14
const WM_LBUTTONDOWN = 0x0201
const WM_LBUTTONDBLCLK = 0x0203
const WM_RBUTTONDOWN = 0x0204

export type ScreenPoint = { x: number; y: number }
export type MouseButton = 'left' | 'left-dblclick' | 'right'
export type MouseDownListener = (pt: ScreenPoint, button: MouseButton) => void

let hook: unknown = null
let hookProc: unknown = null
let installHook: (() => unknown) | undefined
let CallNextHookEx: (
  h: unknown,
  code: number,
  wParam: number,
  lParam: unknown
) => bigint
let UnhookWindowsHookEx: (h: unknown) => number
const listeners = new Set<MouseDownListener>()

function bindHook(): void {
  const user32 = koffi.load('user32.dll')
  const kernel32 = koffi.load('kernel32.dll')
  CallNextHookEx = user32.func('CallNextHookEx', 'intptr', [
    'void *',
    'int',
    'uintptr',
    'void *'
  ]) as typeof CallNextHookEx
  UnhookWindowsHookEx = user32.func('UnhookWindowsHookEx', 'bool', ['void *']) as (
    h: unknown
  ) => number

  const LowLevelMouseProc = koffi.proto(
    'intptr __stdcall NeoGlobalLowLevelMouseProc(int nCode, uintptr wParam, void *lParam)'
  )
  // MSLLHOOKSTRUCT begins with the POINT from the actual mouse message.
  const NativePoint = koffi.struct('NeoGlobalMousePoint', { x: 'long', y: 'long' })
  const SetWindowsHookExW = user32.func('SetWindowsHookExW', 'void *', [
    'int',
    'void *',
    'void *',
    'uint32'
  ]) as (idHook: number, proc: unknown, mod: unknown, threadId: number) => unknown
  const GetModuleHandleW = kernel32.func('GetModuleHandleW', 'void *', ['void *']) as (
    name: unknown
  ) => unknown

  hookProc = koffi.register(
    (nCode: number, wParam: number, lParam: unknown): bigint => {
      try {
        if (nCode >= 0) {
          let button: MouseButton | null = null
          if (wParam === WM_LBUTTONDOWN) button = 'left'
          else if (wParam === WM_LBUTTONDBLCLK) button = 'left-dblclick'
          else if (wParam === WM_RBUTTONDOWN) button = 'right'
          if (button && listeners.size > 0) {
            const physical = koffi.decode(lParam, NativePoint) as ScreenPoint
            const pt = screen.screenToDipPoint(physical)
            // Let CallNextHookEx / desktop icon handlers run before we synthesize clicks.
            setTimeout(() => {
              for (const listener of listeners) {
                try {
                  listener(pt, button)
                } catch (error) {
                  console.error('[global-mouse] listener error:', error)
                }
              }
            }, 0)
          }
        }
      } catch (error) {
        console.error('[global-mouse] hook error:', error)
      }
      return CallNextHookEx(hook, nCode, wParam, lParam)
    },
    koffi.pointer(LowLevelMouseProc)
  )

  installHook = () => SetWindowsHookExW(WH_MOUSE_LL, hookProc, GetModuleHandleW(null), 0)
}

/** Failed installation is recoverable; subscribers remain registered for the next attempt. */
export function ensureGlobalMouseHook(): boolean {
  if (hook) return true
  if (process.platform !== 'win32') return false
  try {
    if (!installHook) bindHook()
    hook = installHook?.() ?? null
    if (!hook) console.warn('[desktop-input] SetWindowsHookExW(WH_MOUSE_LL) failed')
  } catch (error) {
    console.warn('[desktop-input] could not initialize mouse hook', error)
  }
  return Boolean(hook)
}

/** Subscribe to global mouse-button-down events (DIP screen coords). */
export function subscribeGlobalMouseDown(listener: MouseDownListener): () => void {
  if (process.platform !== 'win32') return () => undefined
  listeners.add(listener)
  ensureGlobalMouseHook()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && hook) {
      UnhookWindowsHookEx(hook)
      hook = null
    }
  }
}
