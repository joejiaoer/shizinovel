// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Languages,
  List,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  Settings,
  Sparkles,
  Square,
  Type,
  Volume2,
} from 'lucide-react'
import { InteractionHint } from '@/components/InteractionHint'
import { defaultLanguage } from '@/lib/i18n'
import { backend, isTauriRuntime } from '@/lib/backend'
import { DayNight, ImmersiveMode, ReadingControls } from '@/features/settings/Settings'
import { ThemeOptions } from '@/components/ThemeOptions'
import { useReadingPaper } from '@/lib/readingPaper'
import { useI18n, useApp, type Passage } from '@/state'
import { useHold } from '@/lib/useHold'
import { Cover, Modal, OpenTasks, ReadingMark, ThemeToggle } from '@/components/ui'
import { Feedback, type FeedbackKind } from './Feedback'
import { TextTools } from './TextTools'
import { ChapterDirectory } from './ChapterDirectory'
import { ChapterText } from './Annotations'
import { AuthorNote, ChapterComments, Lines, Thread, useDiscussion } from './Discussion'

type Panel = 'contents' | 'lines' | 'display' | 'translate' | Passage | null

function usePosition() {
  const { route: { book, chapter, jump }, progress, setProgress } = useApp()
  const bar = useRef<HTMLDivElement>(null)
  const entry = useRef(progress[book.id])
  const target = useRef(history.state?.jumpSeen ? '' : jump)

  useLayoutEffect(() => {
    let timer: number
    let active = true
    let fraction = entry.current?.chapter === chapter ? entry.current.fraction : 0
    const height = () => Math.max(1, document.documentElement.scrollHeight - innerHeight)
    const save = () => {
      const next = { chapter, fraction, time: Date.now() }
      setProgress((all) => ({ ...all, [book.id]: next }))
    }
    function measure() {
      fraction = Math.max(0, Math.min(1, scrollY / height()))
      if (bar.current) bar.current.style.transform = `scaleX(${fraction})`
    }
    function onScroll() {
      measure()
      clearTimeout(timer)
      timer = window.setTimeout(save, 220)
    }
    function restore() {
      if (target.current?.startsWith('note-')) {
        const id = target.current.slice(5)
        const mark = [...document.querySelectorAll<HTMLElement>('[data-line]')].find((el) => el.dataset.line?.split(' ').includes(id))
        const destination = mark ?? document.getElementById(target.current)
        if (destination) {
          destination.scrollIntoView({ block: 'center' })
          destination.classList.add('focus-note')
        }
      } else {
        window.scrollTo(0, target.current === 'top' ? 0 : fraction * height())
      }
      measure()
    }
    if (jump) history.replaceState({ ...history.state, jumpSeen: true }, '')
    restore()
    save()
    const initialY = window.scrollY
    document.fonts.ready.then(() => { if (active && Math.abs(window.scrollY - initialY) < 2) restore() })
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      active = false
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      clearTimeout(timer)
      save()
    }
  }, [book.id, chapter, jump, setProgress])
  return bar
}

