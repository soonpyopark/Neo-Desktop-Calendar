/**
 * Exercise the real month grid and portrait preview with an isolated IPC recorder.
 * With the local Vite server running: npx --no-install electron scripts/verify-day-cell-renderer.mjs
 * Add --wrap-only, --header-only, --four-weeks-only, or --logout-only to run a focused cross-surface check.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'

const profile = mkdtempSync(join(tmpdir(), 'neo-month-boundary-'))
app.setPath('userData', profile)
app.on('window-all-closed', () => {})
app.on('quit', () => {
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* Chromium may hold a lock */ }
})

async function mountFixture(surface = 'native') {
  const entry = await (await fetch(document.querySelector('script[src*=panelMain]').src)).text()
  const locate = (name) => entry.match(new RegExp(`from "([^"]*/deps/${name}\\.js\\?[^"]+)"`))[1]
  const React = (await import(locate('react'))).default
  const { createRoot } = (await import(locate('react-dom_client'))).default
  const gridSource = await (await fetch('/src/components/CalendarGrid.tsx')).text()
  const { CalendarGrid } = await import('/src/components/CalendarGrid.tsx')
  const { DayListPreviewPanel } = await import('/src/components/DayListPreviewPanel.tsx')
  const { DayQuickEditPopover } = await import('/src/components/DayQuickEditPopover.tsx')
  const { EventEditor } = await import('/src/components/EventEditor.tsx')
  const { AppDialogProvider } = await import('/src/components/AppDialogProvider.tsx')
  const { AttachmentViewerProvider } = await import('/src/components/AttachmentViewerProvider.tsx')
  const { applyThemeFromStoreSettings } = await import('/src/lib/colorScheme.ts')
  const hook = await (await fetch('/src/hooks/useCalendarStore.ts')).text()
  const defaultsUrl = hook.match(/from "([^"]*\/shared\/calendarDefaults\.ts[^"]*)"/)[1]
  const { createEmptySnapshot } = await import(defaultsUrl)
  const sharedUrl = (file) => new URL(file, new URL(defaultsUrl, location.href))
  const viewOptions = await import(sharedUrl('./viewOptionsBySurface.ts'))
  const { skinPresetsFor } = await import(sharedUrl('./calendarSkin.ts'))
  const { DEFAULT_EVENT_TEXT_OPTIONS } = await import(sharedUrl('./eventLayoutMetrics.ts'))
  const hit = await import(gridSource.match(/from "([^"]*dayCellHitTest\.ts[^"]*)"/)[1])
  const { getMonthWithMostVisibleDays } = await import('/src/lib/calendarUtils.ts')
  await import('/src/index.css')
  const NativeDate = Date
  let today = [2026, 8, 15, 12]
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : today)) }
  }
  const store = createEmptySnapshot()
  store.settings.viewOptions.weekStartsOnSunday = true
  // Keep the square, expanded layout for comparisons unrelated to install defaults.
  store.settings.viewOptions.roundedCorners = false
  store.settings.viewOptions.headerTitle.enabled = true
  store.settings.ownerName = 'fixture'
  const fixture = window.boundaryFixture = { opened: [], approved: [], zones: [], revision: 0, hit }
  fixture.setToday = (year, month, day) => { today = [year, month - 1, day, 12] }
  fixture.applyThemeFromStoreSettings = applyThemeFromStoreSettings
  fixture.viewOptions = viewOptions
  fixture.skinPresetsFor = skinPresetsFor
  fixture.createEmptySnapshot = createEmptySnapshot
  fixture.getMonthWithMostVisibleDays = getMonthWithMostVisibleDays
  fixture.defaultEventTextOptions = DEFAULT_EVENT_TEXT_OPTIONS
  fixture.settingsPatches = []
  fixture.logoutCalls = 0
  const storeListeners = new Set()
  const notifyStore = () => { for (const listener of storeListeners) listener() }
  fixture.readViewOptions = (surface) =>
    viewOptions.projectViewOptionsForClient(store.settings, surface).viewOptions
  fixture.setViewOptions = (patch, surface = 'native') => {
    store.settings = viewOptions.applyViewOptionsPatch(store.settings, patch, surface)
    notifyStore()
  }
  fixture.setEvents = (events) => {
    store.calendars = [{ id: 'fixture', visible: true, name: 'Fixture', color: '#039be5' }]
    store.events = events
    notifyStore()
  }
  fixture.setDateColors = (dayKey, stripe, highlight) => {
    store.settings.dayColors = { [dayKey]: stripe }
    store.settings.dayHighlights = { [dayKey]: highlight }
    notifyStore()
  }
  fixture.datePaletteChanges = []
  const snapshot = () => ({
    ...store,
    settings: viewOptions.projectViewOptionsForClient(store.settings, surface)
  })
  const noop = () => {}
  window.neoCalendar = {
    supportsDesktopEmbed: surface === 'native',
    ...(surface === 'native' ? {
      resetWindowSize: async () => {
        fixture.sizeResets = (fixture.sizeResets ?? 0) + 1
        fixture.setViewOptions(DEFAULT_EVENT_TEXT_OPTIONS)
      }
    } : {}),
    getCalendarStore: async () => snapshot(),
    getDataRoot: async () => 'fixture',
    patchStoreSettings: async ({ viewOptions: options, ...patch }) => {
      fixture.settingsPatches.push(options ? { ...patch, viewOptions: options } : patch)
      store.settings = { ...store.settings, ...patch }
      if (options) fixture.setViewOptions(options, surface)
      return snapshot()
    },
    ...(surface === 'native' ? {
      hideToTray: async () => { fixture.trayHides = (fixture.trayHides ?? 0) + 1 }
    } : {}),
    logout: () => {
      fixture.logoutCalls += 1
      return new Promise((resolve) => { fixture.finishLogout = resolve })
    },
    listCalendarEvents: async () => store.events,
    onStoreChanged: (callback) => {
      storeListeners.add(callback)
      return () => storeListeners.delete(callback)
    },
    setClickForwardHitZones: (zones) => { fixture.toolbarZones = zones },
    setDayDblClickExcludeZones: noop,
    setDesktopQuickEditContext: noop,
    setIgnoreMouse: noop,
    setDayCellHitZones: (zones, revision) => Object.assign(fixture, { zones, revision }),
    onCheckEmbeddedDayQuickEdit: (callback) => {
      fixture.check = callback
      return noop
    },
    onToolbarClick: (callback) => {
      fixture.clickToolbar = (action) => callback({ action })
      return noop
    },
    onQuickEditDeferred: (callback) => {
      fixture.deferDay = (dateKey) => callback({ kind: 'detail', dateKey })
      return noop
    },
    confirmEmbeddedDayQuickEdit: (id) => fixture.approved.push(id),
    openPanelWindow: async (request) => {
      fixture.opened.push(request.dateKey)
      return true
    },
    focusForTextInput: noop
  }
  const node = document.createElement('div')
  document.getElementById('root').hidden = true
  document.documentElement.classList.remove('neo-panel-window')
  node.style.cssText = 'position:fixed;inset:0;z-index:1'
  document.body.prepend(node)
  const root = createRoot(node)
  fixture.resizeCalendar = (width) => {
    node.style.width = width ? `${width}px` : ''
    window.dispatchEvent(new Event('resize'))
  }
  fixture.render = (mode, embedded, signedIn = true) => root.render(
    React.createElement(AppDialogProvider, null, React.createElement(AttachmentViewerProvider, null,
      React.createElement(CalendarGrid, {
        mode, embedded,
        user: signedIn
          ? { loginId: 'fixture', displayName: 'Fixture', role: surface === 'native' ? 'super_admin' : 'member' }
          : null,
        settings: null, onUserChange: noop, onModeChange: noop, onSettingsSaved: noop
      })
    ))
  )
  fixture.renderPreview = (surface = 'floating') => {
    const data = createEmptySnapshot()
    data.calendars = [{ id: 'fixture', visible: true, name: 'Fixture', color: '#039be5' }]
    data.events = [{
      id: 'fixture', calendarId: 'fixture', title: 'Preview fixture',
      allDay: true, startDate: '2026-09-15', endDate: '2026-09-15',
      description: 'First line.\nSearchDetailNeedle',
      attachments: [{ id: 'file', name: 'notes.txt', storedName: 'file.txt', mime: 'text/plain' }],
      links: [{ id: 'link', url: 'https://example.com', title: 'Preview link' }]
    }, {
      id: 'completed-fixture', calendarId: 'fixture', title: 'Completed preview fixture',
      completed: true, allDay: true, startDate: '2026-09-16', endDate: '2026-09-16',
      description: '~~Manual strike~~'
    }, ...['2026-09-12', '2026-09-13'].map((day) => ({
      id: day, calendarId: 'fixture', title: 'Weekend fixture',
      allDay: true, startDate: day, endDate: day
    }))]
    fixture.previewMonthLoaded = false
    window.neoCalendar.listCalendarEvents = async () => {
      fixture.previewMonthLoaded = true
      return data.events
    }
    document.documentElement.classList.toggle('neo-panel-window', surface === 'floating')
    node.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:560px;z-index:1'
    root.render(React.createElement(AppDialogProvider, null, React.createElement(
      AttachmentViewerProvider, null, React.createElement(DayListPreviewPanel, {
        open: true, surface, store: data, year: 2026, month: 8,
        onOpenDay: (dayKey) => { fixture.addedDayKey = dayKey },
        onOpenEvent: (id) => { fixture.editedEventId = id }, onClose: noop
      })
    )))
  }
  fixture.renderQuickEdit = (surface) => {
    document.documentElement.classList.remove('neo-panel-window')
    document.documentElement.classList.toggle('neo-quick-edit-window', surface === 'floating')
    node.style.cssText = 'position:fixed;inset:0;z-index:1'
    root.render(React.createElement(AppDialogProvider, null, React.createElement(
      AttachmentViewerProvider, null, React.createElement(DayQuickEditPopover, {
        key: surface, surface, dateKey: '2026-09-15', date: new Date(2026, 8, 15),
        anchorRect: null, events: [], tags: [], calendars: store.calendars,
        onCreate: noop, onToggleCompleted: noop,
        onDayColorChange: (color) => fixture.datePaletteChanges.push(['stripe', color]),
        onDayHighlightChange: (color) => fixture.datePaletteChanges.push(['highlight', color]),
        onClose: () => { fixture.closedQuickEdit = true }
      })
    )))
  }
  fixture.renderCompletedEditor = () => {
    document.documentElement.classList.remove('neo-panel-window', 'neo-quick-edit-window')
    node.style.cssText = 'position:fixed;inset:0;z-index:1'
    root.render(React.createElement(AppDialogProvider, null, React.createElement(
      AttachmentViewerProvider, null, React.createElement(EventEditor, {
        open: true, calendars: [],
        event: {
          id: 'completed-fixture', calendarId: 'fixture', title: 'Completed editor fixture',
          completed: true, allDay: true, startDate: '2026-09-15', endDate: '2026-09-15'
        },
        onClose: noop, onSave: noop
      })
    )))
  }
  fixture.render('window', false)
  const paint = () => new Promise((resolve) => setTimeout(resolve, 25))
  for (let i = 0; i < 10; i += 1) await paint()
}

