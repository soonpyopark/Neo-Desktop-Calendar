/**
 * Validate the real on-disk settings and browser settings route in an isolated profile.
 * Run from the repo root: npx --no-install electron scripts/verify-month-display-store.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'

const profile = mkdtempSync(join(tmpdir(), 'neo-month-settings-'))
app.setPath('appData', profile)
app.setPath('userData', profile)
app.on('quit', () => {
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* Chromium may hold a lock */ }
})

async function verify() {
  await app.whenReady()
  const sourceUrl = new URL('../src/', import.meta.url).href
  // The app normally runs these modules in a CommonJS bundle.
  globalThis.__dirname = fileURLToPath(new URL('../out/main/', import.meta.url))
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.startsWith(sourceUrl) && /^\.{1,2}\//.test(specifier) && !extname(specifier)) {
        return nextResolve(`${specifier}.ts`, context)
      }
      return nextResolve(specifier, context)
    }
  })
  try {
    const { CalendarStore } = await import('../src/main/calendarStore/CalendarStore.ts')
    const { handleApiRequest } = await import('../src/main/webServer/apiRouter.ts')
    const root = join(profile, 'data')
    const member = { loginId: 'fixture', role: 'member' }
    let store = new CalendarStore(root)
    const options = (surface) => store.snapshotMetaForLogin(member.loginId, surface, false).settings.viewOptions
    const read = (surface) => options(surface).monthDisplayRange
    const setNative = (monthDisplayRange) => store.patchStoreSettings(
      { viewOptions: { monthDisplayRange } }, member.loginId, 'native'
    )
    const browserRequest = (method, path, body) => handleApiRequest({
      calendarStore: store,
      auth: { getBrowserUser: () => member },
      onStoreMutated() {}
    }, method, path, body, 'test-session', { headers: {} })
    const setBrowser = async (monthDisplayRange) => {
      const { status, body } = await browserRequest('PATCH', '/api/settings', {
        viewOptions: { monthDisplayRange }
      })
      assert.equal(status, 200)
      assert.equal(body.settings.viewOptions.monthDisplayRange, monthDisplayRange)
    }

    for (const surface of ['native', 'browser']) {
      const { showWeekNumbers, weekStartsOnSunday, roundedCorners, headerTitle, wrapEventTitles, monthDisplayRange } =
        options(surface)
      assert.deepEqual(
        [showWeekNumbers, weekStartsOnSunday, roundedCorners, headerTitle.enabled, wrapEventTitles, monthDisplayRange],
        [true, true, true, false, true, 'full-month']
      )
    }

    store.patchStoreSettings({ viewOptions: {
      roundedCorners: false,
      headerTitle: { ...options('native').headerTitle, enabled: true }
    } }, member.loginId, 'native')
    setNative('four-weeks')
    store = new CalendarStore(root)
    assert.equal(read('native'), 'four-weeks')
    assert.equal(read('browser'), 'full-month')
    assert.equal(options('native').roundedCorners, false)
    assert.equal(options('native').headerTitle.enabled, true)
    assert.equal(options('browser').roundedCorners, true)
    assert.equal(options('browser').headerTitle.enabled, false)

    await setBrowser('four-weeks')
    setNative('full-month')
    store = new CalendarStore(root)
    assert.equal(read('native'), 'full-month')
    const { status, body } = await browserRequest('GET', '/api/store')
    assert.equal(status, 200)
    assert.equal(body.settings.viewOptions.monthDisplayRange, 'four-weeks')
    await setBrowser('full-month')
    assert.equal(read('browser'), 'full-month')
    console.log('Verified install defaults, saved overrides, and month display persistence on desktop and browser.')
  } finally {
    hooks.deregister()
    delete globalThis.__dirname
  }
}

verify().then(() => app.exit(0), (error) => {
  console.error(error)
  app.exit(1)
})
