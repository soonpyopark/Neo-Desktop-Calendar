import { useEffect, useState, type ReactElement } from 'react'
import type { AgentStatus } from '../../../shared/ipc'
import { useAppDialog } from './AppDialogProvider'

function ipcErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : fallback
  return raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function useAgentStatus(): AgentStatus | null {
  const [status, setStatus] = useState<AgentStatus | null>(null)
  useEffect(() => {
    const api = window.neoCalendar
    if (!api?.getAgentStatus) return
    let active = true
    const unsubscribe = api.onAgentStatusChanged?.(setStatus)
    void api.getAgentStatus().then((next) => {
      if (active) setStatus(next)
    }).catch(() => undefined)
    return () => { active = false; unsubscribe?.() }
  }, [])
  return status
}

export function agentStatusLabel(status: AgentStatus): string {
  if (!status.connected) return '서버 연결 끊김'
  return status.live ? '서버 연결됨 · 실시간' : '서버 응답 확인됨'
}

export function AgentModeSettings({ compact = false }: { compact?: boolean }): ReactElement | null {
  const status = useAgentStatus()
  const { confirm } = useAppDialog()
  const [mode, setMode] = useState<'local' | 'agent'>('local')
  const [address, setAddress] = useState('')
  const [tested, setTested] = useState<{ input: string; origin: string } | null>(null)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const origin = status?.origin ?? null
  const trustedCa = status?.trustedCa
  useEffect(() => {
    setMode(origin ? 'agent' : 'local')
    setAddress(origin ?? '')
    setTested(null)
    setExpanded(Boolean(origin))
  }, [origin])
  if (!status) return null

  const apply = async (): Promise<void> => {
    const api = window.neoCalendar
    const next = mode === 'agent' ? tested?.origin : null
    if (!api.setAgentOrigin || next === undefined || next === origin) return
    const ok = await confirm(
      next
        ? '서버에 연결하면 이 컴퓨터의 일정은 그대로 두고, Mac 서버 일정만 보여 줍니다. 달력과 열려 있는 편집 창이 다시 열리며 저장되지 않은 내용은 사라집니다.'
        : '이 컴퓨터에서 사용으로 바꾸면 다시 로컬 일정을 봅니다. 달력과 열려 있는 편집 창이 다시 열리며 저장되지 않은 내용은 사라집니다.',
      { confirmLabel: '전환' }
    )
    if (!ok) return
    setBusy(true)
    setMessage(null)
    try {
      await api.setAgentOrigin(next)
    } catch (error) {
      setMessage({ error: true, text: ipcErrorMessage(error, '사용 방식을 바꾸지 못했습니다.') })
    } finally {
      setBusy(false)
    }
  }
  const test = async (): Promise<void> => {
    const api = window.neoCalendar
    if (!api.testAgentConnection) return
    const input = address.trim()
    setBusy(true)
    setTested(null)
    setMessage(null)
    try {
      const { origin: checked } = await api.testAgentConnection(input)
      setTested({ input, origin: checked })
      setMessage({ error: false, text: '서버 연결이 확인되었습니다.' })
    } catch (error) {
      setMessage({ error: true, text: ipcErrorMessage(error, '서버에 연결할 수 없습니다.') })
    } finally {
      setBusy(false)
    }
  }
  const importCa = async (): Promise<void> => {
    const api = window.neoCalendar
    if (!api.importAgentTrustedCa) return
    setBusy(true)
    setMessage(null)
    try {
      const info = await api.importAgentTrustedCa()
      setTested(null)
      setMessage({
        error: false,
        text: info.present
          ? `앱에 CA를 넣었습니다${info.subject ? ` (${info.subject})` : ''}. 연결 테스트를 다시 하세요.`
          : 'CA를 등록하지 못했습니다.'
      })
    } catch (error) {
      setMessage({ error: true, text: ipcErrorMessage(error, 'CA를 넣지 못했습니다.') })
    } finally {
      setBusy(false)
    }
  }
  const clearCa = async (): Promise<void> => {
    const api = window.neoCalendar
    if (!api.clearAgentTrustedCa) return
    const ok = await confirm('앱에 넣어 둔 CA 인증서를 제거할까요?', {
      variant: 'danger',
      confirmLabel: '제거'
    })
    if (!ok) return
    setBusy(true)
    setMessage(null)
    try {
      await api.clearAgentTrustedCa()
      setTested(null)
      setMessage({ error: false, text: '앱 CA를 제거했습니다.' })
    } catch (error) {
      setMessage({ error: true, text: ipcErrorMessage(error, 'CA를 제거하지 못했습니다.') })
    } finally {
      setBusy(false)
    }
  }

  const body = (
    <div className="mt-3 space-y-3">
      <p className="text-gcal-muted">
        기본은 이 컴퓨터에서만 씁니다. Mac에서 HTTPS 서버를 켠 뒤, Chrome으로 쓰는 같은 주소에 Windows만 연결할 때 사용합니다.
      </p>
      <label className="flex items-center gap-2">
        <input type="radio" checked={mode === 'local'} disabled={busy}
          onChange={() => { setMode('local'); setMessage(null) }} />
        이 컴퓨터에서 사용
      </label>
      <label className="flex items-center gap-2">
        <input type="radio" checked={mode === 'agent'} disabled={busy}
          onChange={() => { setMode('agent'); setMessage(null) }} />
        서버에 연결 (에이전트 모드)
      </label>
      {mode === 'agent' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1">
              서버 주소
              <input type="url" className="mdc-login-input mt-1 w-full" value={address}
                placeholder="https://192.168.0.50:3012" disabled={busy}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') { event.preventDefault(); if (!busy && address.trim()) void test() }
                }}
                onChange={(event) => { setAddress(event.target.value); setTested(null); setMessage(null) }} />
            </label>
            <button
              type="button"
              className="settings-btn-secondary rounded-full px-4 py-2 text-sm font-medium disabled:opacity-60"
              disabled={busy || !address.trim()}
              onClick={() => void test()}
            >
              연결 테스트
            </button>
          </div>
          <div className="rounded-md border border-[var(--gcal-border)] bg-gcal-page/40 px-3 py-2 space-y-2">
            <p className="text-gcal-body">
              앱 CA:{' '}
              {trustedCa?.present
                ? <span className="break-all">{trustedCa.subject ?? '등록됨'}</span>
                : '없음 (Windows 루트 또는 아래 버튼으로 등록)'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="settings-btn-secondary rounded-full px-4 py-2 text-sm font-medium disabled:opacity-60"
                disabled={busy || !window.neoCalendar?.importAgentTrustedCa}
                onClick={() => void importCa()}
              >
                앱에 CA 넣기…
              </button>
              <button
                type="button"
                className="settings-btn-secondary rounded-full px-4 py-2 text-sm font-medium disabled:opacity-60"
                disabled={busy || !trustedCa?.present || !window.neoCalendar?.clearAgentTrustedCa}
                onClick={() => void clearCa()}
              >
                앱 CA 제거
              </button>
            </div>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-gcal-muted">
            <li>로컬 일정과 서버 일정은 서로 옮기지 않습니다. 전환해도 이 컴퓨터 데이터는 그대로입니다.</li>
            <li>회원·보안·서버·백업 관리는 Mac 앱 또는 Chrome에서 합니다. 이 모드에서는 숨깁니다.</li>
            <li>자체 서명 HTTPS면 Mac 설정 → 서버 관리에서 ca.crt를 내보낸 뒤, 「앱에 CA 넣기」로 등록하세요. 회사 PC처럼 Windows 루트 설치가 막혀도 에이전트 연결이 됩니다. (Chrome 경고는 별도로 루트 설치가 필요합니다.)</li>
            <li>서버 주소는 Mac 서버 관리에 나온 주소나, 추가 호스트로 넣은 DDNS/공인 IP를 쓰세요. SAN에 없는 주소는 연결 테스트가 실패합니다.</li>
            <li>확인 순서: CA 등록(필요 시) → 연결 테스트 → 적용 → 로그인.</li>
          </ul>
        </div>
      ) : null}
      {message ? (
        <p className={message.error ? 'text-red-600 dark:text-red-400' : undefined}
          role={message.error ? 'alert' : 'status'}>
          {message.text}
        </p>
      ) : null}
      <button
        type="button"
        className="settings-btn-primary rounded-full px-6 py-2.5 text-sm font-medium disabled:opacity-60"
        disabled={busy || (mode === 'agent'
          ? !tested || tested.input !== address.trim() || tested.origin === origin
          : !origin)}
        onClick={() => void apply()}
      >
        {busy ? '확인 중…' : '적용'}
      </button>
    </div>
  )

  return (
    <section className={compact ? 'mb-2 text-sm text-gcal-body' : 'mt-8 border-t border-[var(--gcal-border)] pt-6 text-sm text-gcal-body'}>
      {compact ? (
        <button type="button" className="settings-btn-secondary" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>
          고급 · 사용 방식: {origin ? '서버에 연결' : '이 컴퓨터에서 사용'}
        </button>
      ) : (
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 text-left"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <span>
            <span className="block text-[22px] font-normal text-gcal-heading">고급</span>
            <span className="mt-1 block text-gcal-muted">
              사용 방식: {origin ? '서버에 연결' : '이 컴퓨터에서 사용'}
            </span>
          </span>
          <span className="text-gcal-muted" aria-hidden="true">{expanded ? '▾' : '▸'}</span>
        </button>
      )}
      {origin ? (
        <p className="mt-2 break-all text-gcal-muted" role="status">{agentStatusLabel(status)} · {origin}</p>
      ) : null}
      {expanded ? body : null}
    </section>
  )
}