async function exerciseFixture() {
  const f = window.boundaryFixture
  const grid = document.querySelector('.month-body')
  const clip = f.hit.getDayGridViewport(grid, grid.closest('.neo-cal-shell'))
  const cell = (date) => grid.querySelector(`.day-cell[data-date-key="${date}"]`)
  const allowed = ['2026-08-30', '2026-08-31', '2026-10-01', '2026-10-02', '2026-10-03']
  const hidden = ['2026-08-29', '2026-10-04']
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const pointFor = (date) => {
    const r = f.hit.getVisibleDayCellRect(cell(date), clip)
    assert(r, `${date} should be visible`)
    return { x: Math.floor(r.x + r.width / 2), y: Math.floor(r.y + r.height / 2) }
  }
  const emit = (date, name, detail) => {
    const point = pointFor(date)
    const target = document.elementFromPoint(point.x, point.y)
    assert(f.hit.visibleDayCellAtPoint(point.x, point.y)?.dataset.dateKey === date,
      `${date} at ${point.x},${point.y} instead hits ${target?.className}`)
    target.dispatchEvent(new MouseEvent(name, {
      bubbles: true, button: 0, detail, clientX: point.x, clientY: point.y
    }))
  }
  const paint = () => new Promise((resolve) => setTimeout(resolve, 25))
  for (const date of hidden) {
    assert(!f.hit.getVisibleDayCellRect(cell(date), clip), `${date} should be clipped`)
  }
  for (const date of allowed) {
    emit(date, 'mousedown', 1)
    emit(date, 'mousedown', 2)
    emit(date, 'dblclick', 2)
    await paint()
  }
  assert(f.opened.join() === allowed.join(), `window mode opened: ${f.opened.join()}`)
  emit(allowed[0], 'mousedown', 1)
  emit(allowed[1], 'mousedown', 2)
  emit(allowed[1], 'dblclick', 2)
  assert(f.opened.length === allowed.length, 'window mode accepted a cross-cell gesture')
  f.render('desktop', true)
  for (let i = 0; i < 10; i += 1) await paint()
  for (const date of hidden) {
    assert(!f.zones.some((zone) => zone.dateKey === date), `WorkerW published hidden date ${date}`)
  }
  const rev = f.revision
  assert(rev > 0, 'WorkerW did not publish hit zones')
  const embeddedPoint = (date) => {
    const z = f.zones.find((zone) => zone.dateKey === date)
    assert(z, `WorkerW did not publish visible date ${date}`)
    return { x: Math.floor(z.x + z.width / 2), y: Math.floor(z.y + z.height / 2) }
  }
  for (const [id, dateKey] of allowed.entries()) {
    const point = embeddedPoint(dateKey)
    f.check({ id, revision: rev, dateKey, first: point, second: point })
  }
  const first = embeddedPoint(allowed[0]), second = embeddedPoint(allowed[1])
  f.check({ id: 20, revision: rev, dateKey: allowed[0], first, second })
  f.check({ id: 21, revision: rev - 1, dateKey: allowed[0], first, second: first })
  assert(f.approved.join() === '0,1,2,3,4', `WorkerW-approved checks: ${f.approved.join()}`)
  return 'Verified five adjacent dates, clipped weeks, cross-cell presses, and stale WorkerW checks.'
}

async function exerciseCollapsedHeader() {
  const f = window.boundaryFixture
  const settle = () => new Promise((resolve) => setTimeout(resolve, 120))
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const header = document.querySelector('[data-shell-chrome="header"]')
  const brand = header.querySelector('.app-chrome-brand')
  const brandLabel = brand.querySelector('.app-chrome-brand-label')
  const action = (name) => header.querySelector(`[data-toolbar-action="${name}"]`)
  const rect = (element) => element.getBoundingClientRect()
  const centerY = (element) => rect(element).top + rect(element).height / 2
  const appRegion = (element) => {
    const style = getComputedStyle(element)
    return style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region')
  }
  const assertBrand = (embedded) => {
    assert(!brand.querySelector('a, button, [data-toolbar-action], [tabindex]') && !action('reload'),
      'the app name and version should be plain text, not a reload control')
    if (embedded) {
      assert(appRegion(brand) !== 'drag' && !f.toolbarZones.some((zone) => zone.action === 'reload'),
        'the embedded app name should not have a drag region or a WorkerW reload zone')
    } else {
      assert(appRegion(brand) === 'drag' && appRegion(brandLabel) !== 'no-drag',
        'the app name and version should participate in native window dragging')
      assert(appRegion(action('search')) === 'no-drag', 'window drag region should not swallow toolbar clicks')
    }
  }
  const waitForEventText = async ([density, spacing, width], message) => {
    const matches = () => {
      const style = getComputedStyle(document.querySelector('.month-view'))
      return style.getPropertyValue('--event-density') === density &&
        style.getPropertyValue('--event-letter-spacing') === spacing &&
        style.getPropertyValue('--event-letter-width') === width
    }
    for (let i = 0; i < 15 && !matches(); i += 1) await settle()
    assert(matches(), message)
  }
  const press = async (embedded) => {
    if (embedded) f.clickToolbar('toggle-header')
    else action('toggle-header').click()
    await settle()
  }
  const controls = ['prev-year', 'search', 'day-list-preview', 'reset-window-size', 'toggle-header', 'auth-toggle']
  f.resizeCalendar(1660)
  f.setViewOptions({ eventDensity: 0.9, eventLetterSpacing: -0.02, eventLetterWidth: 0.8 }, 'browser')
  const browserBefore = JSON.stringify(f.readViewOptions('browser'))
  for (const [mode, embedded] of [['window', false], ['desktop', true]]) {
    f.render(mode, embedded)
    f.setViewOptions({ eventDensity: 1.2, eventLetterSpacing: 0.04, eventLetterWidth: 1.08 })
    await waitForEventText(['1.2', '0.04em', '1.08'], `${mode} did not render the custom event text`)
    const nativeBefore = f.readViewOptions('native')
    const expandedTitle = header.querySelector('.app-chrome-header-title')
    const expandedHeight = rect(header).height
    const row = header.querySelector('.header-period-row')
    const buttons = controls.map(action)
    assertBrand(embedded)
    assert(expandedTitle && rect(expandedTitle).bottom <= rect(action('auth-toggle')).top + 1,
      'expanded personal title should sit in its own row above the one-line header set')
    assert(Math.abs(centerY(action('search')) - centerY(action('auth-toggle'))) <= 1,
      'expanded toolbar and auth buttons should share one line')
    assert(action('enter-window').nextElementSibling === action('reset-window-size'),
      'size reset is not next to the window mode controls')
    const resets = f.sizeResets ?? 0
    if (embedded) {
      assert(f.toolbarZones.some((zone) => zone.action === 'reset-window-size'),
        'WorkerW did not publish the size reset button')
      f.clickToolbar('reset-window-size')
    } else {
      action('reset-window-size').click()
    }
    await waitForEventText(['1', '-0.06em', '0.88'], `${mode} reset did not refresh the event text`)
    assert(f.sizeResets === resets + 1, `${mode} size reset did not call the native API`)
    assert(JSON.stringify(f.readViewOptions('native')) === JSON.stringify({
      ...nativeBefore, eventDensity: 1, eventLetterSpacing: -0.06, eventLetterWidth: 0.88
    }), `${mode} reset did not preserve unrelated native preferences`)
    assert(JSON.stringify(f.readViewOptions('browser')) === browserBefore,
      `${mode} reset changed browser preferences`)
    await press(embedded)
    assert(!header.querySelector('.app-chrome-header-title') && rect(header).height < expandedHeight,
      'fold should remove the personal title and shorten the header')
    assert(document.querySelector('[data-shell-chrome="footer"]'), 'fold unexpectedly hid the footer')
    assert(buttons.every((button, i) => button === action(controls[i])),
      'fold removed or replaced a persistent header button')
    assertBrand(embedded)
    const centers = [brand, ...buttons].map(centerY)
    assert(Math.max(...centers) - Math.min(...centers) <= 1, 'folded controls are not vertically aligned')
    assert(rect(brand).right <= rect(row).left &&
      rect(row).right <= rect(action('auth-toggle')).left, 'folded toolbar overlaps brand or auth')
    if (embedded) {
      for (const name of controls) {
        const zones = f.toolbarZones.filter((zone) => zone.action === name)
        const bounds = rect(action(name))
        assert(zones.length === 1 && zones[0].y === Math.round(bounds.top),
          `WorkerW did not publish the updated folded position for ${name}`)
      }
      assert(!f.toolbarZones.some((zone) => zone.action === 'edit-header-title'),
        'WorkerW kept a hit zone for the hidden title')
      for (const width of [1660, 560, 320]) {
        f.resizeCalendar(width)
        await settle()
        const [name, version] = brandLabel.children
        assert(name.textContent === 'Neo Desktop Calendar' && /^v\d+\.\d+\.\d+\.\d+$/.test(version.textContent),
          'folded header is missing the full app name or version')
        assert(name.scrollWidth <= name.clientWidth + 1 &&
          rect(name).left >= rect(header).left && rect(version).right <= rect(action('auth-toggle')).left,
        `folded app name or version clipped at ${width}px`)
      }
    }
    f.resizeCalendar(560)
    await settle()
    const scroller = row.querySelector('.header-period-scroll')
    const pressArrow = async (direction) => {
      const arrow = action(`period-scroll-${direction}`)
      assert(arrow, `missing ${direction} arrow in ${mode}`)
      const bounds = rect(arrow)
      const x = bounds.left + bounds.width / 2
      const y = bounds.top + bounds.height / 2
      const clip = rect(scroller)
      assert(direction === 'next' ? bounds.left >= clip.right : bounds.right <= clip.left,
        `${direction} arrow covers the scrollable menu`)
      assert(document.elementFromPoint(x, y)?.closest('button') === arrow, `can't hit ${direction} arrow`)
      if (embedded) {
        assert(f.toolbarZones.some((zone) => zone.action === `period-scroll-${direction}` &&
          zone.x <= x && x < zone.x + zone.width && zone.y <= y && y < zone.y + zone.height),
        `WorkerW did not publish the ${direction} arrow`)
        f.clickToolbar(`period-scroll-${direction}`)
      } else {
        arrow.click()
      }
      await settle()
    }
    assert(scroller.scrollWidth > scroller.clientWidth, 'narrow folded header should offer horizontal scrolling')
    assert(rect(row).right <= rect(action('auth-toggle')).left, 'narrow toolbar overlays auth')
    const start = scroller.scrollLeft
    await pressArrow('next')
    assert(scroller.scrollLeft > start, `${mode} right arrow did not scroll the toolbar`)
    const afterNext = scroller.scrollLeft
    await pressArrow('prev')
    assert(scroller.scrollLeft < afterNext, `${mode} left arrow did not scroll the toolbar`)
    if (embedded) {
      assert(!f.toolbarZones.some((zone) => zone.action === 'toggle-header'),
        'WorkerW exposed the clipped unfold button')
      scroller.scrollLeft = scroller.scrollWidth
      scroller.dispatchEvent(new Event('scroll'))
      await settle()
      assert(f.toolbarZones.some((zone) => zone.action === 'toggle-header'),
        'unfold button cannot be reached after scrolling')
    }
    f.resizeCalendar(1660)
    await settle()
    assert(!action('period-scroll-prev') && !action('period-scroll-next'),
      'scroll arrows should disappear when all controls fit')
    await press(embedded)
    assert(header.querySelector('.app-chrome-header-title')?.textContent === expandedTitle.textContent
      && rect(header).height === expandedHeight, 'unfold did not restore the title row above the one-line header')
  }
  f.resizeCalendar()
  await settle()
  return 'Verified plain draggable branding, size and text reset, compact header alignment, and WorkerW hit zones.'
}

