import { execFileSync } from 'node:child_process'
import os from 'node:os'

/**
 * Win11 24H2+ (build ≥ 26100) + Intel integrated GPU can leave Explorer’s
 * wallpaper composition milky after WorkerW raised-desktop spawn (0x052C,
 * 0xD,1) and/or transparent Electron SetParent. Detection is cached once.
 */
let cached: boolean | null = null

function windowsBuildNumber(): number {
  const match = os.release().match(/^\d+\.\d+\.(\d+)/)
  return match ? Number(match[1]) : 0
}

function listGpuNames(): string[] {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        'Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name'
      ],
      { encoding: 'utf8', timeout: 8_000, windowsHide: true }
    )
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

function hasRiskyIntelIgpu(names: string[]): boolean {
  return names.some(
    (name) => /Intel/i.test(name) && /(UHD|HD Graphics|Iris)/i.test(name)
  )
}

/** True on profiles where raised WorkerW spawn has left the desktop foggy. */
export function isDesktopFogRiskProfile(): boolean {
  if (process.platform !== 'win32') return false
  if (cached !== null) return cached
  const build = windowsBuildNumber()
  if (build < 26_100) {
    cached = false
    return false
  }
  const gpus = listGpuNames()
  cached = hasRiskyIntelIgpu(gpus)
  if (cached) {
    console.log('[wallpaper] Desktop fog risk profile (Intel iGPU + 24H2+)', {
      build,
      gpus
    })
  }
  return cached
}
