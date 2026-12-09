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
  const { clearWallpaperPin, getDesktopShellIdentity, getWindowDipScreenBounds, getWorkerEmbedIssue, setAsWallpaper } =
    await import('../src/main/wallpaper.ts')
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
      assert.equal(setAsWallpaper(win, { ...bounds, x: x + 100_000 }), 'placement-failed')
      assert.equal(clearWallpaperPin(win, bounds), true)
      assert.equal(getWorkerEmbedIssue(win), 'connection-lost')
      assert.deepEqual(win.getBounds(), bounds)
      console.log(`Verified WorkerW connection, hit-test origin, rejection and detach on display ${display.id}.`)
    } finally {
      win.destroy()
    }
  }
  app.exit(0)
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