async function exerciseHeaderSettings() {
  const f = window.boundaryFixture
  const settle = () => new Promise((resolve) => setTimeout(resolve, 120))
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const { projectViewOptionsForClient, applyViewOptionsPatch } = f.viewOptions
  const settings = f.createEmptySnapshot().settings
  const title = { ...settings.viewOptions.headerTitle, enabled: true, text: '나의 일정 📅', color: '#563a9e', fontSizePx: 23 }
  settings.viewOptionsBySurface = {
    native: { headerTitle: title, headerCollapsed: true },
    browser: { headerTitle: title, headerCollapsed: false }
  }
  const projected = (store, surface) => projectViewOptionsForClient(store, surface).viewOptions
  const native = projected(settings, 'native')
  assert(!native.headerTitle.enabled && native.headerTitle.text === title.text &&
    native.headerTitle.color === title.color && native.headerTitle.fontSizePx === title.fontSizePx &&
    !('headerCollapsed' in native), 'legacy fold did not preserve the hidden custom title')
  assert(projected(settings, 'browser').headerTitle.enabled, 'migration changed the other surface')
  const unfolded = applyViewOptionsPatch(settings, { headerTitle: title }, 'native')
  assert(projected(unfolded, 'native').headerTitle.enabled, 'legacy fold overrode the new shared preference')
  const flat = f.createEmptySnapshot().settings
  flat.viewOptions = { ...flat.viewOptions, headerCollapsed: true }
  delete flat.viewOptionsBySurface
  assert(['native', 'browser'].every((surface) => !projected(flat, surface).headerTitle.enabled),
    'legacy flat fold was not migrated')

  f.render('desktop', false)
  f.resizeCalendar(1660)
  await settle()
  const action = (name) => document.querySelector(`[data-toolbar-action="${name}"]`)
  action('settings').click()
  await settle()
  const checkbox = [...document.querySelectorAll('.settings-panel-shell label')]
    .find((label) => label.textContent.includes('캘린더 제목 표시'))?.querySelector('input')
  const shown = () => Boolean(document.querySelector('.app-chrome-header-title'))
  const fold = () => document.querySelector('.neo-cal-shell').classList.contains('is-header-collapsed')
  assert(checkbox?.checked && shown() && !fold(), 'settings checkbox should match the expanded header')
  const original = (await window.neoCalendar.getCalendarStore()).settings.viewOptions.headerTitle
  checkbox.click()
  await settle()
  assert(!checkbox.checked && !shown() && fold(), 'settings checkbox did not collapse the header')
  action('toggle-header').click()
  await settle()
  assert(checkbox.checked && shown() && !fold(), 'unfold did not check the settings option')
  action('toggle-header').click()
  await settle()
  assert(!checkbox.checked && !shown() && fold(), 'fold did not uncheck the settings option')
  const saved = (await window.neoCalendar.getCalendarStore()).settings.viewOptions.headerTitle
  assert(JSON.stringify(saved) === JSON.stringify({ ...original, enabled: false }),
    'fold should persist visibility without changing the configured title')
  checkbox.click()
  await settle()
  assert(checkbox.checked && shown() && !fold(), 'settings checkbox did not restore the title')
  document.querySelector('.settings-panel-shell [aria-label="설정 닫기"]').click()
  f.resizeCalendar()
  f.render('desktop', true)
  await settle()
  return 'Verified legacy title migration and two-way synchronization between settings and the header.'
}

async function exerciseResponsiveHeaderTitle(surface) {
  const f = window.boundaryFixture
  const settle = () => new Promise((resolve) => setTimeout(resolve, 120))
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const action = (name) => document.querySelector(`[data-toolbar-action="${name}"]`)
  const title = () => action('edit-header-title')
  const showTitle = () => title()?.getBoundingClientRect().width > 0
  const hasTitleZone = () => f.toolbarZones?.some((zone) => zone.action === 'edit-header-title')
  const previous = f.readViewOptions(surface).headerTitle
  const expected = { ...previous, enabled: true, text: '박순표의 캘린더' }
  f.setViewOptions({ headerTitle: expected }, surface)
  const saved = JSON.stringify(f.readViewOptions(surface).headerTitle)
  const patchCount = f.settingsPatches.length
  const modes = surface === 'native' ? [['window', false], ['desktop', true]] : [['window', false]]

  for (const [mode, embedded] of modes) {
    f.render(mode, embedded)
    f.resizeCalendar(1200)
    const wideTitleReady = () => showTitle() && title().textContent === expected.text && (!embedded || hasTitleZone())
    for (let i = 0; i < 15 && !wideTitleReady(); i += 1) await settle()
    assert(wideTitleReady(), `${surface}/${mode} wide header did not show the personal title or its hit zone`)
    const [brandName, version] = document.querySelector('.app-chrome-brand-label').children
    const brandStyle = getComputedStyle(brandName)
    const versionStyle = getComputedStyle(version)
    const initials = [...brandName.children]
    assert(brandName.textContent === 'Neo Desktop Calendar' && brandStyle.color === versionStyle.color &&
      initials.map((el) => el.textContent).join('') === 'NDC' &&
      initials.every((el) => {
        const style = getComputedStyle(el)
        return style.color !== brandStyle.color && style.fontWeight === brandStyle.fontWeight
      }), 'only N, D and C should use the higher-contrast color, without changing weight')
    assert(parseFloat(brandStyle.letterSpacing) / parseFloat(brandStyle.fontSize) <
      parseFloat(versionStyle.letterSpacing) / parseFloat(versionStyle.fontSize),
    'brand name did not receive tighter tracking than the version')

    const root = document.documentElement
    const wasDark = root.classList.contains('dark')
    try {
      for (const [dark, red] of [[false, 'rgb(165, 14, 14)'], [true, 'rgb(246, 174, 169)']]) {
        root.classList.toggle('dark', dark)
        const filledIconsAreRed = ['search', 'export', 'settings']
          .every((name) => getComputedStyle(action(name).querySelector('path')).fill === red)
        const portraitStroke = getComputedStyle(action('day-list-preview').querySelector('rect')).stroke
        assert(filledIconsAreRed && portraitStroke === red &&
          getComputedStyle(action('toggle-header').querySelector('svg')).color !== red,
        'search, portrait, download, and settings glyphs should be red without recoloring the header toggle')
      }
    } finally {
      root.classList.toggle('dark', wasDark)
    }

    for (const width of [1024, 768]) {
      f.resizeCalendar(width)
      await settle()
      assert(!showTitle() && getComputedStyle(title().parentElement).display === 'none',
        `personal title is visible at ${width}px`)
      assert([brandName, version, action('prev-year'), action('auth-toggle')]
        .every((el) => el.getBoundingClientRect().width > 0), `header controls or branding were hidden at ${width}px`)
      if (embedded) assert(!hasTitleZone(), `WorkerW kept the hidden title hit zone at ${width}px`)
    }

    f.resizeCalendar(1200)
    await settle()
    assert(wideTitleReady(), 'widening the calendar did not restore the title and its hit zone')
  }
  assert(JSON.stringify(f.readViewOptions(surface).headerTitle) === saved && f.settingsPatches.length === patchCount,
    'resizing changed the saved title preference')
  f.setViewOptions({ headerTitle: previous }, surface)
  f.resizeCalendar()
  await settle()
  return `Verified ${surface} header title visibility and light/dark toolbar icon colors.`
}

