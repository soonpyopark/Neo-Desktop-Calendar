/**
 * Neo remote-mode smoke test. Run on Windows: node scripts/verify-agent-connection.mjs
 * Builds a temporary copy and drives the real renderer preload over Electron IPC.
 * The remote server is a loopback fixture; both logins and all data are disposable.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const loopback = '127.0.0.1'
const local = { loginId: 'smoke-local-admin', password: 'LocalSmoke!2026' }
const remote = { loginId: 'smoke-remote-member', password: 'RemoteSmoke!2026' }
const remoteUser = { loginId: remote.loginId, displayName: 'Remote smoke member', role: 'member' }
const remoteCalendar = { id: 'smoke-remote-calendar', name: 'Remote smoke calendar', color: '#039be5', visible: true }
const day = '2026-09-15'
const dates = { allDay: true, startDate: day, endDate: day }
const filename = 'agent-smoke.png'
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5sAAAAASUVORK5CYII=',
  'base64'
)

async function listen(server) {
  server.listen(0, loopback)
  await once(server, 'listening')
  return server.address().port
}

async function until(description, check, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  do {
    const result = await check()
    if (result) return result
    await delay(50)
  } while (Date.now() < deadline)
  assert.fail(`Timed out waiting for ${description}`)
}

async function fixtureServer(settings) {
  const token = randomUUID()
  const events = new Map()
  const files = new Map()
  const ws = new WebSocketServer({ noServer: true })
  const json = (res, body, status = 200) =>
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
  const body = async (req) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    return Buffer.concat(chunks)
  }
  const authenticated = (req) =>
    req.headers.authorization === `Bearer ${token}` || req.headers['x-admin-token'] === token
  let healthy = false
  let loggedIn = false
  let receivedLogins = 0
  let stopped = false
  const server = createServer((req, res) => {
    void route(req, res).catch((error) => {
      console.error('[agent fixture]', error)
      json(res, { ok: false, error: 'Fixture request failed' }, 500)
    })
  })

  async function route(req, res) {
    const { pathname, searchParams } = new URL(req.url, 'http://fixture')
    const route = `${req.method} ${pathname}`
    if (route === 'GET /api/health') {
      return json(res, { ok: healthy }, healthy ? 200 : 503)
    }
    if (route === 'GET /api/auth/session') {
      return json(res, { user: loggedIn && authenticated(req) ? remoteUser : null })
    }
    if (route === 'GET /api/auth/default-admin-hint') return json(res, { show: false })
    if (route === 'POST /api/auth/login') {
      const { loginId, password } = JSON.parse(await body(req))
      if (loginId !== remote.loginId || password !== remote.password) {
        return json(res, { ok: false, error: 'Invalid fixture login' }, 401)
      }
      loggedIn = true
      receivedLogins++
      return json(res, { ok: true, user: remoteUser, token })
    }
    if (route === 'POST /api/auth/logout') {
      if (authenticated(req)) loggedIn = false
      return json(res, { ok: true })
    }
    if (!loggedIn || !authenticated(req)) {
      return json(res, { ok: false, error: 'Login required' }, 401)
    }
    if (route === 'GET /api/store') {
      return json(res, { settings, calendars: [remoteCalendar], events: [], tags: [] })
    }
    if (route === 'GET /api/events' || route === 'GET /api/search') {
      const calendarId = searchParams.get('calendarId')
      return json(res, [...events.values()].filter((event) =>
        !calendarId || event.calendarId === calendarId
      ))
    }
    if (route === 'POST /api/events') {
      const input = JSON.parse(await body(req))
      assert.equal(input.calendarId, remoteCalendar.id)
      const event = { ...input, id: `remote-${randomUUID()}`, ownerLoginId: remote.loginId }
      events.set(event.id, event)
      return json(res, event)
    }

    const [, id, attachmentId] = pathname.match(
      /^\/api\/events\/([^/]+)(?:\/attachments(?:\/([^/]+)\/file)?)?$/
    ) ?? []
    const event = events.get(id)
    if (!event) return json(res, { ok: false, error: 'Fixture route not found' }, 404)
    if (req.method === 'POST' && pathname.endsWith('/attachments')) {
      const bytes = await body(req)
      const type = req.headers['content-type'] ?? ''
      let upload
      if (type.startsWith('multipart/form-data;')) {
        const form = await new Response(bytes, { headers: { 'Content-Type': type } }).formData()
        const file = form.get('files') ?? form.get('file')
        upload = { name: file.name, mime: file.type, data: Buffer.from(await file.arrayBuffer()) }
      } else {
        const [file] = JSON.parse(bytes).files
        upload = { name: file.name, mime: file.mime, data: Buffer.from(file.dataBase64, 'base64') }
      }
      assert.equal(upload.name, filename)
      assert.equal(upload.mime, 'image/png')
      assert.deepEqual(upload.data, image, 'Attachment bytes received by server')
      const meta = { id: 'remote-file', name: upload.name, mime: upload.mime, storedName: filename }
      files.set(meta.id, upload.data)
      event.attachments = [meta]
      return json(res, event)
    }
    if (req.method === 'GET' && attachmentId && files.has(attachmentId)) {
      return res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Disposition': `attachment; filename="${filename}"`
      }).end(files.get(attachmentId))
    }
    if (req.method === 'GET' && pathname === `/api/events/${id}`) return json(res, event)
    if (['PATCH', 'PUT'].includes(req.method) && pathname === `/api/events/${id}`) {
      Object.assign(event, JSON.parse(await body(req)))
      return json(res, event)
    }
    return json(res, { ok: false, error: 'Fixture route not found' }, 404)
  }

  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://fixture').pathname !== '/ws') return socket.destroy()
    ws.handleUpgrade(req, socket, head, () => {})
  })
  const port = await listen(server)
  return {
    origin: `http://${loopback}:${port}`,
    markHealthy: () => { healthy = true },
    get logins() { return receivedLogins },
    get clientCount() { return ws.clients.size },
    event: (id) => events.get(id),
    notify() {
      for (const client of ws.clients) client.send(JSON.stringify({ type: 'store-changed' }))
    },
    async stop() {
      if (stopped) return
      stopped = true
      for (const client of ws.clients) client.terminate()
      ws.close()
      const closed = new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve())
      })
      server.closeAllConnections()
      await closed
    }
  }
}

// Loaded by the temporary Electron entry after the production main registers startup.
export async function verifyInElectron(app, BrowserWindow) {
  let fixture
  let execute
  try {
    await app.whenReady()
    const contents = await until('the real Neo renderer', () =>
      BrowserWindow.getAllWindows().map((win) => win.webContents).find((web) =>
        web.getURL().endsWith('/renderer/index.html') && !web.isLoadingMainFrame()
      )
    )
    execute = (js) => contents.executeJavaScript(js)
    const call = (method, ...args) =>
      execute(`window.neoCalendar[${JSON.stringify(method)}](...${JSON.stringify(args)})`)
    const status = () => call('getAgentStatus')
    const login = ({ loginId, password }) => call('login', loginId, password, false)
    const watchRenderer = () => execute(`(() => {
      const api = window.neoCalendar
      for (const key of ['getAgentStatus', 'testAgentConnection', 'setAgentOrigin', 'onAgentStatusChanged']) {
        if (typeof api[key] !== 'function') throw Error('Missing preload API: ' + key)
      }
      const smoke = window.agentSmoke = { statuses: [], changes: 0 }
      smoke.offStatus = api.onAgentStatusChanged((status) => smoke.statuses.push(status))
      smoke.offStore = api.onStoreChanged(() => smoke.changes++)
    })()`)
    // Switching modes reloads the renderer, so its preload listeners must be attached again.
    const setOrigin = async (origin) => {
      const reloaded = once(contents, 'did-finish-load')
      await call('setAgentOrigin', origin).catch((error) => {
        if (!/Script failed to execute|destroyed|navigat/i.test(String(error))) throw error
      })
      await Promise.race([reloaded, delay(10_000).then(() => assert.fail('Renderer did not reload'))])
      await watchRenderer()
    }

    assert.equal(resolve(await call('getDataRoot')), resolve(process.env.DATA_ROOT), 'Isolated data root')
    assert.equal((await login(local)).user?.loginId, local.loginId, 'Local fixture login')
    const localCalendar = await call('createCalendar', { name: 'Local sentinel calendar', color: '#c2185b' })
    const localInput = { ...dates, calendarId: localCalendar.id, title: 'Local sentinel event' }
    const sentinel = await call('addEvent', localInput)
    const localQuery = { calendarId: localCalendar.id, from: day, to: day }
    assert.deepEqual((await call('listCalendarEvents', localQuery)).map((item) => item.id), [sentinel.id])
    const { settings } = await call('getCalendarStore')
    console.log('Verified isolated Windows Electron and local sentinel setup.')

    await watchRenderer()
    fixture = await fixtureServer({ ...settings, ownerName: remote.loginId })
    const { origin } = fixture
    assert.equal((await status()).origin, null, 'Initially local')
    await assert.rejects(call('testAgentConnection', origin), 'Unhealthy endpoint must fail the probe')
    fixture.markHealthy()
    assert.equal((await call('testAgentConnection', `${origin}/`)).origin, origin)
    assert.equal((await status()).origin, null, 'Successful probe must not select the origin')
    await setOrigin(origin)
    assert.equal(await call('getAuth'), null, 'The local admin must not become the remote session')
    assert.deepEqual((await login(remote)).user, remoteUser)
    assert.equal(fixture.logins, 1, 'Sign-in reached the remote server')
    assert.deepEqual(await call('getAuth'), remoteUser, 'Subsequent IPC uses the remote session')
    await until('connected/live agent status', async () => {
      const current = await status()
      return current.origin === origin && current.connected && current.live && fixture.clientCount > 0
    })
    await until('live status notification in the renderer', () => execute(
      `window.agentSmoke.statuses.some(s => s.origin === ${JSON.stringify(origin)} && s.connected && s.live)`
    ))
    assert.deepEqual((await call('getCalendarStore')).calendars.map((item) => item.id), [remoteCalendar.id])
    console.log('Verified health probe, origin selection, remote server login, and live status.')

    const eventInput = { ...dates, calendarId: remoteCalendar.id, title: 'New remote event' }
    const added = await call('addEvent', eventInput)
    assert.equal(fixture.event(added.id)?.title, eventInput.title, 'Create reached the remote server')
    const patch = { title: 'Edited remote event' }
    assert.equal((await call('editEvent', added.id, patch)).title, patch.title)
    assert.equal(fixture.event(added.id)?.title, patch.title, 'Edit reached the remote server')
    const withFile = await execute(`window.neoCalendar.addEventAttachmentBuffers(${JSON.stringify(added.id)}, [{
      name: ${JSON.stringify(filename)}, mime: 'image/png', data: new Uint8Array(${JSON.stringify([...image])})
    }])`)
    assert.equal(withFile.attachments?.[0]?.name, filename)
    const file = await call('readEventAttachmentImage', added.id, withFile.attachments[0].id)
    assert.equal(file.dataUrl, `data:image/png;base64,${image.toString('base64')}`, 'Remote attachment round trip')

    const changes = await execute('window.agentSmoke.changes')
    const externalTitle = 'Changed by the remote fixture'
    fixture.event(added.id).title = externalTitle
    fixture.notify()
    await until('store-changed delivery from remote /ws to renderer', () =>
      execute(`window.agentSmoke.changes > ${changes}`)
    )
    assert.equal((await call('getCalendarEvent', added.id))?.title, externalTitle)
    console.log('Verified remote event writes, binary attachment round trip, and store update IPC.')

    await fixture.stop()
    await until('offline status without deselecting the agent', async () => {
      const current = await status()
      return current.origin === origin && !current.live
    })
    const offlineEvents = await call('listCalendarEvents', localQuery).catch(() => [])
    assert.ok(!offlineEvents.some((item) => item.id === sentinel.id), 'Offline reads must not expose local events')
    assert.notEqual((await login(local).catch(() => null))?.ok, true, 'Offline login must not use local credentials')
    await assert.rejects(call('addEvent', { ...localInput, title: 'Must not be written locally' }),
      'Offline writes must fail even with a valid local calendar')

    await setOrigin(null)
    assert.equal((await status()).origin, null)
    assert.equal((await login(local)).user?.loginId, local.loginId)
    const localEvents = (await call('listCalendarEvents', { from: day, to: day }))
      .filter((item) => item.calendarId !== 'holidays-kr')
    assert.deepEqual(localEvents.map(({ id, title }) => ({ id, title })), [
      { id: sentinel.id, title: sentinel.title }
    ], 'Local store must be unchanged after remote writes and outage')
    console.log('Verified no fallback while offline and unchanged local data after explicit disconnect.')
  } finally {
    await execute?.('window.agentSmoke?.offStatus(); window.agentSmoke?.offStore()').catch(() => {})
    await fixture?.stop()
  }
}

async function run() {
  assert.equal(process.platform, 'win32', 'Run this smoke test with the Windows Electron app')
  const scratch = await mkdtemp(join(tmpdir(), 'neo-agent-smoke-'))
  try {
    // The production build has a plugin that writes to out/ irrespective of --outDir.
    // Build in a scratch source copy so that plugin, Vite, and Electron cannot touch repo state.
    const entries = ['src', 'electron.vite.config.ts', 'tsconfig.json', 'tsconfig.web.json', 'tsconfig.node.json']
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    await Promise.all([
      ...entries.map((name) => cp(join(root, name), join(scratch, name), { recursive: true })),
      symlink(join(root, 'node_modules'), join(scratch, 'node_modules'), 'junction'),
      writeFile(join(scratch, 'package.json'), JSON.stringify({ ...pkg, main: './verify-entry.cjs' }))
    ])
    process.chdir(scratch)
    try {
      const { build } = await import('electron-vite')
      await build({ logLevel: 'warn', cacheDir: join(scratch, 'vite-cache') })
    } finally {
      process.chdir(root)
    }
    await mkdir(join(scratch, 'appData'))
    await writeFile(join(scratch, 'verify-entry.cjs'), `
const { app, BrowserWindow } = require('electron')
app.setPath('appData', require('node:path').join(process.cwd(), 'appData'))
require('./out/main/main.js')
import(${JSON.stringify(import.meta.url)}).then(({ verifyInElectron }) =>
  verifyInElectron(app, BrowserWindow)
).then(() => app.exit(0), (error) => {
  require('node:fs').writeSync(2, (error && error.stack || String(error)) + '\\n')
  app.exit(1)
})
`)
    const portHolder = createServer()
    const port = await listen(portHolder)
    await new Promise((resolve) => portHolder.close(resolve))
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/^(?:ELECTRON_|NODE_|VITE_|MYCALENDAR_|NEOCALENDAR_|NEO_|ADMIN_)/i.test(key)
    ))
    Object.assign(env, {
      DATA_ROOT: join(scratch, 'data'),
      MYCALENDAR_ADMIN_ID: local.loginId,
      MYCALENDAR_ADMIN_PW: local.password,
      PORT: String(port),
      HOSTNAME: loopback,
      HTTPS_ENABLED: 'false',
      NO_PROXY: `${loopback},localhost`
    })
    const { default: electron } = await import('electron')
    const child = spawn(electron, [scratch], { cwd: scratch, env, stdio: 'inherit', timeout: 60_000 })
    const [code, signal] = await once(child, 'close')
    assert.equal(code, 0, `Windows Electron smoke test failed${signal ? ` (${signal}, possibly timed out)` : ''}`)
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

if (!process.versions.electron) {
  run().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