function ReaderHeader({
  ttsState,
  onToggleTts,
  onStopTts,
}: {
  ttsState: 'idle' | 'loading' | 'playing' | 'paused'
  onToggleTts: () => void
  onStopTts: () => void
}) {
  const { t, authorLabel } = useI18n()
  const { route: { book }, setDetail, back, navigate, prefs, updatePrefs } = useApp()
  const bar = usePosition()
  return (
    <header className="reader-header">
      <div className="wrap reader-top">
        <button aria-label={t('返回')} className="icon-btn back-icon" onClick={back}><ArrowLeft size={21} /></button>
        <span className="reader-divider" />
        <button className="reader-book hover-accent" onClick={() => setDetail(book)}>{book.title}<small>{t('{0} 著', authorLabel(book.author))}</small></button>
        <div className="ml-auto flex items-center gap-1 reader-actions">
          <button
            className={`icon-btn ${prefs.autoPage ? 'active-btn' : ''}`}
            aria-label={t('切换自动翻页')}
            title={prefs.autoPage ? t('暂停自动翻页') : t('开启自动翻页')}
            aria-pressed={prefs.autoPage}
            onClick={() => updatePrefs({ autoPage: !prefs.autoPage })}
          >
            {prefs.autoPage ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <button
            className={`icon-btn ${ttsState === 'playing' ? 'active-btn' : ''}`}
            aria-label={t(ttsState === 'loading' ? '任务列表' : '听书')}
            title={t(ttsState === 'loading' ? '任务列表' : prefs.immersive ? '听书' : 'TTS 听书')}
            onClick={ttsState === 'loading' ? () => navigate('tasks') : onToggleTts}
          >
            {ttsState === 'loading' ? <Loader2 size={18} className="animate-spin" /> : ttsState === 'playing' ? <Pause size={18} /> : <Volume2 size={19} />}
          </button>
          {(ttsState === 'playing' || ttsState === 'paused') && (
            <button className="icon-btn" aria-label={t('停止听书')} title={t('停止听书')} onClick={onStopTts}>
              <Square size={15} />
            </button>
          )}
          <ThemeToggle />
          <button className="icon-btn" aria-label={t('设置')} title={t('设置')} onClick={() => navigate('settings')}><Settings size={21} /></button>
        </div>
      </div>
      <div className="reading-progress" ref={bar} />
    </header>
  )
}

function Contents({ close }: { close: () => void }) {
  const { t, authorLabel, genreLabel } = useI18n()
  const { route: { book, chapter } } = useApp()
  return (
    <div>
      <h2 className="modal-title">{t('目录')}</h2>
      <div className="reader-book-info">
        <Cover book={book} />
        <div><strong>{book.title}</strong><p>{t('{0} 著', authorLabel(book.author))} · {genreLabel(book.genre)}</p></div>
      </div>
      <ChapterDirectory book={book} current={chapter} close={close} />
    </div>
  )
}

function ReaderOptions() {
  const { t } = useI18n()
  const { navigate } = useApp()
  return (
    <div className="reader-options">
      <h2 className="modal-title">{t('阅读设置')}</h2>
      <DayNight />
      <ImmersiveMode />
      <ThemeOptions />
      <ReadingControls />
      <button className="text-action" onClick={() => navigate('settings?tab=model')}><Settings size={17} />{t('配置 API / TTS 模型与导入字体')}<ChevronRight size={16} /></button>
    </div>
  )
}

function Tools({ open }: { open: (panel: Panel) => void }) {
  const { t } = useI18n()
  const { route: { book, chapter }, bookmarks, setBookmarks, notify } = useApp()
  const current = bookmarks.find((m) => m.book === book.id && m.chapter === chapter)
  function toggle() {
    if (current) setBookmarks(bookmarks.filter((m) => m !== current))
    else setBookmarks([{ book: book.id, chapter }, ...bookmarks])
    notify(current ? t('已移除书签') : t('已添加书签'))
  }
  return (
    <nav className="reader-tools" aria-label={t('阅读工具')}>
      <button onClick={() => open('contents')}><List />{t('目录')}</button>
      <button aria-pressed={!!current} onClick={toggle}><Bookmark fill={current ? 'currentColor' : 'none'} />{t('书签')}</button>
      <button onClick={() => open('lines')} aria-label={t('本章划线')}><Highlighter />{t('划线')}</button>
      <button onClick={() => open('translate')} aria-label={t('翻译润色')}><Languages />{t('润色')}</button>
      <button onClick={() => document.getElementById('comments')?.scrollIntoView({ behavior: 'smooth' })} aria-label={t('章节评论')}><MessageCircle />{t('评论')}</button>
      <button onClick={() => open('display')} aria-label={t('阅读设置')}><Type />{t('字号')}</button>
      <button aria-label={t('回到顶部')} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><ArrowUp /></button>
    </nav>
  )
}

export function Reader() {
  const { t, authorLabel, number, chapterLabel, language } = useI18n()
  const { route: { book, chapter }, read, prefs, updatePrefs, detail, navigate, notify, upsertBackendBook, aiSettings, mergeAudio, generating, runTask } = useApp()
  const section = book.chapters[chapter] ?? { title: t('正文'), paragraphs: [t('暂无内容')], afterword: '' }
  const paper = useReadingPaper(prefs)
  const discussion = useDiscussion()
  const [panel, setPanel] = useState<Panel>(null)
  const [feedback, setFeedback] = useState<FeedbackKind>()
  const [batchMenu, setBatchMenu] = useState(false)
  const [failure, setFailure] = useState<{ message: string; action: 'subscribe' | 'next' | 'section' }>()
  const busy = generating[book.id]
  const reader = useRef<HTMLDivElement>(null)
  const ttsKey = `tts-${book.id}-${chapter}`
  const actionButton = useHold(
    () => void generate(book.subscribed ? 'next' : 'subscribe'),
    book.subscribed ? () => setBatchMenu(true) : undefined,
  )
  const [ttsState, setTtsState] = useState<'idle' | 'loading' | 'playing' | 'paused'>('idle')
  const speech = useRef<SpeechSynthesisUtterance | null>(null)
  const requestId = useRef(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const close = () => setPanel(null)
  const end = chapter >= book.chapters.length - 1

  // 自动翻页平滑滚动，章末自动跳转下一章
  useEffect(() => {
    if (!prefs.autoPage || panel || detail || feedback || busy) return
    let raf = 0
    let last = performance.now()
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const maxY = document.documentElement.scrollHeight - window.innerHeight
      if (window.scrollY >= maxY - 2) {
        if (!end) {
          read(book.id, chapter + 1, 'top')
        } else {
          updatePrefs({ autoPage: false })
          notify(t('已自动阅读到最后一章末尾'))
        }
        return
      }
      window.scrollBy(0, prefs.autoPageSpeed * dt)
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [book.id, chapter, detail, end, notify, panel, feedback, busy, prefs.autoPage, prefs.autoPageSpeed, read, updatePrefs])

  // 切换章节或离开阅读页时停止当前音频
  useEffect(() => {
    return () => {
      requestId.current++
      if (speech.current) {
        speech.current = null
        window.speechSynthesis.cancel()
      }
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current = null
      }
      setTtsState('idle')
    }
  }, [book.id, chapter])

  useEffect(() => {
    function changeChapter(e: KeyboardEvent) {
      if (panel || detail || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'ArrowLeft' && chapter > 0) read(book.id, chapter - 1, 'top')
      if (e.key === 'ArrowRight' && !end) read(book.id, chapter + 1, 'top')
    }
    document.addEventListener('keydown', changeChapter)
    return () => document.removeEventListener('keydown', changeChapter)
  }, [book.id, chapter, detail, end, panel, read])

  async function handleToggleTts() {
    if (aiSettings.media.tts === 'system') {
      const engine = window.speechSynthesis
      if (!engine) return notify(t('音频播放失败，请检查 TTS 模型响应格式'))
      if (ttsState === 'playing') { engine.pause(); setTtsState('paused'); return }
      if (ttsState === 'paused') { engine.resume(); setTtsState('playing'); return }
      const config = aiSettings.media.profiles['tts:system']?.options
      const utterance = new SpeechSynthesisUtterance([section.title, ...section.paragraphs].join('\n'))
      utterance.lang = language
      utterance.rate = Math.max(0.1, Math.min(10, Number(config?.speed ?? 1)))
      utterance.pitch = Math.max(0, Math.min(2, Number(config?.pitch ?? 1)))
      speech.current = utterance
      utterance.onend = utterance.onerror = () => {
        if (speech.current === utterance) { speech.current = null; setTtsState('idle') }
      }
      setTtsState('playing')
      engine.speak(utterance)
      return
    }
    if (ttsState === 'playing' && audioRef.current) {
      audioRef.current.pause()
      setTtsState('paused')
      return
    }
    if (ttsState === 'paused' && audioRef.current) {
      await audioRef.current.play()
      setTtsState('playing')
      return
    }
    setTtsState('loading')
    try {
      const token = ++requestId.current
      const cached = isTauriRuntime() ? await runTask({ key: ttsKey, kind: 'tts', title: book.title, bookId: book.id, chapter },
        channel => backend.synthesizeChapterTts(book.id, chapter, channel))
        : book.tts_files?.find(t => t.chapter_index === chapter && (t.language ?? defaultLanguage) === language)
      if (isTauriRuntime() && cached) mergeAudio(book.id, cached)
      if (token !== requestId.current) return
      if (!cached && isTauriRuntime()) return setTtsState('idle')
      if (!cached) throw new Error(t('听书需配置 TTS 模型（请在 Tauri 桌面/安卓端运行并配置 TTS 接口）'))
      const audio = new Audio(cached.base64_data)
      audioRef.current = audio
      audio.onended = () => setTtsState('idle')
      audio.onerror = () => {
        setTtsState('idle')
        notify(t('音频播放失败，请检查 TTS 模型响应格式'))
      }
      await audio.play()
      setTtsState('playing')
    } catch (e) {
      setTtsState('idle')
      notify(e instanceof Error ? e.message : t('听书失败，请先在设置中配置 TTS 模型'))
    }
  }

  function handleStopTts() {
    requestId.current++
    if (speech.current) {
      speech.current = null
      window.speechSynthesis.cancel()
    }
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.currentTime = 0
      audioRef.current = null
    }
    setTtsState('idle')
  }

  async function generate(action: 'subscribe' | 'section' | 'next') {
    if (busy) return
    setBatchMenu(false)
    setFailure(undefined)
    try {
      const published = await runTask({ key: String(book.id), kind: action, title: book.title, bookId: book.id, chapter: book.chapters.length },
        channel => backend.continueBook(book.id, action, channel))
      if (!published) return
      const { comment_error, ...result } = published
      upsertBackendBook(result)
      if (comment_error) notify(comment_error)
      if (reader.current?.isConnected) read(book.id, book.chapters.length, 'top')
    } catch (e) {
      const message = String(e)
      if (reader.current?.isConnected) setFailure({ message, action })
      else notify(message)
    }
  }

  return (
    <div className="reader-page" ref={reader} style={paper}>
      {prefs.coverMark && <ReadingMark book={book} />}
      <ReaderHeader ttsState={generating[ttsKey] ? 'loading' : ttsState} onToggleTts={() => void handleToggleTts()} onStopTts={handleStopTts} />
      <main className="wrap reader-body">
        <article>
          <div className="chapter-head">
            <h1>{chapterLabel(chapter)}　{section.title}</h1>
            <div className="chapter-meta">
              <span>{t('{0} 著', authorLabel(book.author))} · {t('{0} 字', number(Array.from(section.paragraphs.join('')).length))}</span>
              <span><Highlighter size={14} />{t('选中文字即可划线评论')}</span>
            </div>
          </div>
          <div style={{ fontFamily: `var(--font-${prefs.face})`, fontSize: prefs.size, lineHeight: prefs.leading }}>
            <ChapterText key={book.revisions?.length ?? 0} paragraphs={section.paragraphs} lines={discussion.lines} showThread={setPanel}
              showAll={() => setPanel('lines')} highlight={discussion.highlight} />
          </div>
          <AuthorNote />
        </article>
        <Feedback kind={feedback} select={kind => { setBatchMenu(false); setFailure(undefined); setFeedback(kind) }} stopAudio={handleStopTts} />
        <div className="chapter-nav">
          <button className="outline-btn" disabled={chapter === 0} onClick={() => read(book.id, chapter - 1, 'top')}><ChevronLeft size={17} />{t('上一章')}</button>
          <button className="text-action" onClick={() => setPanel('contents')}>{t('章节目录')}</button>
          {end ? (
            !book.complete ? (
              <button className="primary-btn hold-button" disabled={!!busy || !!feedback} {...actionButton}>
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}{book.subscribed ? t('生成下一章') : t('订阅')}
              </button>
            ) : (
              <button className="primary-btn" onClick={() => navigate('store')}>{t('去书城')}<ChevronRight size={17} /></button>
            )
          ) : (
            <button className="primary-btn" onClick={() => read(book.id, chapter + 1, 'top')}>{t('下一章')}<ChevronRight size={17} /></button>
          )}
        </div>
        {batchMenu && !busy && <div className="flex gap-3 justify-center mb-5">
          <button className="outline-btn" onClick={() => void generate('section')}>{t('生成本节所有内容')}</button>
          <button className="text-action" onClick={() => setBatchMenu(false)}>{t('取消')}</button>
        </div>}
        {failure && <p className="task-error" role="alert">{failure.message} <button onClick={() => void generate(failure.action === 'subscribe' && book.subscribed ? 'next' : failure.action)}>{t('重试')}</button></p>}
        {busy ? <p className="text-sm text-center muted mb-9" role="status">{busy} <OpenTasks /></p>
          : end && !book.complete ? <InteractionHint className="text-sm text-center muted mb-9">{book.subscribed ? t('长按生成下一章可生成本节剩余章节') : t('订阅后主编会设计大纲与第一卷，作家将接着写第二章。')}</InteractionHint>
          : end && <p className="text-sm text-center muted mb-9">{t('已读完《{0}》当前收录章节', book.title)}</p>}
        <ChapterComments discussion={discussion} />
      </main>
      <Tools open={setPanel} />
      {panel && (
        <Modal title={panel === 'contents' ? t('目录') : panel === 'display' ? t('阅读设置') : panel === 'lines' ? t('本章划线') : panel === 'translate' ? t('翻译与润色') : t('划线评论')} drawer onClose={close}>
          {panel === 'contents' && <Contents close={close} />}
          {panel === 'display' && <ReaderOptions />}
          {panel === 'lines' && <Lines lines={discussion.lines} open={setPanel} />}
          {panel === 'translate' && <TextTools key={book.id + '-' + chapter} text={section.paragraphs.join('\n')} />}
          {typeof panel === 'object' && <Thread passage={panel} discussion={discussion} />}
        </Modal>
      )}
    </div>
  )
}
