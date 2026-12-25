/**
 * Static guard: WorkerW desktop clicks must not depend on per-button allowlists.
 * Run: node scripts/verify-embedded-clicks.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

const calendarGrid = read('src/renderer/src/components/CalendarGrid.tsx')
const hitZones = read('src/renderer/src/lib/embeddedHitZones.ts')
const main = read('src/main/main.ts')
const bridge = read('src/main/periodToolbarClickBridge.ts')
const ipc = read('src/shared/ipc.ts')
const wallpaper = read('src/renderer/src/components/WallpaperContainer.tsx')
const dialog = read('src/renderer/src/components/AppDialogProvider.tsx')
const panelApp = read('src/renderer/src/panel/PanelApp.tsx')
const panelWindows = read('src/shared/panelWindows.ts')
const interaction = read('src/renderer/src/components/InteractionUI.tsx')
const desktopMode = read('src/main/desktopMode.ts')
const recurrence = read('src/renderer/src/components/RecurrenceScopeDialog.tsx')
const rule = read('.cursor/rules/neo-desktop-clicks.mdc')

assert.match(ipc, /EMBEDDED_INTERACTIVE_ACTION/)
assert.match(ipc, /clientX\?: number/)
assert.match(hitZones, /collectEmbeddedInteractiveZones/)
assert.match(hitZones, /clickEmbeddedInteractiveAt/)
assert.match(hitZones, /closest\('\.day-cell'\)/)
assert.match(calendarGrid, /collectEmbeddedInteractiveZones/)
assert.match(calendarGrid, /clickEmbeddedInteractiveAt/)
assert.doesNotMatch(
  calendarGrid,
  /PERIOD_TOOLBAR_ACTION_ID_SET\.has\(action\)[\s\S]{0,400}EMBEDDED_HEADER_CHROME_ACTIONS/
)
assert.match(main, /EMBEDDED_INTERACTIVE_ACTION/)
assert.match(main, /clickForwardHitZones\.some\(\(zone\) => zone\.action === payload\.action\)/)
assert.match(main, /clientX: payload\.clientX/)
assert.match(bridge, /hits\.sort\(\(a, b\) => a\.width \* a\.height - b\.width \* b\.height\)/)
assert.match(dialog, /setAppDialogOpen/)
assert.match(dialog, /data-toolbar-action="app-dialog-confirm"/)
assert.match(dialog, /kind: 'appDialog'/)
assert.match(dialog, /shouldUseFloatingAppDialog/)
assert.match(dialog, /aria-label="닫기"/)
assert.match(panelWindows, /kind: 'appDialog'/)
assert.match(panelApp, /AppDialogPanelHost/)
assert.match(rule, /kind: 'appDialog'/)
assert.match(main, /shouldProcessEmbeddedToolbarClickAtPoint/)
assert.match(main, /shouldProcessEmbeddedClick: \(pt\) => shouldProcessEmbeddedToolbarClickAtPoint\(pt\)/)
assert.doesNotMatch(
  main,
  /function shouldProcessEmbeddedToolbarClickAtPoint[\s\S]*?if \(appDialogOpen\) return false/
)
assert.match(wallpaper, /isEmbeddedKeyboardCaptureActive/)
assert.match(wallpaper, /allowWhileEmbedded: true/)
assert.match(interaction, /isEmbeddedKeyboardCaptureActive/)
assert.match(desktopMode, /keepMouseCapture/)
assert.match(recurrence, /data-embedded-capture/)
assert.match(rule, /collectEmbeddedInteractiveZones/)
assert.match(rule, /다이얼로그가 열려 있어도/)

console.log('verify-embedded-clicks: ok')
