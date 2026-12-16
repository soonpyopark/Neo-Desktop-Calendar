import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { LoginDialog } from '../../components/LoginDialog'
import { useCalendarStore } from '../../hooks/useCalendarStore'
import type { PanelWindowInit } from '../../../../shared/panelWindows'
import { usePanelRouter, usePanelTheme } from '../usePanelEventHelpers'

type Init = Extract<PanelWindowInit, { kind: 'login' }>

const PANEL_CHROME_PAD = 16

export function LoginPanelHost({ init }: { init: Init }): ReactElement {
  const { closePanel } = usePanelRouter()
  const { store, loading } = useCalendarStore()
  usePanelTheme(store.settings, loading)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const measureRef = useRef<HTMLDivElement | null>(null)
  const lastSizeRef = useRef({ width: 0, height: 0 })

  useLayoutEffect(() => {
    const root = measureRef.current
    if (!root) return undefined

    const fitToContent = (): void => {
      const api = window.neoCalendar
      if (!api?.resizePanelWindow) return
      // Measure intrinsic content — not the window-filling shell (avoids resize feedback).
      const height = Math.ceil(root.offsetHeight + PANEL_CHROME_PAD)
      const width = Math.ceil(root.offsetWidth + PANEL_CHROME_PAD)
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 200 || height < 120) {
        return
      }
      const prev = lastSizeRef.current
      if (Math.abs(prev.width - width) < 2 && Math.abs(prev.height - height) < 2) return
      lastSizeRef.current = { width, height }
      void api.resizePanelWindow({ width, height })
    }

    fitToContent()
    const observer = new ResizeObserver(fitToContent)
    observer.observe(root)
    return () => observer.disconnect()
  }, [busy, error])

  const handleLogin = async (
    loginId: string,
    password: string,
    remember: boolean
  ): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await window.neoCalendar.login(loginId, password, remember)
      if (!result.ok) {
        setError(result.error)
        return
      }
      closePanel()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="neo-panel-shell flex h-screen w-screen items-start justify-center overflow-hidden p-2">
      {/* w-max: width follows the dialog, not the BrowserWindow (breaks resize loops). */}
      <div ref={measureRef} className="w-max max-w-full shrink-0">
        <LoginDialog
          surface="floating"
          open
          busy={busy}
          error={error}
          dismissible={false}
          onClose={() => {
            /* Guest wall — stay open until login succeeds (closePanel runs after ok). */
          }}
          onSubmit={handleLogin}
        />
      </div>
    </div>
  )
}

export default LoginPanelHost