async function exerciseFourWeekMonth(surface) {
  const f = window.boundaryFixture
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const waitFor = async (condition, message) => {
    for (let i = 0; i < 50 && !condition(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    assert(condition(), message)
  }
  const action = (name) => document.querySelector(`[data-toolbar-action="${name}"]`)
  const checkbox = () => document.querySelector('.settings-panel-shell input[type="checkbox"][name="monthDisplayRange"]')
  const body = () => document.querySelector('.month-view:not(.week-view) .month-body')
  const rowStarts = () => {
    const grid = body()
    if (!grid) return []
    const bounds = grid.getBoundingClientRect()
    return [...grid.querySelectorAll('.month-week')].filter((row) => {
      const rect = row.getBoundingClientRect()
      return rect.top >= bounds.top - 2 && rect.bottom <= bounds.bottom + 2
    }).map((row) => row.dataset.weekStart)
  }
  const firstRowHeight = () =>
    body().querySelector(`[data-week-start="${rowStarts()[0]}"]`).getBoundingClientRect().height
  const visibleDay = (key) => body()?.querySelector(`[data-date-key="${key}"]`)
  const heading = () => document.querySelector('.header-period-row h1')
  const periodTitle = () => heading()?.textContent
  const hasZone = (key) => f.zones.some((zone) => zone.dateKey === key)
  const hasActionZone = (id) => f.toolbarZones?.some((zone) => zone.action === id)
  const prev = 'prev'
  const next = 'next'
  const ready = (start, count) => rowStarts().length === count && rowStarts()[0] === start
  const otherSurface = surface === 'native' ? 'browser' : 'native'
  const { projectViewOptionsForClient, applyViewOptionsPatch } = f.viewOptions
  const legacy = f.createEmptySnapshot().settings
  delete legacy.viewOptions.monthDisplayRange
  const range = (store, client) => projectViewOptionsForClient(store, client).viewOptions.monthDisplayRange
  assert(range(legacy, surface) === 'full-month', 'legacy settings must retain whole-month view')
  const persisted = JSON.parse(JSON.stringify(applyViewOptionsPatch(legacy, { monthDisplayRange: 'four-weeks' }, surface)))
  assert(range(persisted, surface) === 'four-weeks' && range(persisted, otherSurface) === 'full-month',
    '4-week preference must round-trip on the selected surface only')
  const decemberWindow = (first) => Array.from({ length: 28 }, (_, i) => ({ date: new Date(2026, 11, first + i) }))
  const januaryWins = f.getMonthWithMostVisibleDays(decemberWindow(27), new Date(2026, 11, 1))
  const decemberTie = f.getMonthWithMostVisibleDays(decemberWindow(18), new Date(2026, 11, 1))
  assert(januaryWins.year === 2027 && januaryWins.month === 0 && decemberTie.year === 2026 && decemberTie.month === 11,
    'visible-day counts must handle crossing the year and keep the anchor month in a tie')

  f.render(surface === 'native' ? 'desktop' : 'window', false)
  f.resizeCalendar(1660)
  await waitFor(() => ready('2026-08-30', 5), 'default September should show the entire five-row month')
  f.setEvents([{
    id: 'outside-month', calendarId: 'fixture', title: 'Adjacent-month event',
    allDay: true, startDate: '2026-08-30', endDate: '2026-08-30'
  }])
  const adjacentEvent = () => visibleDay('2026-08-30')?.querySelector('[data-event-id="outside-month"]')
  await waitFor(() => adjacentEvent() && getComputedStyle(adjacentEvent()).opacity === '0.52' &&
    periodTitle() === '2026년 9월' && action(prev).getAttribute('aria-label') === '이전 월',
    'whole month should still mute adjacent-month dates and events')
  const fullRowHeight = firstRowHeight()
  action('settings').click()
  await waitFor(() => checkbox()?.checked, 'whole month should be checked by default in settings')
  const patchCount = f.settingsPatches.length
  checkbox().click()
  await waitFor(() => checkbox()?.checked === false && ready('2026-08-30', 4), 'unchecking did not enable four rows')
  assert(f.settingsPatches.slice(patchCount).some((patch) =>
    JSON.stringify(patch) === JSON.stringify({ viewOptions: { monthDisplayRange: 'four-weeks' } })),
  'changing the range should patch only its own preference')
  assert(f.readViewOptions(otherSurface).monthDisplayRange === 'full-month' &&
    firstRowHeight() > fullRowHeight * 1.24, 'four rows should be taller and preserve the other surface')
  assert(periodTitle() === '2026.8.30.~9.26.' && heading().getAttribute('aria-live') === 'polite' &&
    !document.querySelector('.period-toolbar-lunar, [aria-label="월간 4주 탐색"]'),
  'the date range should replace the month title, lunar caption, and separate week controls')
  await waitFor(() => adjacentEvent() && getComputedStyle(adjacentEvent()).opacity === '1',
    'four-week view should not fade adjacent-month events')
  assert(!visibleDay('2026-08-30').classList.contains('other-month') &&
    getComputedStyle(visibleDay('2026-08-30').querySelector('.solar')).color ===
    getComputedStyle(visibleDay('2026-09-06').querySelector('.solar')).color,
  'an adjacent Sunday should use the same date color as an in-month Sunday in four-week view')
  document.querySelector('.settings-panel-shell [aria-label="설정 닫기"]').click()

  const embedded = surface === 'native'
  if (embedded) {
    f.render('desktop', true)
    await waitFor(() => hasActionZone(next) && hasActionZone(prev) && hasZone('2026-08-30') && hasZone('2026-09-01'),
      'WorkerW missed initial four-week hit zones, including the previous month')
    assert(!hasZone('2026-09-30'), 'WorkerW exposed a hidden date')
  }
  const press = (id) => embedded ? f.clickToolbar(id) : action(id).click()
  for (const [id, label] of [[prev, '이전 주'], [next, '다음 주']]) {
    const button = action(id)
    assert(!button.disabled && button.querySelector('svg') && !button.textContent.trim() &&
      button.getAttribute('aria-label') === label,
      'week navigation should use accessible arrow-only buttons')
  }
  assert(!visibleDay('2026-09-30'), 'the initial viewport must not contain the last week')
  press(next)
  await waitFor(() => ready('2026-09-06', 4) && visibleDay('2026-09-30'), 'next must reveal the last week')
  assert(!visibleDay('2026-09-01'), 'next retained a hidden date')
  assert(periodTitle() === '2026.9.6.~10.3.' && !visibleDay('2026-10-01').classList.contains('other-month'),
    'paging should update the displayed date range and keep next-month days at full contrast')
  if (embedded) {
    assert(hasActionZone(prev) && hasActionZone(next) && hasZone('2026-09-30') && !hasZone('2026-09-01'),
      'WorkerW zones were not updated after paging')
  }
  f.resizeCalendar(840)
  await waitFor(() => ready('2026-09-06', 4), 'resizing reset the four-week range')
  f.resizeCalendar(1660)
  press(next)
  await waitFor(() => ready('2026-09-13', 4) && periodTitle() === '2026.9.13.~10.10.',
    'next should continue past the old end-of-month bound')
  press(prev)
  await waitFor(() => ready('2026-09-06', 4), 'previous did not move back one week')
  press(prev)
  await waitFor(() => ready('2026-08-30', 4), 'previous did not return to the first four weeks')

  press('prev')
  await waitFor(() => ready('2026-08-23', 4) && visibleDay('2026-08-23'),
    'the previous arrow should step one week and reveal the August dates a month jump could skip')
  press(prev)
  await waitFor(() => ready('2026-08-16', 4), 'previous should continue across the month boundary')
  f.deferDay('2026-08-01')
  await waitFor(() => ready('2026-07-26', 4), 'a direct date should reset the compact window')
  press(next)
  await waitFor(() => ready('2026-08-02', 4), 'six-row month should have a second shift')
  press(next)
  await waitFor(() => ready('2026-08-09', 4), 'six-row month should reach the final row')
  assert(visibleDay('2026-08-31'), 'last date of a six-row month was never shown')

  f.setToday(2026, 8, 31)
  press(prev)
  await waitFor(() => ready('2026-08-02', 4), 'previous week did not hide the last row')
  press('today')
  await waitFor(() => ready('2026-08-09', 4) && visibleDay('2026-08-31')?.classList.contains('today'),
    'today should reveal the last week of the current month')
  f.deferDay('2026-08-01')
  await waitFor(() => ready('2026-07-26', 4) && visibleDay('2026-08-01'),
    'direct date navigation should reveal the requested day even when today is in a later row')

  f.setToday(2027, 1, 15)
  press('today')
  await waitFor(() => ready('2026-12-27', 4) && periodTitle() === '2026.12.27.~2027.1.23.',
    'four-week header did not handle December–January')
  press(next)
  await waitFor(() => ready('2027-01-03', 4) && periodTitle() === '2027.1.3.~1.30.',
    'paging into the new year should show the year once when both dates share it')

  f.setToday(2026, 2, 15)
  press('today')
  await waitFor(() => ready('2026-02-01', 4) && periodTitle() === '2026.2.1.~2.28.',
    'February should show its full range')
  press(next)
  await waitFor(() => ready('2026-02-08', 4) && periodTitle() === '2026.2.8.~3.7.',
    'a month with exactly four rows must still allow continuous navigation')
  press('view-week')
  await waitFor(() => document.querySelector('.week-view .month-body')?.children.length === 1,
    'four-week preference affected weekly view')
  press('view-year')
  await waitFor(() => document.querySelector('.year-view') && action(next).getAttribute('aria-label') === '다음 연도',
    'four-week preference affected yearly view')
  press('view-month')
  f.setToday(2026, 9, 15)
  press('today')
  await waitFor(() => ready('2026-08-30', 4), 'returning to month view lost the four-week preference')
  f.setViewOptions({ weekStartsOnSunday: false }, surface)
  await waitFor(() => ready('2026-08-31', 4), 'four-week range ignored a Monday week start')
  press(prev)
  await waitFor(() => ready('2026-08-24', 4), 'previous did not move to the earlier Monday')
  press(prev)
  await waitFor(() => ready('2026-08-17', 4), 'previous did not reach a window dominated by August')

  f.render(surface === 'native' ? 'desktop' : 'window', false)
  f.setViewOptions({ weekStartsOnSunday: true }, surface)
  action('settings').click()
  await waitFor(() => checkbox()?.checked === false, 'settings lost the four-week selection')
  checkbox().click()
  await waitFor(() => ready('2026-07-26', 6) && periodTitle() === '2026년 8월' &&
    action(next).getAttribute('aria-label') === '다음 월' && visibleDay('2026-07-26').classList.contains('other-month'),
    'returning to whole month should show the month with the most previously visible days')
  document.querySelector('.settings-panel-shell [aria-label="설정 닫기"]').click()
  action('today').click()
  f.setEvents([])
  if (embedded) f.render('desktop', true)
  f.resizeCalendar()
  await waitFor(() => ready('2026-08-30', 5) && (!embedded || hasZone('2026-09-01')), 'fixture was not restored')
  return `Verified ${surface} four-week date heading, continuous navigation, adjacent dates, and hit zones.`
}

async function exerciseSkinPresets() {
  const f = window.boundaryFixture
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const waitFor = async (condition, message) => {
    for (let i = 0; i < 40 && !condition(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    assert(condition(), message)
  }
  const previous = f.readViewOptions('native')
  const browserSkin = JSON.stringify(f.readViewOptions('browser').skin)
  const grid = () => document.querySelector('.settings-panel-shell .skin-preset-grid')
  const option = (label) => [...grid().children].find((item) => item.textContent === label)
  const isSelected = (label) => option(label)?.getAttribute('aria-selected') === 'true'
  const rgb = (hex) => `rgb(${[1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)).join(', ')})`
  const selectScheme = async (scheme) => {
    const label = scheme === 'dark' ? '다크' : '라이트'
    const radio = [...document.querySelectorAll('.settings-panel-shell input[name="colorScheme"]')]
      .find((input) => input.closest('label').textContent.trim() === `${label} 모드`)
    radio.click()
    await waitFor(() => grid()?.getAttribute('aria-label') === `${label} 스킨 프리셋`,
      `${scheme} presets did not load`)
  }
  const verifyGrid = (scheme) => {
    const presets = f.skinPresetsFor(scheme)
    assert(presets.length === 21 && new Set(presets.map(({ id }) => id)).size === 21 &&
      grid().children.length === 21, `${scheme} settings did not show 21 unique presets`)
    const rowSizes = () => {
      const rows = new Map()
      for (const card of grid().children) rows.set(card.offsetTop, (rows.get(card.offsetTop) ?? 0) + 1)
      return [...rows.values()]
    }
    assert(rowSizes().join() === '7,7,7', `${scheme} presets did not form a 3×7 grid`)
    for (const { label, tokens } of presets) {
      const card = option(label)
      const color = (selector) => getComputedStyle(card.querySelector(selector)).backgroundColor
      assert(color('.skin-preset-preview-header') === rgb(tokens.headerFill) &&
        color('.skin-preset-preview-footer') === rgb(tokens.footerFill) &&
        color('.skin-preset-preview-days') === rgb(tokens.gridLine),
      `${scheme} ${label} preview missing header, footer, or grid color`)
    }
    grid().style.maxWidth = '220px'
    const narrow = rowSizes()
    assert(narrow.length > 3 && narrow[0] > 1 && narrow[0] < 7 &&
      grid().scrollWidth <= grid().clientWidth + 1, `${scheme} presets did not reflow at narrow widths`)
    grid().style.removeProperty('max-width')
  }
  f.render('desktop', false)
  const settings = () => document.querySelector('[data-toolbar-action="settings"]')
  await waitFor(() => settings()?.closest('[data-shell-chrome="header"].interaction-ui'),
    'inline settings toolbar did not mount')
  settings().click()
  await waitFor(grid, 'skin settings did not open')
  const legends = [...document.querySelectorAll('.settings-panel-shell fieldset > legend')]
    .map((legend) => legend.textContent.trim())
  const themeIndex = legends.indexOf('테마')
  assert(themeIndex !== -1 && legends.slice(themeIndex, themeIndex + 3).join() === '테마,사용자 스킨,테마 색상',
    'skin settings should appear between theme mode and accent color')
  const selectPreset = async (scheme, id) => {
    const { label, tokens } = f.skinPresetsFor(scheme).find((preset) => preset.id === id)
    option(label).click()
    await waitFor(() => isSelected(label) &&
      getComputedStyle(document.documentElement).getPropertyValue('--neo-header-fill').trim() === tokens.headerFill,
    `${scheme} ${label} was not selected and applied immediately`)
    assert(JSON.stringify(f.readViewOptions('native').skin[scheme]) === JSON.stringify(tokens),
      `${scheme} ${label} was not persisted`)
    return tokens
  }
  await selectScheme('light')
  verifyGrid('light')
  const light = await selectPreset('light', 'aqua')
  await selectScheme('dark')
  verifyGrid('dark')
  const dark = await selectPreset('dark', 'amethyst')
  await selectScheme('light')
  assert(isSelected('아쿠아') &&
    JSON.stringify(f.readViewOptions('native').skin) === JSON.stringify({ light, dark }),
  'light and dark skin picks should be preserved independently')
  assert(JSON.stringify(f.readViewOptions('browser').skin) === browserSkin,
    'selecting native skins changed browser settings')
  document.querySelector('.settings-panel-shell [aria-label="설정 닫기"]').click()
  f.setViewOptions({ skin: previous.skin, colorScheme: previous.colorScheme })
  f.render('desktop', true)
  await waitFor(() => getComputedStyle(document.documentElement).getPropertyValue('--neo-header-fill').trim() !== light.headerFill,
    'fixture skin was not restored')
  return 'Verified theme section order, 21 presets per mode, a responsive 3×7 grid, and independent selection.'
}

async function exerciseLogoutConfirmation() {
  const f = window.boundaryFixture
  const settle = (ms = 70) => new Promise((resolve) => setTimeout(resolve, ms))
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const button = () => document.querySelector('[data-toolbar-action="auth-toggle"]')
  const waitForLabel = async (label) => {
    const deadline = Date.now() + 1600
    while (button().textContent !== label && Date.now() < deadline) await settle(30)
    assert(button().textContent === label, `logout countdown did not reach ${label}`)
  }
  for (const [mode, embedded] of [['window', false], ['desktop', true]]) {
    f.render(mode, embedded)
    const modeReady = () => document.querySelector('[data-shell-chrome="header"]')
      .classList.contains('is-window-mode') === (mode === 'window')
    for (let i = 0; i < 80 && !modeReady(); i += 1) await settle(25)
    assert(modeReady(), `toolbar did not switch to ${mode}`)
    await settle()
    const press = async () => {
      if (embedded) f.clickToolbar('auth-toggle')
      else button().click()
      await settle()
    }
    const calls = f.logoutCalls
    const initialWidth = button().getBoundingClientRect().width
    assert(initialWidth <= 40, `${mode} close button still takes up too much space`)
    assert(button().classList.contains('app-chrome-close') && button().textContent === '',
      `${mode} logout button should be an icon-only X`)
    // Minimize-to-tray sits left of mode/reset chrome and the X (window + desktop).
    const minimize = () => document.querySelector('[data-toolbar-action="minimize-to-tray"]')
    assert(minimize() && minimize().getBoundingClientRect().right <= button().getBoundingClientRect().left,
      `${mode} minimize button is not left of the close button`)
    const windowModeBtn = document.querySelector('[data-toolbar-action="enter-window"]')
    if (windowModeBtn) {
      assert(
        minimize().getBoundingClientRect().right <= windowModeBtn.getBoundingClientRect().left
          && windowModeBtn.getBoundingClientRect().right <= button().getBoundingClientRect().left,
        `${mode} window-mode button is not between minimize and close`
      )
    }
    const hides = f.trayHides ?? 0
    const pressMinimize = async () => {
      if (embedded) {
        assert(f.toolbarZones.some((zone) => zone.action === 'minimize-to-tray'),
          'minimize button has no WorkerW hit zone')
        f.clickToolbar('minimize-to-tray')
      } else {
        minimize().click()
      }
      await settle()
    }
    await pressMinimize()
    assert(minimize().textContent === '5' && (f.trayHides ?? 0) === hides,
      `${mode} first minimize press should only start the 5-second countdown (${minimize().textContent})`)
    await pressMinimize()
    assert((f.trayHides ?? 0) === hides + 1 && f.logoutCalls === calls && minimize().textContent === '',
      `${mode} second minimize press did not hide to tray`)
    const beforeFirstPress = Date.now()
    await press()
    assert(button().textContent === '5' && f.logoutCalls === calls,
      `${mode} first press: ${button().textContent}, calls=${f.logoutCalls - calls}, elapsed=${Date.now() - beforeFirstPress}ms`)
    assert(button().getBoundingClientRect().width === initialWidth, 'confirmation shifted the header layout')
    if (embedded) f.clickToolbar('today')
    else button().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    assert(button().textContent === '' && f.logoutCalls === calls,
      `${mode} confirmation did not cancel`)
    if (!embedded) {
      await press()
      await waitForLabel('4')
      await waitForLabel('3')
      await waitForLabel('2')
      await waitForLabel('1')
      await waitForLabel('')
      assert(button().textContent === '' && f.logoutCalls === calls, 'confirmation did not expire')
    }
    await press()
    await press()
    assert(f.logoutCalls === calls + 1 && button().disabled, `${mode} second press did not start logout`)
    assert(button().getBoundingClientRect().width === initialWidth, 'pending logout shifted the header layout')
    await press()
    assert(f.logoutCalls === calls + 1, 'repeated press sent another logout while the first was pending')
    f.finishLogout()
    await settle()
  }
  return 'Verified X logout button with 5→1 digit countdown, minimize-to-tray, cancellation, and pending-request protection in both modes.'
}

async function exercisePreview() {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40))
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const navLabels = ['이전 연도', '이전 월', '다음 월', '다음 연도', '오늘']
  const controls = (group) => navLabels.map((label) => group.querySelector(`[aria-label="${label}"]`))
  const styles = (elements, props) => elements.map((element) => {
    const computed = getComputedStyle(element)
    return props.map((prop) => computed[prop])
  })
  const buttonProps = ['backgroundColor', 'borderColor', 'borderRadius', 'height', 'width', 'fontSize']
  const titleProps = ['fontSize', 'fontWeight', 'lineHeight', 'color', 'letterSpacing']
  const mainNav = document.querySelector('[aria-label="날짜 탐색"]')
  const viewModes = document.querySelector('[aria-label="보기 모드"]')
  const prevYear = mainNav.querySelector('[data-toolbar-action="prev-year"]')
  const modes = Array.from(viewModes.querySelectorAll('button'), (button) => button.dataset.toolbarAction)
  assert(modes.join() === 'view-year,view-week,view-month' &&
    viewModes.getBoundingClientRect().right <= prevYear.getBoundingClientRect().left,
  'view modes are not directly to the left of the previous-year button')
  const viewZones = [...modes, 'prev-year'].map((action) =>
    window.boundaryFixture.toolbarZones.find((zone) => zone.action === action))
  assert(viewZones.every((zone, i) => zone && (!i || zone.x > viewZones[i - 1].x)),
    'WorkerW toolbar hit zones do not follow the relocated buttons')
  const search = document.querySelector('button[aria-label="검색"]')
  const portrait = document.querySelector('button[aria-label="세로보기"]')
  assert(search?.parentElement?.classList.contains('period-toolbar-group') &&
    search.nextElementSibling === portrait,
  'search and portrait buttons must be adjacent in the same toolbar group')
  const mainButtons = styles(controls(mainNav), buttonProps)
  const mainTitle = styles([mainNav.querySelector('h1')], titleProps)
  const fixture = window.boundaryFixture
  fixture.renderPreview()
  // Wait for the preview's mount effects to run before exercising navigation.
  for (let i = 0; i < 40 && !fixture.previewMonthLoaded; i += 1) await settle()
  assert(fixture.previewMonthLoaded, 'preview did not load its first month')
  await settle()
  const nav = document.querySelector('.day-list-preview-navigation')
  const previewControls = controls(nav)
  const title = nav.querySelector('h2')
  const menuLabels = Array.from(document.querySelectorAll('.day-list-preview-menu-tabs button'),
    (button) => button.textContent.trim())
  assert(menuLabels.join() === '글자크기,날짜정렬,내보내기', 'preview menu labels or order changed')
  assert(JSON.stringify(styles(previewControls, buttonProps)) === JSON.stringify(mainButtons),
    'preview navigation button styles differ from the main calendar')
  assert(JSON.stringify(styles([title], titleProps)) === JSON.stringify(mainTitle),
    'preview month title style differs from the main calendar')
  const panel = nav.closest('.day-list-preview-shell')
  const shell = panel.getBoundingClientRect()
  for (const control of [...previewControls, title]) {
    const rect = control.getBoundingClientRect()
    assert(rect.left >= shell.left && rect.right <= shell.right, 'preview navigation clipped at 320px')
  }
  const waitForMonth = async (label, message) => {
    const deadline = Date.now() + 1600
    while (title.textContent !== label && Date.now() < deadline) await settle()
    assert(title.textContent === label, `${message}; title is ${title.textContent}`)
  }
  previewControls[2].click()
  await waitForMonth('2026년 10월', 'next month did not navigate')
  previewControls[0].click()
  await waitForMonth('2025년 10월', 'previous year did not navigate')
  previewControls[4].click()
  await waitForMonth('2026년 9월', 'today did not return to the current month')
  await settle()
  const date = document.querySelector('[data-day-key="2026-09-15"]')
  const dateCell = date.querySelector('.day-list-preview-date')
  const addButton = date.querySelector('[aria-label="2026-09-15 새 일정 추가"]')
  const plus = addButton.getBoundingClientRect()
  const label = date.querySelector('.day-list-preview-date-label').getBoundingClientRect()
  const today = date.querySelector('.day-list-preview-today-badge').getBoundingClientRect()
  const weekend = document.querySelector('[data-day-key="2026-09-12"]')
  const weekendAdd = weekend.querySelector('.day-list-preview-date-add')
  assert(label.right <= today.left && today.right <= plus.left && today.top < label.bottom &&
    today.bottom > label.top, 'expected date, Today badge, and add button in order at 320px')
  const rightEdge = dateCell.getBoundingClientRect().right - parseFloat(getComputedStyle(dateCell).paddingRight)
  assert(Math.abs(plus.right - rightEdge) <= 1 && plus.right === weekendAdd.getBoundingClientRect().right &&
    plus.width >= 26 && plus.height >= 26, 'add button is not aligned at the right edge on all date rows')
  addButton.click()
  assert(fixture.addedDayKey === '2026-09-15', 'Today add button opened the wrong date')
  weekendAdd.click()
  assert(fixture.addedDayKey === '2026-09-12', 'weekend add button opened the wrong date')
  assert(date.querySelector('.day-list-preview-details'), 'event details should start expanded')
  const counts = date.querySelector('.day-list-preview-detail-counts')
  const edit = date.querySelector('[aria-label="Preview fixture 편집"]')
  const assertActionOrder = (disclosure) => {
    assert(counts?.textContent === '첨부 1 · 링크 1', 'attachment count should precede link count')
    assert(counts.nextElementSibling === disclosure && disclosure.nextElementSibling === edit,
      'expected attachment, link, disclosure, then edit in the event heading')
    const [countsRect, disclosureRect, editRect] = [counts, disclosure, edit]
      .map((element) => element.getBoundingClientRect())
    assert(countsRect.right <= disclosureRect.left && disclosureRect.right <= editRect.left &&
      countsRect.top < disclosureRect.bottom && countsRect.bottom > disclosureRect.top &&
      disclosureRect.top === editRect.top && editRect.right <= shell.right,
      'event actions must stay in order on one line at 320px')
  }
  const collapse = date.querySelector('[aria-label="상세 접기"]')
  assert(collapse?.textContent.trim() === '▴', 'collapse should show only an up triangle')
  assertActionOrder(collapse)
  assert(parseFloat(getComputedStyle(collapse.firstElementChild).fontSize) >
    parseFloat(getComputedStyle(collapse).fontSize), 'triangle should be larger than the button text size')
  collapse.click()
  await settle()
  assert(!date.querySelector('.day-list-preview-details'), 'details did not close')
  const expand = date.querySelector('[aria-label="상세 펴기"]')
  assert(expand?.textContent.trim() === '▾' && expand.title === '상세 펴기',
    'expand should show only a down triangle and retain its tooltip')
  assertActionOrder(expand)
  expand.click()
  await settle()
  assert(date.querySelector('.day-list-preview-details'), 'details did not reopen')
  const pencil = edit?.querySelector('svg')?.getBoundingClientRect()
  assert(pencil?.width === 12 && pencil.height === 12 && !edit.textContent.trim(),
    'edit should show only the 12px pencil icon')
  const editTarget = edit.getBoundingClientRect()
  assert(editTarget.width >= 26 && editTarget.height >= 26, 'pencil sizing reduced the edit target')
  edit.click()
  assert(window.boundaryFixture.editedEventId === 'fixture', 'edit icon did not open the editor')

  const fontSize = (selector) => parseFloat(getComputedStyle(date.querySelector(selector)).fontSize)
  const contentFontSize = () => fontSize('.day-list-preview-content')
  const options = () => panel.querySelector('.day-list-preview-menu-options')
  const percentage = () => options().querySelector('output').textContent
  panel.querySelector('.day-list-preview-menu-tabs button').click()
  await settle()
  const base = 11 * 0.9 * 96 / 72
  assert(percentage() === '100%' && Math.abs(contentFontSize() - base) < 0.01 &&
    Math.abs(fontSize('.day-list-preview-detail-line') - base) < 0.01 &&
    Math.abs(fontSize('.day-list-preview-date') - base * 0.82) < 0.01,
  'preview default should be 90% of the former 11pt base, labeled 100%')
  options().querySelector('[aria-label="글자 작게"]').click()
  await settle()
  assert(percentage() === '90%' && Math.abs(contentFontSize() - base * 0.9) < 0.01,
    'preview font controls should scale from the new baseline')
  options().querySelector('[aria-label="글자 크게"]').click()
  await settle()
  assert(percentage() === '100%' && Math.abs(contentFontSize() - base) < 0.01,
    'returning to 100% should restore the new baseline')
  panel.querySelector('.day-list-preview-menu-tabs button').click()
  await settle()
  const completed = panel.querySelector('[data-day-key="2026-09-16"]')
  const completedLine = completed.querySelector('.day-list-preview-line')
  const completedTitle = getComputedStyle(completedLine)
  assert(completedTitle.color === getComputedStyle(date.querySelector('.day-list-preview-line')).color &&
    completedTitle.textDecorationLine === 'none' && completedLine.textContent.trim().startsWith('(완료)') &&
    completedLine.querySelector('.day-list-preview-completed'),
  'portrait view should distinguish completion with its prefix without dimming the title')
  assert(getComputedStyle(completed.querySelector('.day-list-preview-details .line-through'))
    .textDecorationLine === 'line-through', 'explicit description markdown should retain its strike')
  return 'Verified preview navigation, event actions, text-size controls, and undimmed completion styling.'
}

async function exercisePreviewSkin() {
  const fixture = window.boundaryFixture
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const shell = () => document.querySelector('.day-list-preview-shell')
  const color = (selector, property = 'backgroundColor') =>
    getComputedStyle(selector ? shell().querySelector(selector) : shell())[property]
  const day = (date) => `[data-day-key="2026-09-${date}"] .day-list-preview-date-label`
  const palette = () => ({
    paper: color(),
    header: color('.day-list-preview-header'),
    columns: color('.day-list-preview-row--head'),
    divider: color('[data-day-key="2026-09-15"]', 'borderBottomColor'),
    saturday: color(day('12')),
    sunday: color(day('13')),
    detailBorder: color('.day-list-preview-details', 'borderTopColor'),
    today: color('.day-list-preview-today-badge')
  })
  const checkContent = (scheme) => {
    const expected = scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(32, 33, 36)'
    const expectedDetail = scheme === 'light' ? 'rgb(245, 245, 245)' : 'rgb(41, 42, 45)'
    const cells = shell().querySelectorAll('[data-day-key] > .day-list-preview-content')
    assert(cells.length > 0 && [...cells].every((cell) => getComputedStyle(cell).backgroundColor === expected),
      `${scheme} content cells should keep their neutral background`)
    assert(color('.day-list-preview-details') === expectedDetail,
      `${scheme} expanded details should keep a distinct neutral background`)
    assert(color('[data-day-key="2026-09-16"] .day-list-preview-line', 'color') ===
      color('[data-day-key="2026-09-15"] .day-list-preview-line', 'color'),
    `${scheme} portrait titles should use the same color regardless of completion`)
  }
  const skin = {
    light: {
      weekdayFill: '#edfbea', headerFill: '#f1d2b2', gridLine: '#73429e',
      saturdayFill: '#73bde5', sundayFill: '#e3849b'
    },
    dark: {
      weekdayFill: '#222935', headerFill: '#452940', gridLine: '#9570a6',
      saturdayFill: '#294e76', sundayFill: '#713246'
    }
  }
  const apply = (colorScheme, selectedSkin) => fixture.applyThemeFromStoreSettings({
    viewOptions: { colorScheme, skin: selectedSkin }
  })
  const mounted = shell()
  let dark
  for (const scheme of ['light', 'dark']) {
    apply(scheme)
    const defaults = palette()
    checkContent(scheme)
    apply(scheme, skin)
    checkContent(scheme)
    dark = palette()
    for (const [part, paint] of Object.entries(dark)) {
      assert(paint !== defaults[part] && paint !== 'rgba(0, 0, 0, 0)',
        `${scheme} skin did not update ${part}: ${paint}`)
    }
    assert(dark.saturday !== dark.sunday && color(day('15')) === 'rgba(0, 0, 0, 0)',
      'weekend tint must be distinct and limited to the weekend date badges')
    assert(shell() === mounted, 'live skin updates should not replace the open preview')
  }
  fixture.renderPreview('inline')
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert(JSON.stringify(palette()) === JSON.stringify(dark), 'inline and floating skins differ')
  assert(Math.abs(parseFloat(color('.day-list-preview-content', 'fontSize')) - 13.2) < 0.01,
    'inline preview should use the same 100% text size as the floating preview')
  checkContent('dark')
  apply('light')
  checkContent('light')
  return 'Verified live skin updates and neutral content backgrounds in floating and inline previews.'
}

async function exerciseQuickEditEmoji() {
  const fixture = window.boundaryFixture
  const settle = () => new Promise((resolve) => setTimeout(resolve, 70))
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const picker = () => document.querySelector('.emoji-picker-panel')
  const press = (target, pointerType = 'mouse') => {
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }))
    if (pointerType === 'mouse') target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    target.click()
  }
  for (const surface of ['inline', 'floating']) {
    fixture.closedQuickEdit = false
    fixture.renderQuickEdit(surface)
    await settle()
    const trigger = document.querySelector('.day-quick-edit [aria-label="이모지 추가"]')
    trigger.click()
    await settle()
    const item = picker()?.querySelector('.emoji-picker-item')
    assert(item, `${surface} quick edit did not open the emoji picker`)
    press(item)
    await settle()
    const input = document.querySelector('.day-quick-edit-input')
    assert(picker() && input.value, 'selecting an emoji should insert it without dismissing the picker')
    press(input, surface === 'floating' ? 'touch' : 'mouse')
    await settle()
    assert(!picker() && trigger.getAttribute('aria-expanded') === 'false',
      `${surface} click outside the emoji picker did not close it`)
    assert(!fixture.closedQuickEdit && input.value,
      'dismissing the picker closed quick edit or discarded its draft')
  }
  return 'Verified outside-click dismissal preserves the inline and floating quick-edit draft.'
}

