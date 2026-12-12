// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, ChevronRight, Download, ImagePlus, Loader2, Moon, Plus, Star, Sun, X } from 'lucide-react'
import { motion } from 'motion/react'
import { backend, isTauriRuntime } from '@/lib/backend'
import { avatarPath, resolveAvatar, type AvatarValue } from '@/lib/avatar'
import { presetBooks, sameBook, type Book } from '@/lib/books'
import { coverTile } from '@/lib/coverTiles'
import { coverOrnaments, coverTag } from '@/lib/coverOrnaments'
import { useI18n, useApp } from '@/state'
import { BookCast } from '@/features/shelf/BookCast'
import { ChapterDirectory } from '@/features/reader/ChapterDirectory'
import { cn } from '@/lib/cn'
import { CoverTitle } from './CoverTitle'

export function Brand() {
  const { t } = useI18n()
  const { navigate } = useApp()
  return (
    <button className="brand" onClick={() => navigate('home')} aria-label={t('柿子小说首页')}>
      <img src="/persimmon.svg" alt="" width="42" height="42" />
      <span>{t('柿子小说')}</span>
    </button>
  )
}

export function Avatar({ id, size = 38 }: { id: AvatarValue; size?: number }) {
  const { formula, ink, background } = resolveAvatar(id)
  return <svg className="avatar" width={size} viewBox="-50 -50 100 100" aria-hidden="true"
    style={{ backgroundColor: background }}>
    <path d={avatarPath(formula)} fill={ink} fillRule="evenodd" />
  </svg>
}

export function ThemeToggle() {
  const { t } = useI18n()
  const { prefs, updatePrefs } = useApp()
  const name = prefs.dark ? t('切换至日间模式') : t('切换至夜间模式')
  return (
    <button className="icon-btn theme-switch" aria-label={name} title={name} onClick={() => updatePrefs({ dark: !prefs.dark })}>
      {prefs.dark ? <Sun size={22} /> : <Moon size={22} />}
    </button>
  )
}

