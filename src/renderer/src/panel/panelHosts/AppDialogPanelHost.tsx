import { useLayoutEffect, useRef, type ReactElement } from 'react'
import { AppDialogModal } from '../../components/AppDialogProvider'
import type { PanelWindowInit } from '../../../../shared/panelWindows'

export function AppDialogPanelHost({
  init
}: {
  init: Extract<PanelWindowInit, { kind: 'appDialog' }>
}): ReactElement {
  const measureRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const root = measureRef.current
    if (!root) return undefined

    const fitToContent = (): void => {
      const api = window.neoCalendar
      if (!api?.resizePanelWindow) return
      const height = Math.ceil(root.offsetHeight)
      const width = Math.ceil(root.offsetWidth)
      if (width < 280 || height < 160) return
      void api.resizePanelWindow({ width, height })
    }

    fitToContent()
    const observer = new ResizeObserver(fitToContent)
    observer.observe(root)
    return () => observer.disconnect()
  }, [init.message, init.title, init.dialogType])

  return (
    <div className="neo-panel-shell h-screen w-screen overflow-hidden">
      <div ref={measureRef} className="h-full w-full">
        <AppDialogModal
          layout="panel"
          dialog={{
            type: init.dialogType,
            message: init.message,
            title: init.title,
            confirmLabel: init.confirmLabel,
            cancelLabel: init.cancelLabel,
            extraLabel: init.extraLabel,
            variant: init.variant
          }}
          onClose={(result) => {
            window.neoCalendar.completeAppDialog?.({
              requestId: init.requestId,
              result
            })
          }}
        />
      </div>
    </div>
  )
}

export default AppDialogPanelHost
