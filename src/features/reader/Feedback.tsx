// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from 'react'
import { Gift, MessageSquareText, NotebookPen, PenLine, Send } from 'lucide-react'
import { InteractionHint } from '@/components/InteractionHint'
import { backend } from '@/lib/backend'
import { useApp, useI18n } from '@/state'

export type FeedbackKind = 'outline' | 'chapter'

export function Feedback({ kind, select, stopAudio }: {
  kind?: FeedbackKind; select: (kind?: FeedbackKind) => void; stopAudio: () => void
}) {
  const { t, diagnostic } = useI18n()
  const { route: { book, chapter }, prefs, generating, runTask,
    upsertBackendBook, setNotes, notify } = useApp()
  const [drafts, setDrafts] = useState({ chapter: '', outline: '' })
  const [error, setError] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const busy = !!generating[book.id]
  const outline = kind === 'outline'
  const PlanIcon = prefs.immersive ? Gift : NotebookPen
  const TextIcon = prefs.immersive ? MessageSquareText : PenLine
  function toggle(next: FeedbackKind) {
    select(kind === next ? undefined : next)
    setError('')
  }
  async function submit() {
    if (!kind || busy || !drafts[kind].trim()) return
    setError('')
    if (!outline) stopAudio()
    try {
      const updated = await runTask({ key: String(book.id), kind, title: book.title, bookId: book.id, chapter },
        channel => backend.feedback(book.id, chapter, kind, drafts[kind].trim(), channel))
      if (!updated) return
      upsertBackendBook(updated)
      if (!outline) {
        const text = updated.chapters[chapter].paragraphs.join('')
        setNotes(notes => notes.map(n => {
          if (n.book !== book.id || n.chapter !== chapter || !n.passage) return n
          const quote = n.passage.quote
          const start = text.indexOf(quote)
          if (start < 0) return { ...n, detached: true }
          return { ...n, detached: false, passage: { start, end: start + quote.length, quote } }
        }))
        if (form.current?.isConnected) {
          stopAudio()
          window.scrollTo(0, 0)
        }
      }
      setDrafts(prev => ({ ...prev, [kind]: '' }))
      select(undefined)
      notify(t(outline ? '后续大纲已更新' : '本章已重写'))
    } catch (e) {
      if (form.current?.isConnected) setError(diagnostic(String(e)))
      else notify(String(e))
    }
  }

  return <section className="reader-feedback">
    <div className="feedback-actions">
      {book.subscribed && !book.complete && <button disabled={busy} aria-expanded={outline} onClick={() => toggle('outline')}>
        <PlanIcon size={17} />{t('改大纲')}
      </button>}
      <button disabled={busy} aria-expanded={kind === 'chapter'} onClick={() => toggle('chapter')}>
        <TextIcon size={17} />{t('改本章')}
      </button>
    </div>
    {kind && <form ref={form} className="feedback-form" onSubmit={e => { e.preventDefault(); void submit() }}>
      <label>{t(outline ? '希望后续情节如何发展？' : '指出本章不喜欢的地方和修改建议')}
        <textarea autoFocus disabled={busy} rows={4} value={drafts[kind]} key={kind}
          onChange={e => setDrafts({ ...drafts, [kind]: e.target.value })} />
      </label>
      <InteractionHint className="muted text-sm mb-3">{outline
        ? t('只调整未写的情节，已写章节保持原样。打赏不涉及真实付款，API 可能计费。')
        : t('仅重写本章。旧稿可在目录中长按查看，随完整备份保存，单书导出不含旧稿。')}</InteractionHint>
      {error && <p role="alert" className="task-error">{error}</p>}
      <div className="flex gap-4 items-center justify-end">
        <button type="button" className="text-action" disabled={busy} onClick={() => select(undefined)}>{t('取消')}</button>
        <button type="submit" className="primary-btn" disabled={busy || !drafts[kind].trim()}>
          <Send size={15} />{error ? t('重试') : t(outline ? '发给主编模型' : '发给作者模型')}
        </button>
      </div>
    </form>}
  </section>
}
