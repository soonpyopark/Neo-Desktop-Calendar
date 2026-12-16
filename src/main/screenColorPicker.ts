import {
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  screen,
  type Display
} from 'electron'
import { join } from 'node:path'

export type ScreenColorPickResult = string | null

type PendingPick = {
  resolve: (hex: ScreenColorPickResult) => void
  overlays: BrowserWindow[]
  imagesByWebContentsId: Map<number, string>
}

let pending: PendingPick | null = null
let registered = false

function closePending(result: ScreenColorPickResult): void {
  const current = pending
  pending = null
  if (!current) return
  for (const win of current.overlays) {
    if (!win.isDestroyed()) win.destroy()
  }
  current.resolve(result)
}

function overlayHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    cursor: crosshair;
    background: #000;
    user-select: none;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    image-rendering: pixelated;
  }
  #hud {
    position: fixed;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 8px;
    background: rgba(32, 33, 36, 0.92);
    color: #fff;
    font: 12px/1.2 system-ui, sans-serif;
    pointer-events: none;
    box-shadow: 0 4px 16px rgba(0,0,0,.35);
    transform: translate(16px, 16px);
  }
  #swatch {
    width: 18px;
    height: 18px;
    border-radius: 4px;
    border: 1px solid rgba(255,255,255,.55);
    background: #888;
  }
  #hint { opacity: .75; margin-left: 4px; }
</style>
</head>
<body>
  <canvas id="shot"></canvas>
  <div id="hud"><span id="swatch"></span><span id="hex">#------</span><span id="hint">클릭 선택 · Esc 취소</span></div>
  <script>
    const canvas = document.getElementById('shot');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const hud = document.getElementById('hud');
    const swatch = document.getElementById('swatch');
    const hexEl = document.getElementById('hex');
    let imageData = null;
    let cssW = 0;
    let cssH = 0;

    function toHex(r, g, b) {
      return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    }

    function sample(clientX, clientY) {
      if (!imageData || !cssW || !cssH) return null;
      const x = Math.min(imageData.width - 1, Math.max(0, Math.floor((clientX / cssW) * imageData.width)));
      const y = Math.min(imageData.height - 1, Math.max(0, Math.floor((clientY / cssH) * imageData.height)));
      const i = (y * imageData.width + x) * 4;
      return toHex(imageData.data[i], imageData.data[i + 1], imageData.data[i + 2]);
    }

    function placeHud(clientX, clientY) {
      const pad = 18;
      const rect = hud.getBoundingClientRect();
      let left = clientX + pad;
      let top = clientY + pad;
      if (left + rect.width > window.innerWidth - 8) left = clientX - rect.width - pad;
      if (top + rect.height > window.innerHeight - 8) top = clientY - rect.height - pad;
      hud.style.transform = 'translate(' + Math.max(8, left) + 'px,' + Math.max(8, top) + 'px)';
    }

    window.addEventListener('mousemove', (e) => {
      const hex = sample(e.clientX, e.clientY);
      if (hex) {
        swatch.style.background = hex;
        hexEl.textContent = hex;
      }
      placeHud(e.clientX, e.clientY);
    });

    window.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (e.button === 2) {
        window.neoScreenColorPicker?.cancel();
        return;
      }
      if (e.button !== 0) return;
      const hex = sample(e.clientX, e.clientY);
      if (hex) window.neoScreenColorPicker?.pick(hex);
      else window.neoScreenColorPicker?.cancel();
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') window.neoScreenColorPicker?.cancel();
    });

    (async () => {
      const dataUrl = await window.neoScreenColorPicker?.getImage?.();
      if (!dataUrl) return;
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = dataUrl;
      });
      cssW = window.innerWidth;
      cssH = window.innerHeight;
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.style.width = cssW + 'px';
      canvas.style.height = cssH + 'px';
      ctx.drawImage(img, 0, 0);
      imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    })();
  </script>
</body>
</html>`
}

function findSourceForDisplay(
  sources: Electron.DesktopCapturerSource[],
  display: Display
): Electron.DesktopCapturerSource | null {
  const byId = sources.find((source) => source.display_id === String(display.id))
  if (byId) return byId
  if (display.id === screen.getPrimaryDisplay().id) {
    return sources.find((source) => /screen|entire|전체|디스플레이|display/i.test(source.name)) ?? sources[0] ?? null
  }
  return sources[0] ?? null
}

async function captureDisplay(display: Display): Promise<string | null> {
  const scale = display.scaleFactor || 1
  const width = Math.max(1, Math.round(display.size.width * scale))
  const height = Math.max(1, Math.round(display.size.height * scale))
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width, height }
  })
  const source = findSourceForDisplay(sources, display)
  if (!source || source.thumbnail.isEmpty()) return null
  return source.thumbnail.toDataURL()
}

function createOverlay(display: Display, preloadPath: string): BrowserWindow {
  const { x, y, width, height } = display.bounds
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#000000',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setMenuBarVisibility(false)
  void win.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(overlayHtml())}`)
  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return
    win.show()
    win.focus()
  })
  return win
}

/**
 * Full-desktop color picker (not limited to the calling BrowserWindow).
 * Esc / right-click cancels → null.
 */
export async function pickScreenColor(): Promise<ScreenColorPickResult> {
  if (pending) {
    closePending(null)
  }

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const dataUrl = await captureDisplay(display)
  if (!dataUrl) return null

  const preloadPath = join(__dirname, '../preload/screenColorPickerPreload.js')

  return await new Promise<ScreenColorPickResult>((resolve) => {
    const overlays: BrowserWindow[] = []
    const imagesByWebContentsId = new Map<number, string>()
    pending = { resolve, overlays, imagesByWebContentsId }
    const win = createOverlay(display, preloadPath)
    overlays.push(win)
    imagesByWebContentsId.set(win.webContents.id, dataUrl)
    win.on('closed', () => {
      if (pending?.overlays.includes(win)) closePending(null)
    })
  })
}

export function registerScreenColorPickerIpc(): void {
  if (registered) return
  registered = true

  ipcMain.handle('screen:pick-color', async () => pickScreenColor())

  ipcMain.handle('screen-color-picker:get-image', (event) => {
    return pending?.imagesByWebContentsId.get(event.sender.id) ?? null
  })

  ipcMain.on('screen-color-picker:pick', (_event, hex: unknown) => {
    const value = typeof hex === 'string' ? hex.trim().toLowerCase() : ''
    if (/^#[0-9a-f]{6}$/.test(value)) closePending(value)
    else closePending(null)
  })

  ipcMain.on('screen-color-picker:cancel', () => {
    closePending(null)
  })
}