async function exerciseBrowserTextReset() {
  const f = window.boundaryFixture
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const waitFor = async (condition, message) => {
    for (let i = 0; i < 80; i += 1) {
      if (condition()) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw Error(message)
  }
  const reset = () => document.querySelector('[data-toolbar-action="reset-window-size"]')
  const eventText = () => {
    const style = getComputedStyle(document.querySelector('.month-view'))
    return ['density', 'letter-spacing', 'letter-width']
      .map((key) => style.getPropertyValue(`--event-${key}`).trim()).join()
  }
  const viewport = () => [window.innerWidth, window.innerHeight, window.outerWidth, window.outerHeight].join()
  const asJson = (value) => JSON.stringify(value)
  assert(!navigator.userAgent.includes('Electron') && !window.neoCalendar.resetWindowSize,
    'test must run as a browser host without the native reset API')

  f.setViewOptions({ eventDensity: 0.9, eventLetterSpacing: -0.02, eventLetterWidth: 0.8 }, 'native')
  f.setViewOptions({
    eventDensity: 1.2, eventLetterSpacing: 0.04, eventLetterWidth: 1.08, weekStartsOnSunday: false
  }, 'browser')
  await waitFor(() => eventText() === '1.2,0.04em,1.08', 'browser did not render custom event text')

  const patchCount = f.settingsPatches.length
  f.render('window', false, false)
  await waitFor(() => reset()?.disabled, 'browser guest should see a disabled reset')
  reset().click()
  assert(f.settingsPatches.length === patchCount, 'browser guest reset should not patch settings')
  f.render('window', false)
  await waitFor(() => reset() && !reset().disabled, 'browser member should see an enabled reset')
  assert(reset().getAttribute('aria-label') === '글자 모양 초기화' && reset().title.includes('자간·장평'),
    'browser reset should describe the text-only action')

  const before = viewport()
  const nativeBefore = asJson(f.readViewOptions('native'))
  const defaults = f.defaultEventTextOptions
  const browserExpected = { ...f.readViewOptions('browser'), ...defaults }
  reset().click()
  await waitFor(() => f.settingsPatches.length === patchCount + 1 && !reset().disabled,
    'browser text reset did not finish saving')
  assert(asJson(f.settingsPatches[patchCount]) === asJson({ viewOptions: defaults }),
    'browser reset should patch only the three event text preferences')
  await waitFor(() => eventText() === [defaults.eventDensity, `${defaults.eventLetterSpacing}em`,
    defaults.eventLetterWidth].join(), 'browser reset did not restore default event text')
  assert(asJson(f.readViewOptions('browser')) === asJson(browserExpected),
    'browser reset changed unrelated browser preferences')
  assert(asJson(f.readViewOptions('native')) === nativeBefore && viewport() === before,
    'browser reset changed native preferences or the viewport')
  return 'Verified browser-only text reset, guest gating, and unchanged native preferences and viewport.'
}

async function exerciseCompletedEditor() {
  const f = window.boundaryFixture
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100))
  f.renderCompletedEditor()
  await settle()
  const title = document.querySelector('.event-editor-title-input')
  const completed = document.querySelector('[aria-label="미완료로 표시"]')
  assert(title?.value === 'Completed editor fixture' && completed?.checked, 'completed event did not load')
  assert(getComputedStyle(title).color === 'rgb(144, 148, 153)' &&
    getComputedStyle(title).textDecorationLine === 'none', 'completed editor title should use the softer light gray')
  f.applyThemeFromStoreSettings({ viewOptions: { colorScheme: 'dark' } })
  const muted = getComputedStyle(title).color
  assert(muted === 'rgb(137, 144, 151)', 'completed editor title should use the softer dark gray')
  completed.click()
  await settle()
  assert(getComputedStyle(title).color !== muted && getComputedStyle(title).textDecorationLine === 'none',
    'unchecking completion should only restore normal title color')
  f.applyThemeFromStoreSettings({ viewOptions: { colorScheme: 'light' } })
  return 'Verified completion in the editor changes title color without a strike.'
}

