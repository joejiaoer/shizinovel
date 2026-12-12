// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Languages, Plus, Regex, Sparkles, Trash2 } from 'lucide-react'
import { backend } from '@/lib/backend'
import { useApp, useI18n } from '@/state'
import type { ReplacementRule, TextVersion } from '@/lib/types'
import { InteractionHint } from '@/components/InteractionHint'
import { OpenTasks } from '@/components/ui'

const cards = [
  ['regex', '正则', Regex], ['polish', '润色', Sparkles], ['translate', '翻译', Languages],
] as const
export const versionLabels = { regex: '正则', polish: '润色', translate: '翻译' }
function emptyRule(): ReplacementRule {
  return { id: crypto.randomUUID(), enabled: true, pattern: '', replacement: '' }
}

export function TextTools({ text }: { text: string }) {
  const { route: { book, chapter }, edits, updateEdits, generating, runTask, notify } = useApp()
  const { t, language } = useI18n()
  const current = edits[book.id]
  const versions = current?.versions.filter(v => v.chapter === chapter) ?? []
  const [mode, select] = useState<TextVersion['kind']>('polish')
  const [sourceId, setSource] = useState('')
  const [viewId, view] = useState('')
  const [advice, setAdvice] = useState('')
  const [target, setTarget] = useState('')
  const [rules, setRules] = useState(() => current?.rules.length ? current.rules : [emptyRule()])
  const [preview, setPreview] = useState<string>()
  const [checking, check] = useState(false)
  const [error, setError] = useState('')
  const worker = useRef<Worker | null>(null)
  const source = versions.find(v => v.id === sourceId)?.text ?? text
  const shown = versions.find(v => v.id === viewId) ?? versions[versions.length - 1]
  const key = 'text-' + book.id + '-' + chapter
  const busy = generating[key]
  const detail = (mode === 'translate' ? target : advice).trim()
  useEffect(() => () => { worker.current?.terminate(); worker.current = null }, [])

  function saveVersion(result: string, note: string) {
    const version = { id: crypto.randomUUID(), chapter, saved_at: Date.now(), kind: mode, detail: note, text: result }
    if (!updateEdits(book.id, old => ({ ...old, versions: [...old.versions, version] }))) return
    view('')
    setPreview(undefined)
    notify(t('已保存到历史版本'))
  }
  async function generate() {
    if (mode === 'regex' || busy) return
    setError('')
    try {
      const result = await runTask({ key, kind: mode, bookId: book.id, title: book.title, chapter },
        channel => backend.translateOrPolish(source, mode, detail, channel))
      if (result) saveVersion(result, detail)
    } catch (e) {
      setError(String(e))
    }
  }
  function change(next: ReplacementRule[]) {
    setRules(next)
    setPreview(undefined)
    setError('')
  }
  function move(i: number, to: number) {
    const next = [...rules]
    next.splice(to, 0, ...next.splice(i, 1))
    change(next)
  }
  function storeRules() {
    updateEdits(book.id, old => ({ ...old, rules }))
  }
  function replace() {
    setError('')
    setPreview(undefined)
    const job = new Worker(new URL('../../lib/replace.worker.ts', import.meta.url), { type: 'module' })
    worker.current = job
    check(true)
    function finish(message: string, output?: string) {
      if (worker.current !== job) return
      window.clearTimeout(timer)
      job.terminate()
      worker.current = null
      check(false)
      setError(message)
      setPreview(output)
    }
    const timer = window.setTimeout(() => finish(t('正则执行超时，请简化表达式。')), 3000)
    job.onmessage = ({ data }) => finish(data.error || '', data.text)
    job.onerror = e => finish(e.message || t('正则执行失败'))
    job.postMessage({ text: source, rules })
  }

  function label(v: TextVersion, index: number) {
    return [t('第 {0} 版', index + 1), t(versionLabels[v.kind]), v.kind === 'translate' && v.detail,
      new Date(v.saved_at).toLocaleString(language)].filter(Boolean).join(' · ')
  }

  return <section className="text-tools grid gap-4">
    <h2 className="modal-title">{t('翻译与润色')}</h2>
    <div className="grid grid-cols-3 gap-2">
      {cards.map(([kind, name, Icon]) => <button key={kind} className="edit-card" aria-pressed={mode === kind}
        disabled={checking} onClick={() => { select(kind); setError(''); setPreview(undefined) }}>
        <Icon size={21} />{t(name)}
      </button>)}
    </div>
    <label>{t('处理内容')}
      <select value={sourceId} disabled={checking} onChange={e => { setSource(e.target.value); setPreview(undefined) }}>
        <option value="">{t('本章原文')}</option>
        {versions.map((v, i) => <option key={v.id} value={v.id}>{label(v, i)}</option>)}
      </select>
    </label>
    {mode === 'regex' ? <fieldset disabled={checking} className="grid gap-3 min-w-0">
      <p className="muted text-xs leading-5">{t('按顺序替换所有匹配项。支持 /表达式/i 和 $1 分组引用，替换为空即删除。')}</p>
      {rules.map((rule, i) => {
        const patch = (part: Partial<ReplacementRule>) => change(rules.map(r => r === rule ? { ...r, ...part } : r))
        return <div className="edit-rule grid gap-2" key={rule.id}>
          <div className="flex items-center">
            <label className="mr-auto"><input type="checkbox" checked={rule.enabled} onChange={() => patch({ enabled: !rule.enabled })} /> {t('规则 {0}', i + 1)}</label>
            <button className="icon-btn" disabled={!i} aria-label={t('上移')} onClick={() => move(i, i - 1)}><ArrowUp size={15} /></button>
            <button className="icon-btn" disabled={i === rules.length - 1} aria-label={t('下移')} onClick={() => move(i, i + 1)}><ArrowDown size={15} /></button>
            <button className="icon-btn" aria-label={t('删除')} onClick={() => change(rules.filter(r => r !== rule))}><Trash2 size={15} /></button>
          </div>
          <input type="text" placeholder={t('查找表达式')} aria-label={t('查找表达式')} value={rule.pattern} onChange={e => patch({ pattern: e.target.value })} />
          <textarea rows={2} placeholder={t('替换为')} aria-label={t('替换为')} value={rule.replacement} onChange={e => patch({ replacement: e.target.value })} />
        </div>
      })}
      <div className="flex items-center justify-between">
        <button className="text-action" onClick={() => change([...rules, emptyRule()])}><Plus size={15} />{t('添加规则')}</button>
        <button className="text-action" onClick={() => { storeRules(); notify(t('已保存')) }}>{t('保存本书规则')}</button>
      </div>
      <button className="primary-btn" disabled={!rules.some(r => r.enabled && r.pattern)} onClick={replace}>{t('预览替换')}</button>
      {preview !== undefined && (preview === source ? <p className="muted">{t('正文无变化')}</p> : <>
        <div className="edit-output">{preview}</div>
        <button className="outline-btn" disabled={!preview.trim()} onClick={() => {
          storeRules()
          saveVersion(preview, rules.filter(r => r.enabled && r.pattern).map(r => r.pattern + ' → ' + r.replacement).join('\n'))
        }}>{t('保存为新版本')}</button>
      </>)}
    </fieldset> : <>
      {mode === 'polish' ? <label>{t('修改意见')}
        <textarea rows={4} value={advice} onChange={e => setAdvice(e.target.value)}
          placeholder={t('例如，精简对话，保留人物口吻。留空使用默认润色。')} /></label>
        : <label>{t('目标语言')}<input type="text" value={target} onChange={e => setTarget(e.target.value)}
          placeholder={t('输入任意语言，如西班牙语、冰岛语')} /></label>}
      <button className="primary-btn" disabled={!!busy || (mode === 'translate' && !detail)} onClick={() => void generate()}>
        {t(mode === 'translate' ? '开始翻译' : '开始润色')}
      </button>
      <InteractionHint className="muted text-xs">{t('处理整章并保存新版本，原文保持不变。')}</InteractionHint>
    </>}
    {busy && <p role="status">{busy} <OpenTasks /></p>}
    {error && <p role="alert" className="task-error">{error}</p>}
    {shown && <div className="grid gap-2 min-w-0">
      <label>{t('历史版本')}
        <select value={shown.id} onChange={e => view(e.target.value)}>
          {versions.map((v, i) => <option key={v.id} value={v.id}>{label(v, i)}</option>).reverse()}
        </select>
      </label>
      {shown.detail && <p className="muted whitespace-pre-wrap text-xs">{shown.detail}</p>}
      <div key={shown.id} className="edit-output">{shown.text}</div>
    </div>}
  </section>
}
