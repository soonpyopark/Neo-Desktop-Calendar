/**
 * Optional real WorkerW smoke test on an interactive Windows desktop:
 * npx --no-install electron scripts/verify-desktop-native.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerHooks } from 'node:module'
import { app, BrowserWindow, screen } from 'electron'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier) &&
        context.parentURL?.endsWith('.ts')) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  }
})

const profile = mkdtempSync(join(tmpdir(), 'neo-workerw-'))
app.setPath('userData', profile)
app.on('window-all-closed', () => {})
app.on('quit', () => {
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* OS may hold a Chromium lock */ }
})

// Electron fires ready after the entry module finishes evaluating.
void app.whenReady().then(async () => {
  assert.equal(process.platform, 'win32')
  const { defaultWidgetBoundsInWorkArea, resolveDisplayPlacement } = await import('../src/main/displayGeometry.ts')
  const { DesktopModeController } = await import('../src/main/desktopMode.ts')
  const { clearWallpaperPin, getDesktopShellIdentity, getWindowDipScreenBounds, getWorkerEmbedIssue, resizePinnedWallpaper, setAsWallpaper } =
    await import('../src/main/wallpaper.ts')
  assert.deepEqual(defaultWidgetBoundsInWorkArea({ x: -1837, y: 29, width: 901, height: 804 },
    { x: -1920, y: 0, width: 1920, height: 1040 }),
  { x: -1837, y: 29, width: 1300, height: 1000 })
  assert.deepEqual(defaultWidgetBoundsInWorkArea({ x: -490, y: 100, width: 490, height: 650 },
    { x: -1024, y: 32, width: 1024, height: 736 }),
  { x: -1024, y: 32, width: 1024, height: 736 })

  assert.ok(getDesktopShellIdentity(), 'Windows Explorer desktop must be running')
  for (const display of screen.getAllDisplays()) {
    const { x, y } = display.workArea
    const bounds = { x: x + 40, y: y + 40, width: 240, height: 160 }
    const win = new BrowserWindow({ ...bounds, show: false, frame: false, transparent: true })
    try {
      await win.loadURL('about:blank')
      assert.equal(setAsWallpaper(win, bounds), null)
      win.showInactive()
      assert.equal(getWorkerEmbedIssue(win), null)
      const actual = getWindowDipScreenBounds(win)
      assert.ok(actual && Math.abs(actual.x - bounds.x) <= 4 && Math.abs(actual.y - bounds.y) <= 4)
      const resized = { ...bounds, width: 360, height: 260 }
      assert.equal(resizePinnedWallpaper(win, resized), true)
      assert.equal(getWorkerEmbedIssue(win), null)
      const afterResize = getWindowDipScreenBounds(win)
      assert.ok(afterResize && Math.abs(afterResize.width - resized.width) <= 4 &&
        Math.abs(afterResize.height - resized.height) <= 4)
      assert.equal(resizePinnedWallpaper(win, { ...bounds, x: x + 100_000 }), false)
      assert.deepEqual(getWindowDipScreenBounds(win), afterResize, 'rejected resize moved the calendar')
      assert.equal(setAsWallpaper(win, { ...bounds, x: x + 100_000 }), 'placement-failed')
      assert.equal(clearWallpaperPin(win, bounds), true)
      assert.equal(getWorkerEmbedIssue(win), 'connection-lost')
      assert.deepEqual(win.getBounds(), bounds)
      console.log(`Verified WorkerW connection, in-place resize, rejection and detach on display ${display.id}.`)
    } finally {
      win.destroy()
    }
  }
  const area = screen.getPrimaryDisplay().workArea
  const initial = { x: area.x + 70, y: area.y + 55, width: 240, height: 240 }
  const win = new BrowserWindow({ ...initial, show: false, frame: false, transparent: true })
  try {
    let widget = { launchMode: 'window', bounds: initial, displayPlacement: null }
    const controller = new DesktopModeController({
      getWindow: () => win,
      store: {
        getWidgetBounds: () => widget.bounds,
        getSettings: () => ({ widget }),
        setWidget: (patch) => { widget = { ...widget, ...patch } }
      }
    })
    const expected = defaultWidgetBoundsInWorkArea(win.getBounds(), area)
    controller.resetWindowSize()
    assert.deepEqual(win.getBounds(), expected)
    assert.deepEqual(widget.bounds, expected)
    assert.deepEqual(resolveDisplayPlacement(widget.displayPlacement, widget.bounds).bounds, expected)
    assert.equal(controller.getStatus().mode, 'window')
    controller.enterDesktop({ intentional: true, force: true })
    assert.equal(controller.getStatus().embedded, true)
    await new Promise((resolve) => setTimeout(resolve, 350))
    const smaller = { ...expected, width: Math.min(800, expected.width), height: Math.min(650, expected.height) }
    assert.equal(resizePinnedWallpaper(win, smaller), true)
    assert.equal(win.isResizable(), false, 'native resize left the desktop child unlocked')
    controller.resetWindowSize()
    assert.equal(controller.getStatus().embedded, true)
    assert.equal(widget.launchMode, 'desktop')
    assert.deepEqual(widget.bounds, expected)
    assert.deepEqual(resolveDisplayPlacement(widget.displayPlacement, widget.bounds).bounds, expected)
    assert.equal(getWorkerEmbedIssue(win), null)
    assert.equal(win.isResizable(), false)
    console.log('Verified reset and saved size in normal and WorkerW modes without changing modes.')
  } finally {
    clearWallpaperPin(win)
    win.destroy()
  }
  app.exit(0)
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