export function Modal({ title, onClose, children, className, drawer = false }: {
  title: string
  onClose: () => void
  children: ReactNode
  className?: string
  drawer?: boolean
}) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const latestClose = useRef(onClose)
  latestClose.current = onClose
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const oldOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const el = box.current!
    ;(el.querySelector<HTMLElement>('[data-focus]') ?? el).focus({ preventScroll: true })
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') latestClose.current()
      if (event.key !== 'Tab') return
      const items = Array.from(el.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea, [tabindex="0"]'))
      if (!items.length) return
      if (event.shiftKey && (document.activeElement === items[0] || document.activeElement === el)) {
        items[items.length - 1].focus()
        event.preventDefault()
      } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
        items[0].focus()
        event.preventDefault()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = oldOverflow
      document.removeEventListener('keydown', onKey)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  return createPortal(
    <motion.div className={cn('modal-shade', drawer && 'drawer-shade')} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      transition={{ duration: 0.17 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <motion.div className={cn('modal-box', drawer && 'drawer', className)} role="dialog" aria-modal="true"
        aria-label={title} tabIndex={-1} ref={box} initial={drawer ? { x: 60 } : { scale: 0.97, y: 10 }}
        animate={{ scale: 1, x: 0, y: 0 }} transition={{ type: 'spring', stiffness: 390, damping: 32 }}>
        <button aria-label={t('关闭窗口')} className="icon-btn modal-close" onClick={onClose}><X size={20} /></button>
        {children}
      </motion.div>
    </motion.div>, document.body,
  )
}

export function Confirm({ title, text, accept, cancel, label }: {
  title: string; text: string; accept: () => void; cancel: () => void; label?: string
}) {
  const { t } = useI18n()
  return (
    <Modal title={title} onClose={cancel} className="confirm-modal">
      <h2 className="modal-title">{title}</h2>
      <p className="text-[15px] leading-7 muted mt-3">{text}</p>
      <div className="mt-7 flex justify-end gap-3">
        <button className="outline-btn" onClick={cancel}>{t('取消')}</button>
        <button className="primary-btn" onClick={accept}>{label ?? t('确认')}</button>
      </div>
    </Modal>
  )
}

export function Empty({ label, action, onClick }: { label: string; action?: string; onClick?: () => void }) {
  const { t } = useI18n()
  const { navigate } = useApp()
  return (
    <div className="empty-state">
      <BookOpen size={40} strokeWidth={1.25} />
      <p>{label}</p>
      <button className="outline-btn" onClick={onClick ?? (() => navigate('store'))}>{action ?? t('去书城看看')}<ChevronRight size={16} /></button>
    </div>
  )
}

export function TileBackground({ tile, banner = false, children }: {
  tile: ReturnType<typeof coverTile>; banner?: boolean; children?: ReactNode
}) {
  const id = useId()
  const height = 32 * tile.columns
  const width = banner ? 6 * height : 24 * tile.columns
  return <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <pattern id={id} patternUnits="userSpaceOnUse" width="24" height="24" y={(height % 24) / 2}>
        <g transform={`rotate(${tile.rotation} 12 12)`}>
          <path fill={tile.paper} d={tile.shape} fillRule="evenodd" />
          {tile.detail && <path fill={tile.accent} d={tile.detail} />}
        </g>
      </pattern>
    </defs>
    <rect width={width} height={height} fill={tile.ground} />
    <rect width={width} height={height} fill={`url(#${id})`} />
    {children}
  </svg>
}

function useCoverArt(book: Book) {
  const preset = presetBooks.find(p => p.title === book.title && p.author === book.author)
  const tile = coverTile(book.title, book.author, preset ? preset.id - 1 : undefined)
  const showText = book.source !== 'preset' && book.source !== 'idea'
  const tag = tile.sampleTag && !book.novel_info?.tags?.length && preset?.genre === book.genre
    ? tile.sampleTag : coverTag(tile.seed, book.genre, book.novel_info?.tags)
  const layout = showText ? tile.titleStyle : 'plain'
  const ornaments = useMemo(() => coverOrnaments(tag, layout, tile.ink, tile.spot), [tag, layout, tile.ink, tile.spot])
  return { tile, tag, showText, layout, ornaments }
}

export function ReadingMark({ book }: { book: Book }) {
  const { layout, ornaments } = useCoverArt(book)
  const paired = layout === 'band' || layout === 'center'
  const mask = `url("${ornaments[0].href}")`
  return <span className={cn('reading-mark', paired && 'paired')} aria-hidden="true">
    <span style={{ maskImage: mask, WebkitMaskImage: mask }} />
    {paired && <span style={{ maskImage: mask, WebkitMaskImage: mask }} />}
  </span>
}

export function Cover({ book, className }: { book: Book; className?: string }) {
  const { t, authorLabel } = useI18n()
  const { tile, tag, showText, ornaments } = useCoverArt(book)
  const author = book.author === '本地导入' ? authorLabel(book.author) : t('{0} 著', book.author)
  return <span className={cn('book-cover', className)} role="img" aria-label={t('{0}封面', book.title)}>
    <TileBackground tile={tile}>
      <g transform={`scale(${tile.columns / 5})`} data-cover-tag={tag}>
        {ornaments.map((image, index) => <image key={index} {...image} />)}
      </g>
    </TileBackground>
    {showText && <CoverTitle title={book.title} author={author} layout={tile.titleStyle} />}
  </span>
}

export function Rating({ book }: { book: Book }) {
  const { t, number } = useI18n()
  return <span aria-label={t('{0} 分', number(book.rating, 1))} className="rating"><Star size={13} fill="currentColor" />{number(book.rating, 1)}</span>
}


export function ReadingSwitch({ label, checked, onChange, disabled }: {
  label: string; checked: boolean; onChange: (enabled: boolean) => void; disabled?: boolean
}) {
  return <button type="button" role="switch" className="reading-switch" aria-checked={checked}
    aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>
}

export function OpenTasks() {
  const { t } = useI18n()
  const { navigate } = useApp()
  return <button type="button" className="open-tasks" onClick={() => navigate('tasks')}>
    {t('任务列表')}<ChevronRight size={14} />
  </button>
}

export function Details({ book }: { book: Book }) {
  const { t, authorLabel, genreLabel, diagnostic } = useI18n()
  const { setDetail, read, progress, exportBookZipFile, shelfBooks, upsertBackendBook, mergeCover,
    profile, generating, runTask, navigate, notify, setBookComments, pendingComments, setPendingComments, prefs } = useApp()
  const saved = shelfBooks.find(b => b.id === book.id) ?? shelfBooks.find(b => sameBook(b, book))
  const live = saved ?? book
  const seed = live.novel_info ?? book.novel_info ?? {
    title: book.title, length: '短篇' as const, summary: book.intro, tags: [book.genre], opening_title: book.title,
    protagonist: book.protagonist ?? book.intro, editor: profile.custom_editor, author: { ...profile.custom_author, name: book.author, avatar: book.avatar },
  }
  const [error, setError] = useState('')
  // 搜索结果的临时 ID 会复用，入架前按书名和简介识别。
  const draftId = JSON.stringify([book.title, book.intro])
  const key = 'opening-' + draftId
  const artKey = 'art-' + live.id
  const enabled = saved ? !!saved.comments_enabled : pendingComments.includes(draftId)
  const [savingComments, setSavingComments] = useState(false)
  async function toggleComments(next: boolean) {
    if (!saved) {
      setPendingComments(ids => next ? [...ids, draftId] : ids.filter(id => id !== draftId))
      return
    }
    setSavingComments(true)
    setError('')
    try { await setBookComments(saved.id, next) }
    catch (e) { setError(diagnostic(String(e))) }
    finally { setSavingComments(false) }
  }
  const artBusy = !!generating[artKey]
  const [showArt, setShowArt] = useState(false)
  const open = useRef(true)
  useEffect(() => { open.current = true; return () => { open.current = false } }, [])
  async function add() {
    if (generating[key]) return
    setError('')
    try {
      const published = await runTask({ key, kind: 'opening', title: book.title, chapter: 0 },
        channel => backend.startBook(seed, enabled, channel))
      if (!published) return
      const { comment_error, ...result } = published
      setPendingComments(ids => ids.filter(id => id !== draftId))
      upsertBackendBook(result)
      if (comment_error) notify(comment_error)
      if (open.current) read(result.id, 0, 'top')
    } catch (e) { setError(diagnostic(String(e))) }
  }
  async function generateArt() {
    setError('')
    try {
      const art = await runTask({ key: artKey, kind: 'art', bookId: live.id, title: live.title },
        channel => backend.generateBookCover(live.id, channel))
      if (!art) return
      mergeCover(live.id, art)
      setShowArt(true)
    }
    catch (e) { setError(diagnostic(String(e))) }
  }
  return <Modal title={live.title} className="detail-modal" onClose={() => setDetail(null)}>
    <div className="detail-heading">
      <Cover book={live} />
      <div className="detail-copy">
        <h2 className="text-2xl font-bold sm:text-[28px]">{live.title}</h2>
        <span>{t('{0} 著', authorLabel(live.author))}{!prefs.immersive && seed.editor?.name && <> · {t('主编')} {seed.editor.name}</>}{live.novel_info && live.source !== 'imported' && <> · {t(seed.length)}</>}</span>
        <p className="muted text-sm">{live.novel_info?.tags.join(' · ') || genreLabel(live.genre)}</p>
      </div>
      <div className="detail-actions">
        {saved ? <button className="primary-btn" onClick={() => read(saved.id)}><BookOpen size={18} />{progress[saved.id] ? t('继续阅读') : t('立即阅读')}</button>
          : <button className="primary-btn" disabled={!!generating[key]} onClick={add}>
            {generating[key] ? <Loader2 className="animate-spin" size={16} /> : <Plus size={18} />}{t('加入书架')}
          </button>}
      </div>
    </div>
    {(generating[key] || artBusy) && <p role="status" className="text-sm muted mt-4">
      {generating[key] || generating[artKey]} <OpenTasks />
    </p>}
    <label className="detail-comments">
      <span>{t('生成评论')}</span>
      <ReadingSwitch label={t('生成评论')} checked={enabled} onChange={toggleComments} disabled={savingComments || !!generating[key]} />
    </label>
    {error && <div className="task-error">{error} <button onClick={() => navigate('settings?tab=model')}>{t('模型设置')}</button></div>}
    <p className="detail-intro">{live.intro}</p>
    {saved?.subscribed && <BookCast book={saved} />}
    {!saved?.subscribed && !live.complete && seed.protagonist && <p className="muted text-sm mb-5">{t('主角')} · {seed.protagonist}</p>}
    {saved && <>
      <div className="flex flex-wrap gap-2 mb-5">
        <button className="outline-btn" onClick={() => exportBookZipFile(saved).catch(e => setError(String(e)))}><Download size={15} />{t('导出 .zip')}</button>
        {saved.cover_base64 && <button className="outline-btn" aria-expanded={showArt} onClick={() => setShowArt(!showArt)}>
          {t(showArt ? '收起插图' : '查看插图')}
        </button>}
        {isTauriRuntime() && <button className="outline-btn" disabled={artBusy} onClick={generateArt}>
          {artBusy ? <Loader2 className="animate-spin" size={15} /> : <ImagePlus size={15} />}{t('AI 生成插图')}
        </button>}
      </div>
      {showArt && saved.cover_base64 && <img className="mx-auto mb-5 max-h-[55dvh] rounded-lg object-contain"
        src={saved.cover_base64} alt={t('{0}插图', saved.title)} />}
      <ChapterDirectory book={saved} current={progress[saved.id]?.chapter} />
    </>}
  </Modal>
}
