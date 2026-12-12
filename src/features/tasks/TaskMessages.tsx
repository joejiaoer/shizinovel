// SPDX-License-Identifier: AGPL-3.0-or-later

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDown, ChevronDown, Copy } from 'lucide-react'
import type { TaskTrace } from '@/lib/taskTrace'
import { useApp, useI18n } from '@/state'
import { ROLE_META } from '@/lib/types'

const views = { text: '模型输出', body: '请求原文', raw: '响应原文' } as const
type View = keyof typeof views

export function TaskMessages({ trace, finished }: { trace: TaskTrace; finished?: number }) {
  const { t, number } = useI18n()
  const { notify } = useApp()
  const calls = useSyncExternalStore(trace.subscribe, trace.snapshot)
  const [selected, select] = useState<number>()
  const [view, setView] = useState<View>()
  const [pausedAt, pause] = useState<number>()
  const box = useRef<HTMLPreElement>(null)
  const latest = calls[calls.length - 1]
  const current = calls.find(item => item.index === (pausedAt ?? selected)) ?? latest
  const paused = pausedAt != null && current?.index === pausedAt
  const live = !finished && current === latest
  const media = current?.role === 'image' || current?.role === 'tts'
  const tab = view ?? ((current?.status ?? 0) >= 400 ? 'raw' : media ? 'body' : 'text')
  const value = current?.[tab]
  const follow = live && tab !== 'body'

  useLayoutEffect(() => {
    const el = box.current
    if (el && follow && !paused) el.scrollTop = el.scrollHeight
  }, [follow, paused, value])

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      notify(t('已复制'))
    } catch {
      notify(t('请选中文本后手动复制'))
    }
  }

  if (!current) return <p className="task-wire-empty">{t(finished ? '没有报文记录' : '等待发送请求…')}</p>
  const label = (item: typeof current) => {
    const role = ROLE_META.find(r => r.key === item.role)
    return ['#' + item.index, role ? t(role.label) : item.role, item.model].filter(Boolean).join(' · ')
  }
  return <section className="task-wire" aria-label={t('模型报文')}>
    <div className="wire-head">
      <label className="wire-round">
        <select value={current.index} aria-label={t('模型报文')} title={label(current)}
          onChange={e => {
            const index = Number(e.target.value)
            select(index === latest.index ? undefined : index)
            pause(undefined)
          }}>
          {calls.map(item => <option key={item.index} value={item.index}>{label(item)}</option>)}
        </select>
        <ChevronDown size={15} />
      </label>
      {current.status != null && <small className={current.status >= 400 ? 'wire-error' : ''}>HTTP {current.status}</small>}
      {live && <span className="wire-live">{t('进行中')}</span>}
    </div>
    <div className="wire-tools">
      {(Object.keys(views) as View[]).map(key => !(media && key === 'text') &&
        <button key={key} aria-pressed={key === tab} onClick={() => {
          setView(key)
          if (paused && !live) select(current.index)
          pause(undefined)
        }}>{t(views[key])}</button>)}
      <div className="wire-actions">
        {paused && !finished && <button aria-label={t('跟随最新输出')} title={t('跟随最新输出')} onClick={() => pause(undefined)}><ArrowDown size={16} /></button>}
        <button aria-label={t('复制')} title={t('复制')} disabled={!value} onClick={copy}><Copy size={15} /></button>
      </div>
    </div>
    <pre key={current.index + tab} ref={box} tabIndex={0} aria-label={t(views[tab])}
      className={tab === 'text' ? 'wire-text' : ''} onScroll={e => {
        const el = e.currentTarget
        if (follow) pause(el.scrollHeight - el.scrollTop - el.clientHeight > 16 ? current.index : undefined)
      }}>{value || <span className="muted">{current.mediaBytes != null
        ? t('媒体响应共 {0} 字节，已省略二进制内容。', number(current.mediaBytes))
        : t(live ? '等待响应…' : '暂无文本内容')}</span>}</pre>
    {(current.clipped || calls[0].index > 1) && <p className="muted">{t('报文较长，部分内容或早期请求已省略。')}</p>}
  </section>
}
