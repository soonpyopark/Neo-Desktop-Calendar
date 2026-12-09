/**
 * Native bridge regression fixtures (no mouse movement or desktop changes).
 * Run: node scripts/verify-day-cell-clicks.mjs
 */
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

const bridgeUrl = new URL('../src/main/dayCellDblClickBridge.ts', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === bridgeUrl.href && specifier === './globalMouseHook') {
      return { shortCircuit: true, url: 'data:text/javascript,export const subscribeGlobalMouseDown=()=>()=>{}' }
    }
    return next(specifier, context)
  }
})

const { DayCellDblClickBridge } = await import(bridgeUrl)
const hitZones = [
  { dateKey: '2026-08-30', x: 20, y: 62, width: 100, height: 80 },
  { dateKey: '2026-08-31', x: 120, y: 62, width: 100, height: 80 },
  { dateKey: '2026-10-01', x: 420, y: 382, width: 100, height: 80 },
  { dateKey: '2026-10-02', x: 520, y: 382, width: 100, height: 80 },
  { dateKey: '2026-10-03', x: 620, y: 382, width: 100, height: 80 }
]

function fixture() {
  const origin = { x: -1800, y: 70 }
  const state = { origin: { ...origin }, revision: 1, desktopClick: true, zones: hitZones }
  const opened = []
  const bridge = new DayCellDblClickBridge({
    isArmed: () => true,
    getScreenOrigin: () => state.origin,
    getZones: () => state.zones,
    getRevision: () => state.revision,
    shouldProcessEmbeddedClick: () => state.desktopClick,
    onQuickEditClick: (hit) => opened.push(hit)
  })
  return {
    state,
    opened,
    press(x, y, button = 'left') {
      bridge.handleMouseDown({ x: origin.x + x, y: origin.y + y }, button)
    }
  }
}

for (const zone of hitZones) {
  const { press, opened } = fixture()
  press(zone.x + 5, zone.y + 5)
  press(zone.x + 6, zone.y + 5, 'left-dblclick')
  assert.deepEqual(opened.map((hit) => hit.dateKey), [zone.dateKey])
}

// Coordinates below the visible last row, above the first, and in the week-number gutter.
for (const point of [[630, 462], [30, 61], [19, 70]]) {
  const { press, opened } = fixture()
  press(...point)
  press(...point)
  assert.deepEqual(opened, [])
}

for (const change of ['cross-cell', 'clipped-edge', 'view-changed', 'moved-window', 'desktop-icon', 'cleared-zones']) {
  const { state, press, opened } = fixture()
  const [x, y] = change === 'clipped-edge' ? [630, 461] : [119, 70]
  press(x, y)
  if (change === 'view-changed') state.revision += 1
  if (change === 'moved-window') state.origin.x -= 1
  if (change === 'desktop-icon') state.desktopClick = false
  if (change === 'cleared-zones') state.zones = []
  press(x + Number(change === 'cross-cell'), y + Number(change === 'clipped-edge'), 'left-dblclick')
  assert.deepEqual(opened, [], change)
}

const orphan = fixture()
orphan.press(30, 70, 'left-dblclick')
assert.deepEqual(orphan.opened, [], 'Windows double-click message without an accepted first press')
const far = fixture()
far.press(30, 70)
far.press(100, 70)
assert.deepEqual(far.opened, [], 'two distant presses within one cell are not a double-click')
console.log('Verified adjacent-month dates, clipped boundaries, stale layouts, and click-through exclusions.')
