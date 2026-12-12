// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from 'react'
import { ChevronRight, Trash2, Upload } from 'lucide-react'
import { useApp, useI18n } from '@/state'
import { parseWorldBook, type WorldBook } from '@/lib/worldBooks'

export function ImportWorldBook({ onImport }: { onImport?: (id: string) => void }) {
  const { aiSettings, setAiSettings } = useApp()
  const { t } = useI18n()
  const books = aiSettings.world_books ?? []
  const file = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<WorldBook | null>(null)
  const [busy, setBusy] = useState(false)

  async function load(input: File) {
    setError('')
    setBusy(true)
    try {
      const book = parseWorldBook(await input.text(), input.name)
      const old = books.find(b => b.name === book.name)
      if (old) setPending({ ...book, id: old.id, enabled: old.enabled })
      else {
        setAiSettings(s => ({ ...s, world_books: [...(s.world_books ?? []), book] }))
        onImport?.(book.id)
      }
    } catch {
      setError(t('无法导入，请选择包含有效条目的酒馆世界书 JSON 文件。'))
    } finally {
      setBusy(false)
    }
  }

  return <>
    <input hidden ref={file} type="file" accept=".json,application/json" onChange={e => {
      const input = e.target.files?.[0]
      e.target.value = ''
      if (input) void load(input)
    }} />
    <button className="text-action text-sm justify-self-start" disabled={busy || !!pending} onClick={() => file.current?.click()}>
      <Upload size={16} />{t('导入世界书 JSON')}
    </button>
    {error && <p role="alert" className="task-error">{error}</p>}
    {pending && <div className="prompt-block grid gap-3 text-sm">
      <p>{t('已存在《{0}》。替换将更新所有关联作品使用的条目。', pending.name)}</p>
      <div className="flex gap-4">
        <button className="text-action" onClick={() => setPending(null)}>{t('取消')}</button>
        <button className="text-action" onClick={() => {
          const current = books.find(b => b.id === pending.id)
          if (current) {
            setAiSettings(s => ({ ...s, world_books: s.world_books.map(b => b.id === pending.id ? { ...pending, enabled: b.enabled } : b) }))
            if (current.enabled) onImport?.(pending.id)
          }
          setPending(null)
        }}>{t('确认替换')}</button>
      </div>
    </div>}
  </>
}

export function WorldBookManager() {
  const { aiSettings, setAiSettings } = useApp()
  const { t } = useI18n()
  const books = aiSettings.world_books ?? []
  const [removing, setRemoving] = useState('')
  function update(book: WorldBook) {
    setAiSettings(s => ({ ...s, world_books: s.world_books.map(b => b.id === book.id ? book : b) }))
  }
  return <div className="grid gap-4 min-w-0 [overflow-wrap:anywhere]">
    <div>
      <h2>{t('世界书管理')}</h2>
      <p className="muted text-sm leading-6">{t('在书城「同人」分类选择世界书。只有作家在试读、续写和改写时会收到常驻或关键词命中的条目。')}</p>
    </div>
    <ImportWorldBook />
    {!books.length && <p className="muted text-sm">{t('尚未导入世界书')}</p>}
    {books.map(book => <div className="prompt-block grid gap-3" key={book.id}>
      <div className="flex items-center gap-3 flex-wrap">
        <strong className="flex-1">{book.name}</strong>
        <label className="flex gap-2 items-center text-sm">
          <input type="checkbox" checked={book.enabled}
            onChange={() => update({ ...book, enabled: !book.enabled })} />{t('启用')}
        </label>
        <button className="icon-btn" aria-label={t('删除') + ' ' + book.name}
          onClick={() => setRemoving(book.id)}><Trash2 size={16} /></button>
      </div>
      {removing === book.id && <div className="flex items-center gap-3 flex-wrap text-sm">
        {t('删除后，关联作品将停止使用此世界书。')}
        <button className="text-action" onClick={() => setRemoving('')}>{t('取消')}</button>
        <button className="text-action" onClick={() => {
          setAiSettings(s => ({ ...s, world_books: s.world_books.filter(b => b.id !== book.id) }))
          setRemoving('')
        }}>{t('确认删除')}</button>
      </div>}
      <details className="text-sm">
        <summary className="flex items-center gap-1 cursor-pointer text-action">
          <ChevronRight size={15} />{t('已启用 {0} / {1} 条', book.entries.filter(e => e.enabled).length, book.entries.length)}
        </summary>
        <div className="grid gap-3 mt-3 max-h-96 overflow-auto">
          {book.entries.map((entry, i) => <div key={i} className="grid gap-1">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={entry.enabled} onChange={() => update({
                ...book, entries: book.entries.map((e, k) => k === i ? { ...e, enabled: !e.enabled } : e),
              })} />{entry.name}
            </label>
            <small className="muted">{entry.constant ? t('常驻') : entry.keys.join(' · ') || t('无关键词')}</small>
            <p className="whitespace-pre-wrap leading-6">{entry.content}</p>
          </div>)}
        </div>
      </details>
    </div>)}
  </div>
}
