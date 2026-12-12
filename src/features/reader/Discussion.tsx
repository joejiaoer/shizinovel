// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import { useState } from 'react'
import { Check, Heart, Highlighter, Loader2, MessageCircle, Sparkles, ThumbsUp, Trash2 } from 'lucide-react'
import { backend, isTauriRuntime } from '@/lib/backend'
import { useI18n, useApp, type Note, type Passage } from '@/state'
import type { BookComment } from '@/lib/types'
import { Avatar, OpenTasks } from '@/components/ui'

export type Comment = Note & { replyTo?: string; reader?: { name: string; avatar: BookComment['author_avatar']; likes: number } }

const same = (a: Passage | undefined, b: Passage) => a?.start === b.start && a.end === b.end

export function useDiscussion() {
  const { t } = useI18n()
  const { route: { book, chapter }, prefs, notes, setNotes, removeNote, notify, changeComment, profile } = useApp()
  // 重写后找不到原句时，保留个人中心的摘录，发言仍能作为章评查看。
  const entries: Comment[] = notes.filter(n => n.book === book.id && n.chapter === chapter && (!n.detached || n.text))
    .map(n => n.detached ? { ...n, passage: undefined } : n)
  const existingIds = new Set(entries.map((e) => e.id))

  const showReaders = !prefs.immersive || book.comments_enabled
  for (const bc of book.comments ?? []) {
    if (!showReaders && !bc.is_user) continue
    if (bc.chapter_index !== chapter || existingIds.has(bc.id)) continue
    entries.push({
      id: bc.id,
      book: book.id,
      chapter,
      text: bc.text,
      time: bc.timestamp,
      replyTo: bc.reply_to ?? undefined,
      passage:
        bc.quote && bc.start !== undefined && bc.start !== null && bc.end !== undefined && bc.end !== null
          ? { start: bc.start, end: bc.end, quote: bc.quote }
          : undefined,
      reader: bc.is_user ? undefined : { name: bc.author_name, avatar: bc.author_avatar, likes: bc.likes },
    })
  }

  const lines = entries.filter((m) => m.passage)
  const comments = entries.filter((m) => !m.passage)

  function post(text: string, passage?: Passage) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const now = Date.now()
    const item: Note = { id, book: book.id, chapter, text, passage, time: now }
    setNotes((prev) => [item, ...prev])

    if (text) {
      const nextComment: BookComment = {
        id,
        book_id: book.id,
        chapter_index: chapter,
        author_name: profile.name,
        author_avatar: profile.avatar,
        text,
        quote: passage?.quote ?? null,
        start: passage?.start ?? null,
        end: passage?.end ?? null,
        likes: 0,
        is_user: true,
        timestamp: now,
      }
      changeComment(book.id, id, nextComment)
    }

    notify(text ? t('评论已发布') : t('已保存划线'))
  }

  function findHighlight(passage: Passage) {
    return lines.find((m) => same(m.passage, passage) && !m.text)
  }
  function highlight(passage: Passage) {
    const found = findHighlight(passage)
    if (found) return notify(t('这段文字已经划线'))
    post('', passage)
  }
  function toggleHighlight(passage: Passage) {
    const found = findHighlight(passage)
    if (found) removeNote(found.id)
    else highlight(passage)
  }
  return { lines, comments, post, highlight, toggleHighlight, findHighlight }
}

type Discussion = ReturnType<typeof useDiscussion>

function Composer({ placeholder, onSend }: { placeholder: string; onSend: (text: string) => void }) {
  const { t } = useI18n()
  const [draft, setDraft] = useState('')
  function submit() {
    if (!draft.trim()) return
    onSend(draft.trim())
    setDraft('')
  }
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <textarea aria-label={placeholder} rows={3} maxLength={500} placeholder={placeholder} value={draft}
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit()
        }} />
      <div className="flex justify-end items-center gap-4">
        <span className="text-xs muted">{draft.length} / 500</span>
        <button type="submit" className="primary-btn" disabled={!draft.trim()}>{t('发布评论')}</button>
      </div>
    </form>
  )
}