async function exerciseBrightDatePalettes() {
  const f = window.boundaryFixture
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const waitFor = async (condition, message) => {
    for (let i = 0; i < 80; i += 1) {
      if (condition()) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert(false, message)
  }
  const rainbow = ['#ff8b8b', '#ffb36b', '#ffdc3c', '#a8ea67', '#66d4ff', '#a6a4ff', '#e3a0ff']
  for (const surface of ['inline', 'floating']) {
    const previousEditor = document.querySelector('.day-quick-edit')
    f.renderQuickEdit(surface)
    await waitFor(() => {
      const current = document.querySelector('.day-quick-edit')
      return current && current !== previousEditor
    }, `${surface} quick edit did not mount`)
    for (const [kind, buttonLabel, paletteLabel, color] of [
      ['stripe', '날짜 칸 상단 색상', '날짜 칸 상단 색상', '#66d4ff'],
      ['highlight', '날짜 강조', '날짜 강조 색상', '#ffdc3c']
    ]) {
      const trigger = () => document.querySelector(`.day-quick-edit-footer button[aria-label="${buttonLabel}"]`)
      const palette = () => document.querySelector(`[role="listbox"][aria-label="${paletteLabel}"]`)
      await waitFor(trigger, `${surface} ${kind} trigger missing`)
      trigger().click()
      await waitFor(() => palette() && getComputedStyle(palette()).visibility === 'visible',
        `${surface} ${kind} palette did not open`)
      const rows = new Map()
      for (const cell of palette().children) {
        rows.set(cell.offsetTop, [...(rows.get(cell.offsetTop) ?? []), cell])
      }
      const [topRow] = rows.values()
      assert([...rows.values()].map((row) => row.length).join() === '7,7,7,7',
        `${surface} ${kind} palette should have four rows of seven`)
      assert(topRow.map((option) => option.title).join() === rainbow.join(),
        `${surface} ${kind} palette should start with the shared rainbow row`)
      const rect = palette().parentElement.getBoundingClientRect()
      assert(rect.left >= 5 && rect.top >= 5 && rect.right <= innerWidth - 4 &&
        rect.bottom <= innerHeight - 4, `${surface} ${kind} flyout exceeds the window content`)
      assert(palette().querySelector('[aria-label="기타 색상 선택"]'), 'custom color should still be available')
      palette().querySelector(`[title="${color}"]`).click()
      await waitFor(() => !palette(), `${kind} palette did not close on selection`)
      assert(f.datePaletteChanges.at(-1)?.join() === `${kind},${color}`, `${kind} selected the wrong color`)
      trigger().click()
      const selected = () => palette()?.querySelector(`[title="${color}"][aria-selected="true"]`)
      await waitFor(selected, `${kind} did not retain the selected bright color`)
      selected().click()
      await waitFor(() => !palette(), `${kind} palette did not close on clear`)
      assert(f.datePaletteChanges.at(-1)?.[0] === kind && f.datePaletteChanges.at(-1)[1] === null,
        `${kind} bright color should be removable by clicking again`)
    }
  }

  f.setDateColors('2026-09-14', '#66d4ff', '#ffdc3c')
  document.documentElement.classList.remove('neo-quick-edit-window')
  f.render('window', false)
  const cell = () => document.querySelector('.day-cell[data-date-key="2026-09-14"]')
  await waitFor(() => cell()?.querySelector('.has-bright-highlight'), 'calendar did not display the new highlight')
  f.applyThemeFromStoreSettings({ viewOptions: { colorScheme: 'dark' } })
  assert(getComputedStyle(cell().querySelector('.solar')).color === 'rgb(32, 33, 36)',
    'bright date highlight should have readable dark text in dark mode')
  assert(getComputedStyle(cell(), '::before').backgroundColor === 'rgb(102, 212, 255)',
    'calendar should use the selected bright stripe color')
  f.applyThemeFromStoreSettings({ viewOptions: { colorScheme: 'light' } })
  return 'Verified bright date palette rows, selection and clear, flyout bounds, and date-number contrast.'
}

async function exerciseEventTitleWrapping(surface) {
  const f = window.boundaryFixture
  const assert = (condition, message) => { if (!condition) throw Error(`${surface}: ${message}`) }
  const waitFor = async (condition, message) => {
    for (let i = 0; i < 80; i += 1) {
      if (condition()) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert(false, message)
  }
  const date = '2026-09-15'
  const longTitle = '긴 일정 제목 줄바꿈 확인 VeryLongUnbrokenEventTitle1234567890 마무리'
  const events = Array.from({ length: 8 }, (_, index) => ({
    id: `wrap-${index}`, calendarId: 'fixture', title: index === 0 ? longTitle : `짧은 일정 ${index}`,
    completed: index === 0, allDay: index !== 0,
    startDate: date, endDate: index === 0 ? '2026-09-16' : date, sortOrder: index,
    ...(index === 0 ? { startTime: '19:00', endTime: '20:00' } : {})
  }))
  const action = (name) => document.querySelector(`[data-toolbar-action="${name}"]`)
  const day = () => document.querySelector(`.day-cell[data-date-key="${date}"]`)
  const title = () => day()?.querySelector('[data-event-id="wrap-0"] .event-title')
  const wrappedText = () => title()?.querySelector('.event-title-text')
  const more = () => day()?.querySelector('.event-more')
  const displayedBars = () => [...day().querySelectorAll('.event-bar:not([inert])')]
  const setWrap = async (enabled) => {
    action('settings').click()
    const option = () => [...document.querySelectorAll('.settings-panel-shell label')]
      .find((label) => label.textContent.includes('일정 제목 줄바꿈'))?.querySelector('input')
    await waitFor(option, 'wrapping checkbox was missing from settings')
    assert(option().checked === !enabled, 'checkbox did not reflect the saved preference')
    const patchCount = f.settingsPatches.length
    option().click()
    await waitFor(() => f.readViewOptions(surface).wrapEventTitles === enabled,
      'wrapping checkbox did not save its preference')
    assert(f.settingsPatches.slice(patchCount).some((patch) =>
      JSON.stringify(patch) === JSON.stringify({ viewOptions: { wrapEventTitles: enabled } })),
    'wrapping checkbox should patch only its own preference')
    document.querySelector('.settings-panel-shell [aria-label="설정 닫기"]').click()
    await waitFor(() => !document.querySelector('.settings-panel-shell'), 'settings did not close')
  }

  const otherSurface = surface === 'browser' ? 'native' : 'browser'
  const legacy = f.createEmptySnapshot().settings
  delete legacy.viewOptions.wrapEventTitles
  legacy.viewOptionsBySurface = { native: {}, browser: {} }
  const project = (settings, client) =>
    f.viewOptions.projectViewOptionsForClient(settings, client).viewOptions.wrapEventTitles
  assert(f.readViewOptions(surface).wrapEventTitles === true && project(legacy, surface) === true,
    'new and upgraded settings must default to wrapping')
  const saved = f.viewOptions.applyViewOptionsPatch(legacy, { wrapEventTitles: false }, surface)
  const reloaded = JSON.parse(JSON.stringify(saved))
  assert(project(reloaded, surface) === false && project(reloaded, otherSurface) === true,
    'a saved opt-out must survive reload without changing the other surface')
  f.render(surface === 'browser' ? 'window' : 'desktop', false)
  f.resizeCalendar(840)
  f.setEvents(events)
  await waitFor(wrappedText, 'default event titles did not wrap')
  await setWrap(false)
  await waitFor(() => title() && !wrappedText(), 'turning wrapping off did not restore plain titles')
  const singleLineHeight = title().closest('.event-bar').offsetHeight
  assert(getComputedStyle(title()).whiteSpace === 'nowrap', 'opted-out titles should stay on one line')
  const muted = document.documentElement.classList.contains('dark')
    ? 'rgb(137, 144, 151)' : 'rgb(144, 148, 153)'
  assert(getComputedStyle(more()).color !== muted, 'completion styling should not change more-button text')
  assert(getComputedStyle(title()).color === muted && getComputedStyle(title()).textDecorationLine === 'none',
    'single-line completed title should be muted without a strike')
  await setWrap(true)
  await waitFor(() => wrappedText() && !wrappedText().closest('.event-bar').inert && more(),
    'wrapped month view did not render text and account for overflow')
  const titleRects = () => {
    const range = document.createRange()
    range.selectNodeContents(wrappedText().querySelector('.event-title-name'))
    return [...range.getClientRects()]
  }
  const lines = () => new Set(titleRects().map((rect) => rect.y)).size
  const completedTitle = getComputedStyle(wrappedText().querySelector('.event-title-name'))
  assert(completedTitle.color === muted && completedTitle.textDecorationLine === 'none',
    'wrapped completed title should be muted without a strike')
  assert(wrappedText().textContent === `19:00 (1/2) ${longTitle}` && lines() > 1 &&
    wrappedText().closest('.event-bar').offsetHeight > singleLineHeight,
  'time, day count and title should form one continuous label across full lines')
  const prefix = wrappedText().querySelector('.event-title-prefix').getBoundingClientRect()
  const [first, ...remainder] = titleRects()
  assert(first.left > prefix.right && Math.abs(first.top - prefix.top) < 1 &&
    remainder.some((rect) => Math.abs(rect.left - prefix.left) < 1),
  'the title should start next to the time and wrap back to the same left edge')
  const continuation = document.querySelector('.day-cell[data-date-key="2026-09-16"] [data-event-id="wrap-0"]')
  assert(continuation?.querySelector('.event-title-prefix').textContent === '(2/2)' &&
    !continuation.querySelector('.event-time'), 'continuation days should show only their day count')
  assert(more().getAttribute('aria-label') === `${events.length - displayedBars().length}개 더보기`,
    'more count should include every event that does not fully fit')
  assert(displayedBars().every((bar) => bar.getBoundingClientRect().bottom <= more().getBoundingClientRect().top + 0.1),
    'wrapped event bars should not overlap the more control')
  assert(f.readViewOptions(otherSurface).wrapEventTitles === true, 'the other surface lost its default')

  const narrow = { lines: lines(), width: wrappedText().offsetWidth }
  f.resizeCalendar(1660)
  await waitFor(() => wrappedText() && wrappedText().offsetWidth > narrow.width && lines() < narrow.lines,
    `title should reflow as the calendar gets wider (started at ${narrow.width}px, ${narrow.lines} lines)`)
  action('view-week').click()
  await waitFor(() => document.querySelector('.week-view') && wrappedText() && !more() &&
    displayedBars().length === events.length, 'week view should wrap and show all events when there is space')
  assert(lines() > 1, 'week view should also use multiple lines')
  await setWrap(false)
  await waitFor(() => title() && !wrappedText() && getComputedStyle(title()).whiteSpace === 'nowrap',
    'disabling wrapping should restore single-line titles')
  action('view-month').click()
  f.setEvents([])
  f.resizeCalendar()
  await waitFor(() => !document.querySelector('.week-view') && !title(), 'fixture month was not restored')
  if (surface === 'native') {
    f.render('desktop', true)
    await waitFor(() => f.toolbarZones?.some((zone) => zone.action === 'day-list-preview'),
      'fixture WorkerW toolbar zones were not restored')
  }
  return `Verified ${surface} event title settings, wrapping in month/week, resize, and overflow count.`
}

void app.whenReady().then(async () => {
  const timeout = setTimeout(() => {
    console.error('Timed out waiting for the calendar renderer fixture.')
    app.exit(1)
  }, 75_000)
  const win = new BrowserWindow({ width: 1200, height: 700, show: false,
    webPreferences: { backgroundThrottling: false } })
  try {
    const browserUserAgent = win.webContents.getUserAgent().replace(/ Electron\/\S+/, '')
    const focusedCheck = process.argv.includes('--wrap-only') ? exerciseEventTitleWrapping
      : process.argv.includes('--header-only') ? exerciseResponsiveHeaderTitle
        : process.argv.includes('--four-weeks-only') ? exerciseFourWeekMonth
          : process.argv.includes('--logout-only') ? exerciseLogoutConfirmation : null
    if (focusedCheck) {
      for (const [surface, userAgent] of [['native', undefined], ['browser', browserUserAgent]]) {
        // Tray/minimize + logout countdown are Electron-only.
        if (focusedCheck === exerciseLogoutConfirmation && surface === 'browser') continue
        await win.loadURL('http://127.0.0.1:5173/panel.html', userAgent ? { userAgent } : undefined)
        await win.webContents.executeJavaScript(`(${mountFixture})(${JSON.stringify(surface)})`)
        const result = await win.webContents.executeJavaScript(
          `(${focusedCheck})(${JSON.stringify(surface)})`
        )
        assert.match(result, /^Verified/)
        console.log(result)
      }
      app.exit(0)
      return
    }
    await win.loadURL('http://127.0.0.1:5173/panel.html')
    await win.webContents.executeJavaScript(`(${mountFixture})()`)
    const result = await win.webContents.executeJavaScript(`(${exerciseFixture})()`)
    assert.match(result, /^Verified/)
    console.log(result)
    const header = await win.webContents.executeJavaScript(`(${exerciseCollapsedHeader})()`)
    assert.match(header, /^Verified/)
    console.log(header)
    const logout = await win.webContents.executeJavaScript(`(${exerciseLogoutConfirmation})()`)
    assert.match(logout, /^Verified/)
    console.log(logout)
    const headerSettings = await win.webContents.executeJavaScript(`(${exerciseHeaderSettings})()`)
    assert.match(headerSettings, /^Verified/)
    console.log(headerSettings)
    const responsiveHeader = await win.webContents.executeJavaScript(`(${exerciseResponsiveHeaderTitle})('native')`)
    assert.match(responsiveHeader, /^Verified/)
    console.log(responsiveHeader)
    const fourWeekMonth = await win.webContents.executeJavaScript(`(${exerciseFourWeekMonth})('native')`)
    assert.match(fourWeekMonth, /^Verified/)
    console.log(fourWeekMonth)
    const presets = await win.webContents.executeJavaScript(`(${exerciseSkinPresets})()`)
    assert.match(presets, /^Verified/)
    console.log(presets)
    const nativeWrapping = await win.webContents.executeJavaScript(`(${exerciseEventTitleWrapping})('native')`)
    assert.match(nativeWrapping, /^Verified/)
    console.log(nativeWrapping)
    const preview = await win.webContents.executeJavaScript(`(${exercisePreview})()`)
    assert.match(preview, /^Verified/)
    console.log(preview)
    const skin = await win.webContents.executeJavaScript(`(${exercisePreviewSkin})()`)
    assert.match(skin, /^Verified/)
    console.log(skin)
    const emoji = await win.webContents.executeJavaScript(`(${exerciseQuickEditEmoji})()`)
    assert.match(emoji, /^Verified/)
    console.log(emoji)
    const completed = await win.webContents.executeJavaScript(`(${exerciseCompletedEditor})()`)
    assert.match(completed, /^Verified/)
    console.log(completed)
    const palettes = await win.webContents.executeJavaScript(`(${exerciseBrightDatePalettes})()`)
    assert.match(palettes, /^Verified/)
    console.log(palettes)
    await win.loadURL('http://127.0.0.1:5173/panel.html', { userAgent: browserUserAgent })
    await win.webContents.executeJavaScript(`(${mountFixture})('browser')`)
    const responsiveBrowserHeader = await win.webContents.executeJavaScript(
      `(${exerciseResponsiveHeaderTitle})('browser')`
    )
    assert.match(responsiveBrowserHeader, /^Verified/)
    console.log(responsiveBrowserHeader)
    const fourWeekBrowserMonth = await win.webContents.executeJavaScript(`(${exerciseFourWeekMonth})('browser')`)
    assert.match(fourWeekBrowserMonth, /^Verified/)
    console.log(fourWeekBrowserMonth)
    const browserReset = await win.webContents.executeJavaScript(`(${exerciseBrowserTextReset})()`)
    assert.match(browserReset, /^Verified/)
    console.log(browserReset)
    const browserWrapping = await win.webContents.executeJavaScript(`(${exerciseEventTitleWrapping})('browser')`)
    assert.match(browserWrapping, /^Verified/)
    console.log(browserWrapping)
  } finally {
    clearTimeout(timeout)
    if (!win.isDestroyed()) win.destroy()
  }
  app.exit(0)
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
