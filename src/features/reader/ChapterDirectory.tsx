// SPDX-License-Identifier: AGPL-3.0-or-later

import { useLayoutEffect, useRef, useMemo, useState } from 'react'
import { Bookmark, ChevronLeft, History } from 'lucide-react'
import { InteractionHint } from '@/components/InteractionHint'
import type { Book } from '@/lib/books'
import type { ChapterRevision } from '@/lib/types'
import { useHold } from '@/lib/useHold'
import { useApp, useI18n } from '@/state'
import { versionLabels } from './TextTools'

function ChapterLink({ book, index, current, versions, open, show }: {
  book: Book; index: number; current?: number; versions: number; open: () => void; show: () => void
}) {
  const { t, chapterLabel } = useI18n()
  const { bookmarks } = useApp()
  const hold = useHold(open, show)
  return <div className="directory-row">
    <button className={'chapter-row hold-button' + (index === current ? ' current' : '')} {...hold}>
      <span>{chapterLabel(index)}　{book.chapters[index].title}</span>
      {bookmarks.some(b => b.book === book.id && b.chapter === index) && <Bookmark size={16} fill="currentColor" />}
    </button>
    {versions > 0 && <button className="text-action history-count" onClick={show} aria-label={t('历史版本')}>
      <History size={16} />{versions}
    </button>}
  </div>
}

export function ChapterDirectory({ book, current, close }: { book: Book; current?: number; close?: () => void }) {
  const { t, chapterLabel, language } = useI18n()
  const { read, prefs, edits } = useApp()
  const [selected, setSelected] = useState<number>()
  const [version, setVersion] = useState(0)
  const history = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (selected !== undefined) history.current?.scrollIntoView({ block: 'start' })
  }, [selected])
  const editsForBook = edits[book.id]?.versions
  const byChapter = useMemo(() => {
    const groups = new Map<number, ChapterRevision[]>()
    for (const item of book.revisions ?? []) {
      const list = groups.get(item.chapter_index) ?? []
      list.push(item)
      groups.set(item.chapter_index, list)
    }
    for (const item of editsForBook ?? []) {
      const original = book.chapters[item.chapter]
      if (!original) continue
      const list = groups.get(item.chapter) ?? []
      const title = [original.title, t(versionLabels[item.kind]), item.kind === 'translate' && item.detail].filter(Boolean).join(' · ')
      list.push({ chapter_index: item.chapter, saved_at: item.saved_at,
        chapter: { title, paragraphs: item.text.split('\n'), afterword: '' } })
      groups.set(item.chapter, list)
    }
    for (const list of groups.values()) list.sort((a, b) => a.saved_at - b.saved_at)
    return groups
  }, [book.revisions, book.chapters, editsForBook, t])
  const sections = new Map<number, string>()
  book.novel_info?.plan?.volumes.forEach((v, vi) => v.sections.forEach((s, si) => {
    sections.set(s.stories[0].chapters[0].chapter, t('第 {0} 卷', vi + 1) + ' · ' + t('第 {0} 节', si + 1) + '　' + s.title)
  }))
  if (selected !== undefined) {
    const versions = byChapter.get(selected) ?? []
    const old = versions[version]
    return <section className="draft-history" ref={history}>
      <button className="text-action" onClick={() => setSelected(undefined)}><ChevronLeft size={16} />{t('目录')}</button>
      <h3>{chapterLabel(selected)} · {t('历史版本')}</h3>
      {old ? <>
        <select aria-label={t('历史版本')} value={version} onChange={e => setVersion(Number(e.target.value))}>
          {versions.map((item, i) => <option value={i} key={i}>
            {t('第 {0} 版', i + 1)} · {new Date(item.saved_at).toLocaleString(language)}
          </option>)}
        </select>
        <h4>{old.chapter.title}</h4>
        <div className="old-text" key={version} style={{ fontFamily: 'var(--font-' + prefs.face + ')', fontSize: prefs.size, lineHeight: prefs.leading }}>
          {old.chapter.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
          {old.chapter.afterword && <p>{old.chapter.afterword}</p>}
        </div>
      </> : <p className="muted">{t('暂无历史版本')}</p>}
    </section>
  }
  return <section className="directory">
    <h3 className="text-sm muted pb-3">{t('目录')} · {t('共 {0} 章', book.chapters.length)}</h3>
    <InteractionHint className="muted text-xs mb-3">{t('长按章节查看历史版本')}</InteractionHint>
    {book.chapters.map((_, i) => <div key={i}>
      {sections.has(i + 1) && <h4 className="muted mt-6 text-sm">{sections.get(i + 1)}</h4>}
      <ChapterLink book={book} index={i} current={current} versions={byChapter.get(i)?.length ?? 0}
        open={() => { close?.(); read(book.id, i, 'top') }}
        show={() => { setSelected(i); setVersion((byChapter.get(i)?.length ?? 1) - 1) }} />
    </div>)}
  </section>
}
