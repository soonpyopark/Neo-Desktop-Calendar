import { useEffect, useMemo, useState, type ReactElement } from 'react'
import type { UpdateCheckResult } from '../../../shared/updateCheck'
import {
  RELEASES_PAGE_URL,
  isUpdateAvailable,
  resolveUpdateKind,
  updateNoticeKey,
  versionLabel
} from '../../../shared/updateCheck'
import { CloseIcon } from './CalendarHeaderIcons'
import { InteractionUI } from './InteractionUI'
import { cn } from '../lib/cn'
import {
  persistSkippedUpdateNotice,
  runtimeUpdatePlatform
} from '../lib/updateCheckUi'

export type UpdateCheckPanelProps = {
  open: boolean
  surface?: 'inline' | 'floating'
  source?: 'manual' | 'startup'
  initialResult?: UpdateCheckResult | null
  onClose: () => void
}

function currentHint(result: UpdateCheckResult): string {
  const current = versionLabel(result.current)
  return result.currentBuildStamp ? `${current} (${result.currentBuildStamp})` : current
}

function resultMessage(result: UpdateCheckResult): string {
  if (!result.ok) {
    return `업데이트 정보를 확인할 수 없습니다.\n\n${result.error || '알 수 없는 오류'}\n\n현재 버전: ${versionLabel(result.current)}`
  }
  if (!isUpdateAvailable(result)) {
    return `최신 버전입니다.\n\n현재 버전: ${currentHint(result)}`
  }
  const kind = resolveUpdateKind(result)
  const latest = versionLabel(result.latest || '')
  const stampHint =
    kind === 'build' && result.latestBuildStamp ? `\n최신 빌드: ${result.latestBuildStamp}` : ''
  if (kind === 'build') {
    return `같은 버전의 새 빌드가 있습니다: ${latest}\n\n현재 버전: ${currentHint(result)}${stampHint}`
  }
  return `새 버전이 있습니다: ${latest}\n\n현재 버전: ${currentHint(result)}`
}

export function UpdateCheckPanel({
  open,
  surface = 'inline',
  source = 'manual',
  initialResult = null,
  onClose
}: UpdateCheckPanelProps): ReactElement | null {
  const isFloating = surface === 'floating'
  const [result, setResult] = useState<UpdateCheckResult | null>(initialResult)
  const [busy, setBusy] = useState(!initialResult)

  useEffect(() => {
    if (!open) return undefined
    if (initialResult) {
      setResult(initialResult)
      setBusy(false)
      return undefined
    }
    let cancelled = false
    setBusy(true)
    void (async () => {
      try {
        const next = await window.neoCalendar?.checkForUpdates?.()
        if (cancelled) return
        setResult(
          next ?? {
            ok: false,
            current: '',
            error: '업데이트 확인을 사용할 수 없습니다.'
          }
        )
      } catch (error) {
        if (cancelled) return
        setResult({
          ok: false,
          current: '',
          error: error instanceof Error ? error.message : '업데이트 확인에 실패했습니다.'
        })
      } finally {
        if (!cancelled) setBusy(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, initialResult])

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const updateAvailable = Boolean(result && isUpdateAvailable(result))
  const title = source === 'startup' ? '업데이트' : '업데이트 확인'
  const message = useMemo(() => {
    if (busy || !result) return '업데이트를 확인하는 중…'
    return resultMessage(result)
  }, [busy, result])

  if (!open) return null

  const openRelease = async (): Promise<void> => {
    const url =
      result && !result.ok
        ? RELEASES_PAGE_URL
        : result?.releaseUrl || RELEASES_PAGE_URL
    await window.neoCalendar?.openExternal?.(url)
    onClose()
  }

  return (
    <div
      className={isFloating ? 'h-full w-full' : 'interaction-ui fixed inset-0 z-[55]'}
      role="presentation"
      onClick={isFloating ? undefined : onClose}
    >
      <div
        className={
          isFloating
            ? 'flex h-full w-full'
            : 'pointer-events-none fixed inset-0 z-[56] flex items-center justify-center p-4'
        }
        role="presentation"
      >
        <InteractionUI
          className={cn(
            'shell-solid-surface pointer-events-auto relative z-[1] flex min-h-0 flex-col overflow-hidden rounded-xl',
            isFloating
              ? 'h-full w-full max-h-full'
              : 'w-full max-w-[420px] shadow-[0_8px_28px_rgba(0,0,0,0.18)]'
          )}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <div className="settings-panel-toolbar">
            <h2 className="settings-panel-toolbar-title">{title}</h2>
            <button
              type="button"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-gcal-muted transition-colors hover:bg-gcal-surface-2 hover:text-gcal-heading"
              onClick={onClose}
              onMouseDown={(event) => event.stopPropagation()}
              aria-label="닫기"
              title="닫기"
            >
              <CloseIcon size={20} />
            </button>
          </div>
          <p className="whitespace-pre-line px-6 py-5 text-sm leading-relaxed text-gcal-body">
            {message}
          </p>
          <div className="mt-auto flex flex-wrap justify-end gap-2 px-4 py-3">
            {source === 'startup' && updateAvailable ? (
              <button
                type="button"
                className="mr-auto rounded-full px-5 py-2 text-sm font-medium text-gcal-body transition-colors hover:bg-gcal-surface-2"
                onClick={() => {
                  if (result) persistSkippedUpdateNotice(result)
                  onClose()
                }}
              >
                이 버전은 알리지 않기
              </button>
            ) : null}
            {updateAvailable || (result && !result.ok) ? (
              <button
                type="button"
                className="rounded-full px-5 py-2 text-sm font-medium text-gcal-body transition-colors hover:bg-gcal-surface-2"
                onClick={onClose}
              >
                {result && !result.ok ? '닫기' : '나중에'}
              </button>
            ) : null}
            <button
              type="button"
              className="rounded-full bg-gcal-blue px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1765cc]"
              disabled={busy}
              onClick={() => {
                if (updateAvailable || (result && !result.ok)) {
                  void openRelease()
                  return
                }
                onClose()
              }}
            >
              {updateAvailable ? '다운로드' : result && !result.ok ? '릴리스 페이지 열기' : '확인'}
            </button>
          </div>
        </InteractionUI>
      </div>
    </div>
  )
}

export default UpdateCheckPanel