function Comments({ items }: { items: Comment[] }) {
  const { t, timeAgo } = useI18n()
  const { profile, prefs, likes, toggleLike, removeNote, changeComment } = useApp()
  const [deleting, setDeleting] = useState('')
  const parents = new Map(items.filter(entry => !entry.replyTo).map(entry => [entry.id, entry]))
  const replies = new Map<string, Comment[]>()
  for (const entry of items) {
    if (!entry.replyTo || !parents.has(entry.replyTo)) continue
    const thread = replies.get(entry.replyTo) ?? []
    thread.push(entry)
    replies.set(entry.replyTo, thread)
  }
  const ordered = items.flatMap(entry => entry.replyTo && parents.has(entry.replyTo)
    ? [] : [entry, ...(replies.get(entry.id) ?? [])])
  return (
    <div className="comments-feed">
      {ordered.map((entry) => {
        const parent = entry.replyTo ? parents.get(entry.replyTo) : undefined
        const liked = likes.includes(entry.id)
        const person = entry.reader ?? profile
        const confirming = deleting === entry.id
        const report = entry.reader && prefs.immersive
        const confirmLabel = entry.reader ? (report ? '确定举报' : '确定删除') : '确认删除'
        function handleRemove() {
          if (!confirming) return setDeleting(entry.id)
          setDeleting('')
          if (entry.reader) changeComment(entry.book, entry.id, null)
          else removeNote(entry.id)
        }
        return (
          <div className={parent ? 'comment comment-reply' : 'comment'} key={entry.id} id={`note-${entry.id}`}>
            <Avatar id={person.avatar} size={37} />
            <div className="flex-1 min-w-0">
              <div className="comment-byline">
                <strong>{person.name}</strong><span>{timeAgo(entry.time)}</span>
              </div>
              <p className="user-text">{parent && <span className="muted">@{parent.reader?.name ?? profile.name} </span>}{entry.text}</p>
              <div className="comment-buttons">
                <button onClick={() => toggleLike(entry.id)} aria-label={t('点赞评论')} aria-pressed={liked}>
                  <ThumbsUp size={15} fill={liked ? 'currentColor' : 'none'} />{(entry.reader?.likes ?? 0) + Number(liked) || t('赞')}
                </button>
                <button className={confirming ? 'delete-comment' : undefined} onClick={handleRemove}
                  aria-label={!entry.reader && !confirming ? t('删除评论') : undefined}>
                  {!entry.reader && !confirming && <Trash2 size={15} />}
                  {t(confirming ? confirmLabel : report ? '举报' : '删除')}
                </button>
                {confirming && <button onClick={() => setDeleting('')}>{t('取消')}</button>}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function AuthorNote() {
  const { t, authorLabel } = useI18n()
  const { route: { book, chapter }, likes, toggleLike } = useApp()
  const section = book.chapters[chapter]
  if (!section?.afterword) return null
  const id = `author-${book.id}-${chapter}`
  const liked = likes.includes(id)
  return (
    <section className="author-note">
      <div className="flex items-center gap-3">
        <Avatar id={book.avatar} size={42} />
        <h2>{authorLabel(book.author)}<span>{t('作者说')}</span></h2>
        <button className="appreciate" aria-label={t('点赞作者说')} aria-pressed={liked} onClick={() => toggleLike(id)}>
          <Heart size={17} fill={liked ? 'currentColor' : 'none'} />{Number(liked)}
        </button>
      </div>
      <p>{section.afterword}</p>
    </section>
  )
}

export function ChapterComments({ discussion }: { discussion: Discussion }) {
  const { t } = useI18n()
  const { route: { book, chapter }, generating, runTask, mergeGeneratedComments, notify } = useApp()
  const key = `comments-${book.id}-${chapter}`
  const busy = !!generating[key]

  async function handleAiReaders() {
    if (!book.comments_enabled || busy) return
    try {
      const added = await runTask({ key, kind: 'comments', title: book.title, bookId: book.id, chapter },
        channel => backend.generateChapterComments(book.id, chapter, channel))
      if (!added?.length) return
      mergeGeneratedComments(book.id, added)
      notify(t('网友模型已生成 {0} 条段评与章评', added.length))
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <section className="chapter-comments" id="comments">
      <div className="flex items-center justify-between gap-3">
        <h2>{t('章节评论')}<span>{discussion.comments.length}</span></h2>
        {book.comments_enabled && isTauriRuntime() && (
          <button
            type="button"
            className="outline-btn"
            style={{ minHeight: 34, fontSize: 13, paddingInline: 14 }}
            disabled={busy}
            onClick={() => void handleAiReaders()}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {t('AI 网友评一评')}
          </button>
        )}
      </div>
      {busy && <p className="text-sm muted mt-3" role="status">{generating[key]} <OpenTasks /></p>}
      <Composer onSend={discussion.post} placeholder={t('写下你的章节评论…')} />
      {!discussion.comments.length && <p className="muted py-8 text-center text-sm">{t('暂时还没有评论，来聊聊这一章吧。')}</p>}
      <Comments items={discussion.comments} />
    </section>
  )
}

export function Thread({ passage, discussion }: { passage: Passage; discussion: Discussion }) {
  const { t } = useI18n()
  const thread = discussion.lines.filter((line) => same(line.passage, passage) && line.text)
  const saved = !!discussion.findHighlight(passage)
  return (
    <div className="thread">
      <h2 className="modal-title">{t('划线评论')}</h2>
      <blockquote>{passage.quote}</blockquote>
      <button aria-pressed={saved} className="text-action" onClick={() => discussion.toggleHighlight(passage)}>
        {saved ? <Check size={15} /> : <Highlighter size={15} />}{saved ? t('取消划线') : t('保存划线')}
      </button>
      <Composer placeholder={t('写下你的划线评论…')} onSend={(text) => discussion.post(text, passage)} />
      {thread.length ? <Comments items={thread} /> : <p className="muted py-9 text-center text-sm">{t('还没有人评论这段文字')}</p>}
    </div>
  )
}

export function Lines({ lines, open }: { lines: Comment[]; open: (passage: Passage) => void }) {
  const { t } = useI18n()
  const { profile } = useApp()
  return (
    <div className="line-feed">
      <h2 className="modal-title">{t('本章划线')}</h2>
      <p className="muted text-sm leading-6 mt-3">{t('选中正文里的文字，就可以划线或发表划线评论。')}</p>
      {lines.filter(line => !line.replyTo || !lines.some(root => root.id === line.replyTo)).map((line) => (
        <button className="line-item" key={line.id} onClick={() => open(line.passage!)}>
          <span className="line-clamp-3">{line.passage!.quote}</span>
          {line.text ? <span className="user-text line-clamp-2"><MessageCircle size={14} />{line.reader?.name ?? profile.name}：{line.text}</span>
            : <span className="user-text"><Highlighter size={14} />{t('我的划线')}</span>}
        </button>
      ))}
    </div>
  )
}
