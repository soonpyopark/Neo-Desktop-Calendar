import { type ReactElement } from 'react'
import { UpdateCheckPanel } from '../../components/UpdateCheckPanel'
import type { PanelWindowInit } from '../../../../shared/panelWindows'
import { usePanelRouter } from '../usePanelEventHelpers'

export function UpdateCheckPanelHost({
  init
}: {
  init: Extract<PanelWindowInit, { kind: 'updateCheck' }>
}): ReactElement {
  const { closePanel } = usePanelRouter()

  return (
    <div className="neo-panel-shell h-screen w-screen overflow-hidden">
      <UpdateCheckPanel
        surface="floating"
        open
        source={init.source ?? 'manual'}
        initialResult={init.result ?? null}
        onClose={closePanel}
      />
    </div>
  )
}

export default UpdateCheckPanelHost
