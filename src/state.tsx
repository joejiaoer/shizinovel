// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { arrayBufferToBase64, backend, base64ToBlob, downloadBlob, isTauriRuntime } from '@/lib/backend'
import { getPresetBook, presetBooks, ideaBook, sameBook, type Book } from '@/lib/books'
import { unifyPresets } from '@/lib/promptPresets'
import { useFonts } from '@/lib/fonts'
import { defaultBackground, restoreBackground } from '@/lib/readingPaper'
import { customColors, themes, type ThemeColors } from '@/lib/themes'
import {
  type BookEdits,
  ROLE_META,
  type AppSettingsData,
  type BackendBook,
  type BookComment,
  type CustomContent,
  type CustomNovel,
  type NovelSeed,
  type PersistedState,
  type RoleAssignment,
  type UserProfileData,
} from '@/lib/types'
import { useGenerationTasks } from '@/lib/generation'
import { createI18n, defaultLanguage, normalizeLanguage, type I18n } from '@/lib/i18n'
import creative from '@/data/creativePersonas.json' with { type: 'json' }
import wanderers from '@/data/wanderingReaders.json'
import writingPrompts from '@/data/writingPrompts.json'

export const defaultPrefs = {
  immersive: false,
  hideStatusBar: false,
  dark: false,
  face: 'serif' as 'serif' | 'sans',
  size: 20,
  leading: 2,
  ...defaultBackground,
  ...themes[0].colors,
  customTheme: null as ThemeColors | null,
  autoPage: false,
  autoPageSpeed: 36,
}

export type Prefs = typeof defaultPrefs

function restorePrefs(saved?: Partial<Prefs>) {
  return { ...defaultPrefs, ...saved, ...restoreBackground(saved), customTheme: customColors(saved?.customTheme) }
}
declare global {
  interface Window {
    ShiziSystemBars?: { postMessage(message: string): void }
  }
}
export interface Progress { chapter: number; fraction: number; time: number }
export interface Passage { start: number; end: number; quote: string }
export interface Note {
  id: string
  book: number
  chapter: number
  passage?: Passage
  detached?: boolean
  text: string
  time: number
}
export interface Bookmark { book: number; chapter: number }

export const initialProfile: UserProfileData = {
  name: '柿子同学',
  bio: '晴时读书，雨时听风。',
  avatar: 0,
  preferences: '',
  taboos: '',
  custom_editor: creative.editors[2],
  custom_author: creative.authors[0],
}

function createDefaultRoles(): Record<string, RoleAssignment> {
  const map: Record<string, RoleAssignment> = {}
  for (const r of ROLE_META) {
    const template = writingPrompts[r.key as keyof typeof writingPrompts]
    map[r.key] = {
      api_id: null,
      model: null,
      prompts: ['image', 'tts'].includes(r.key) ? [] : template ? [
        { role: 'system', content: template.system.join('\n'), enabled: true },
        { role: 'user', content: template.user.join('\n'), enabled: true },
      ] : [
        {
          role: 'system',
          content: '你是柿子小说平台的默认 AI 助手。请严格尊重读者偏好：{{preferences}}；严格避开雷区：{{taboos}}。',
          enabled: true,
        },
      ],
    }
  }
  return map
}

export const initialAiSettings: AppSettingsData = {
  prompt_presets: [],
  world_books: [],
  character_cards: [],
  library: { ...creative, wanderers },
  reasoning_levels: {},
  instructions: {},
  media: { image: '', tts: '', profiles: {} },
  language: defaultLanguage,
  endpoints: [
    {
      id: 'openai-default',
      name: '默认 OpenAI 兼容接口',
      kind: 'open_ai_compatible',
      base_url: 'https://api.openai.com/v1',
      api_key: '',
      default_model: 'gpt-4o-mini',
    },
  ],
  vertex_accounts: [],
  vertex_model: '',
  vertex_retry: { rotate: true, pvp: false, wait_seconds: 60 },
  roles: createDefaultRoles(),
  logging_enabled: false,
}

type Page = 'home' | 'store' | 'shelf' | 'custom' | 'profile' | 'tasks' | 'settings' | 'read'

function useSaved<T>(key: string, initial: T | (() => T)) {
  // 原生端只在 Rust 保存书库、密钥和书本媒体，避免占满 WebView 存储。
  const native = isTauriRuntime() && ['shelfBooks', 'discoveries', 'aiSettings', 'profile', 'edits'].includes(key)
  const name = `shizi:serial:${key}`
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = native ? null : localStorage.getItem(name)
      if (stored !== null) {
        const saved = JSON.parse(stored)
        if (key === 'preferences') return restorePrefs(saved)
        if (key === 'aiSettings' && saved.library?.wanderers) {
          for (const reader of saved.library.wanderers) {
            if (reader.primary_tags?.length) continue
            const index = new TextEncoder().encode(reader.id).reduce((n, b) => (n * 31 + b) % wanderers.length, 0)
            reader.primary_tags = (wanderers.find(p => p.id === reader.id) ?? wanderers[index]).primary_tags
          }
        }
        if (key === 'aiSettings') {
          const { vertex_account, ...settings } = saved
          return unifyPresets({ ...initialAiSettings, ...settings,
            vertex_accounts: settings.vertex_accounts ?? (vertex_account ? [vertex_account] : []) })
        }
        return saved
      }
    } catch { /* Fall back to in-memory state if storage is unavailable. */ }
    return typeof initial === 'function' ? (initial as () => T)() : initial
  })
  useEffect(() => {
    if (native) return
    try { localStorage.setItem(name, JSON.stringify(value)) } catch { /* Storage can be disabled. */ }
  }, [name, value, native])
  return [value, setValue] as const
}

export function usePageState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => history.state?.view?.[key] ?? initial)
  useLayoutEffect(() => {
    const entry = history.state
    if ((entry?.view?.[key] ?? initial) !== value) {
      history.replaceState({ ...entry, view: { ...entry?.view, [key]: value } }, '')
    }
  }, [initial, key, value])
  return [value, setValue] as const
}

function parseRoute(hash: string, getBookFn: (id: number) => Book) {
  const [path, search] = hash.replace(/^#\/?/, '').split('?')
  const [view, bookId, chapterId, jump] = path.split('/')
  const params = new URLSearchParams(search)
  const page = (view === 'profile' && params.get('tab') === 'tasks' ? 'tasks'
    : ['store', 'shelf', 'custom', 'profile', 'tasks', 'settings', 'read'].includes(view) ? view : 'home') as Page
  const book = getBookFn(Number(bookId))
  const chapter = Math.max(0, Math.min(Math.max(0, book.chapters.length - 1), Math.floor(Number(chapterId)) - 1 || 0))
  return { page, book, chapter, jump, query: params.get('q') ?? '' }
}

function useNavigation(getBookFn: (id: number) => Book, { t, language }: I18n) {
  const [hash, setHash] = useState(location.hash)
  const [detail, setDetail] = useState<Book | null>(null)
  const route = parseRoute(hash, getBookFn)

  useEffect(() => {
    history.scrollRestoration = 'manual'
    function onHistory() {
      setHash(location.hash)
      setDetail(null)
    }
    window.addEventListener('popstate', onHistory)
    window.addEventListener('hashchange', onHistory)
    return () => {
      window.removeEventListener('popstate', onHistory)
      window.removeEventListener('hashchange', onHistory)
    }
  }, [])

  useLayoutEffect(() => {
    if (route.page !== 'read') window.scrollTo(0, history.state?.scroll ?? 0)
  }, [hash, route.page, route.book.title])

  useLayoutEffect(() => {
    document.documentElement.lang = language
    if (isTauriRuntime()) void getCurrentWindow().setTitle(t('柿子小说')).catch(() => {})
  }, [language, t])

  useLayoutEffect(() => {
    const names = { home: '推荐', store: '书城', shelf: '我的书架', custom: '定制小说', settings: '设置', profile: '个人中心', tasks: '任务列表', read: route.book.title }
    const title = route.page === 'read' ? route.book.title : t(names[route.page])
    document.title = `${title} - ${t('柿子小说')}`
  }, [route.page, route.book.title, t])

  const navigate = useCallback((path: string, replace = false) => {
    setDetail(null)
    const next = `#/${path}`
    if (location.hash === next) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    if (replace) history.replaceState({ back: history.state?.back }, '', next)
    else {
      history.replaceState({ ...history.state, scroll: window.scrollY }, '')
      history.pushState({ back: true }, '', next)
    }
    setHash(next)
  }, [])
  const back = () => history.state?.back ? history.back() : navigate('home', true)
  return { route, navigate, back, hash, detail, setDetail }
}

function useShizi() {
  const [prefs, setPrefs] = useSaved<Prefs>('preferences', defaultPrefs)
  const [profile, setProfileState] = useSaved<UserProfileData>('profile', initialProfile)
  const [aiSettings, setAiSettingsState] = useSaved<AppSettingsData>('aiSettings', initialAiSettings)
  const i18n = useMemo(() => createI18n(normalizeLanguage(aiSettings.language), prefs.immersive), [aiSettings.language, prefs.immersive])
  const { t } = i18n
  const [shelfBooks, setShelfBooks] = useSaved<BackendBook[]>('shelfBooks', [])
  const [pendingComments, setPendingComments] = useSaved<string[]>('pendingComments', [])
  const [discoveries, setDiscoveries] = useSaved<NovelSeed[]>('discoveries', [])
  // 只在会话内保留草稿和预览，切去任务列表时也能接收润色结果。
  const [customDraft, setCustomDraft] = useState<(Omit<CustomNovel, 'length'> & {
    length: CustomNovel['length'] | ''; tagInput: string; preview?: CustomContent
  })>()
  const [edits, setEdits] = useSaved<Record<number, BookEdits>>('edits', {})
  const editsRef = useRef(edits)
  const editEpoch = useRef(0)
  const removedBooks = useRef(new Set<number>())
  const activeEpoch = editEpoch.current
  const [progress, setProgress] = useSaved<Record<number, Progress>>('progress', {})
  const [notes, setNotes] = useSaved<Note[]>('notes', [])
  const [likes, setLikes] = useSaved<string[]>('likes', [])
  const [bookmarks, setBookmarks] = useSaved<Bookmark[]>('bookmarks', [])
  const [recent, setRecent] = useSaved<string[]>('search', [])
  const [startupOpen, setStartupOpen] = useState(true)
  const [message, setMessage] = useState('')
  const timer = useRef<number>(undefined)
  const notify = useCallback((text: string) => {
    setMessage(i18n.diagnostic(text))
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 2400)
  }, [i18n])
  const fonts = useFonts(notify)

  const writes = useRef(Promise.resolve())
  const profileRef = useRef(profile)
  const settingsRef = useRef(aiSettings)
  const persist = useCallback((operation: () => Promise<unknown>) => {
    if (!isTauriRuntime()) return
    const pending = writes.current.catch(() => {}).then(operation).then(() => {})
    writes.current = pending
    void pending.catch(e => notify(String(e)))
  }, [notify])

  function updateEdits(bookId: number, change: (current: BookEdits) => BookEdits) {
    // 后台请求结束时，原书可能已删除或被备份恢复替换。
    if (editEpoch.current !== activeEpoch || removedBooks.current.has(bookId)) return false
    const next = change(editsRef.current[bookId] ?? { rules: [], versions: [] })
    editsRef.current = { ...editsRef.current, [bookId]: next }
    setEdits(editsRef.current)
    persist(() => backend.saveBookEdits(bookId, next))
    return true
  }

  // 从 Rust 后端恢复持久化状态（Tauri 桌面/安卓环境）
  const applyPersistedState = useCallback((state: PersistedState) => {
    profileRef.current = state.profile
    setProfileState(state.profile)
    settingsRef.current = unifyPresets(state.settings)
    setAiSettingsState(settingsRef.current)
    editEpoch.current++
    removedBooks.current.clear()
    editsRef.current = state.edits ?? {}
    setEdits(editsRef.current)
    setShelfBooks(state.shelf_books)
    setDiscoveries(state.discoveries)
  }, [setAiSettingsState, setDiscoveries, setProfileState, setShelfBooks])

  useEffect(() => {
    if (!isTauriRuntime()) return
    backend.loadState().then(applyPersistedState).catch(() => { /* ignore on first boot */ })
  }, [applyPersistedState])

  const ideas = useMemo(() => discoveries.map(ideaBook), [discoveries])
  const allBooks = useMemo<Book[]>(() => [
    ...shelfBooks,
    ...[...ideas, ...presetBooks].filter(b => !shelfBooks.some(saved => sameBook(b, saved))),
  ], [shelfBooks, ideas])

  const getBook = useCallback((id: number): Book => {
    return allBooks.find((b) => b.id === id) ?? getPresetBook(id)
  }, [allBooks])

  const navigation = useNavigation(getBook, i18n)
  const hideStatusBar = navigation.route.page === 'read' && navigation.route.book.chapters.length > 0 && prefs.hideStatusBar
  useLayoutEffect(() => {
    window.ShiziSystemBars?.postMessage(JSON.stringify({ dark: prefs.dark, hidden: hideStatusBar }))
  }, [prefs.dark, hideStatusBar])

  const updatePrefs = useCallback((values: Partial<Prefs>) => {
    setPrefs(previous => ({ ...previous, ...values }))
  }, [setPrefs])

  const setProfile = useCallback((nextOrFn: UserProfileData | ((prev: UserProfileData) => UserProfileData)) => {
    const next = typeof nextOrFn === 'function' ? nextOrFn(profileRef.current) : nextOrFn
    profileRef.current = next
    setProfileState(next)
    persist(() => backend.saveProfile(next))
  }, [persist, setProfileState])

  const setAiSettings = useCallback((nextOrFn: AppSettingsData | ((prev: AppSettingsData) => AppSettingsData)) => {
    const next = typeof nextOrFn === 'function' ? nextOrFn(settingsRef.current) : nextOrFn
    settingsRef.current = next
    setAiSettingsState(next)
    persist(() => backend.saveSettings(next))
  }, [persist, setAiSettingsState])

  useLayoutEffect(() => {
    const { dark, primary, secondary, accent } = prefs
    const root = document.documentElement
    root.dataset.theme = dark ? 'dark' : 'light'
    root.style.setProperty('--primary', primary)
    root.style.setProperty('--green', secondary)
    root.style.setProperty('--violet', accent)
    const [r, g, b] = primary.slice(1).match(/../g)!.map((s) => {
      const channel = parseInt(s, 16) / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    const lightness = r * 0.2126 + g * 0.7152 + b * 0.0722
    const lowContrast = dark ? lightness < 0.28 : lightness > 0.4
    root.style.setProperty('--primary-ink', lowContrast ? 'color-mix(in srgb, var(--primary) 50%, var(--ink))' : 'var(--primary)')
    root.style.setProperty('--on-primary', lightness > 0.35 ? '#28221f' : '#fff')
  }, [prefs])

  // Rust 命令已写入磁盘，前端只更新内存视图。
  const upsertBackendBook = useCallback((book: BackendBook) => {
    setShelfBooks(prev => [book, ...prev.filter(b => b.id !== book.id)])
  }, [setShelfBooks])

  const generation = useGenerationTasks(t, notify, writes, book => {
    upsertBackendBook(book)
    const draftId = JSON.stringify([book.title, book.intro])
    setPendingComments(ids => ids.filter(id => id !== draftId))
  })

  async function deleteBook(id: number) {
    if (isTauriRuntime()) {
      await writes.current
      await backend.removeBook(id)
    }
    removedBooks.current.add(id)
    const remaining = { ...editsRef.current }
    delete remaining[id]
    editsRef.current = remaining
    setEdits(remaining)
    setShelfBooks(books => books.filter(b => b.id !== id))
    setProgress(old => { const next = { ...old }; delete next[id]; return next })
    setBookmarks(prev => prev.filter(b => b.book !== id))
    const removed = new Set(shelfBooks.find(b => b.id === id)?.comments.map(c => c.id))
    setLikes(prev => prev.filter(key => !removed.has(key)))
    setNotes(prev => prev.filter(n => n.book !== id))
    notify(t('已删除'))
  }

  async function setBookComments(id: number, enabled: boolean) {
    if (isTauriRuntime()) await backend.setCommentsEnabled(id, enabled)
    setShelfBooks(books => books.map(b => b.id === id ? { ...b, comments_enabled: enabled } : b))
  }

  function changeComment(bookId: number, id: string, comment: BookComment | null) {
    if (isTauriRuntime()) persist(() => backend.comment(bookId, id, comment))
    setShelfBooks(books => books.map(book => {
      if (book.id !== bookId) return book
      const comments = book.comments.filter(c => c.id !== id)
      if (comment) comments.unshift(comment)
      return { ...book, comments: comments.map(c => c.reply_to === id ? { ...c, reply_to: null } : c) }
    }))
    setLikes(old => old.filter(k => k !== id))
  }

  // 三轮对话可能耗时较长。后端已保存评论，前端只合入新增项，避免旧快照覆盖新章节。
  function mergeGeneratedComments(id: number, added: BookComment[]) {
    const merge = (books: BackendBook[]) => books.map(book => {
      if (book.id !== id) return book
      const known = new Set(book.comments.map(c => c.id))
      return { ...book, comments: [...book.comments, ...added.filter(c => !known.has(c.id))] }
    })
    setShelfBooks(merge)
  }

  function mergeAudio(id: number, entry: BackendBook['tts_files'][number]) {
    const merge = (books: BackendBook[]) => books.map(b => b.id !== id ? b : {
      ...b, tts_files: [...b.tts_files.filter(t => t.chapter_index !== entry.chapter_index ||
        (t.language ?? defaultLanguage) !== entry.language), entry],
    })
    setShelfBooks(merge)
  }

  function read(id: number, chapter?: number, jump?: string) {
    const index = chapter ?? progress[id]?.chapter ?? 0
    navigation.navigate(`read/${id}/${index + 1}${jump ? `/${jump}` : ''}`, navigation.route.page === 'read')
  }

  const importPlainTextFile = useCallback(async (file: File) => {
    const text = await file.text()
    if (isTauriRuntime()) {
      const book = await backend.importPlainTextBook(file.name, text)
      upsertBackendBook(book)
      notify(t('已导入《{0}》', book.title))
      return book
    }
    const id = Date.now()
    const clean = file.name.replace(/\.(txt|md)$/i, '') || t('导入书籍')
    const paragraphs = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    const fallbackBook: BackendBook = {
      id,
      title: clean,
      author: '本地导入',
      genre: '本地',
      rating: 9.0,
      words: (text.length / 10000).toFixed(1),
      complete: true,
      avatar: profile.custom_author.avatar,
      intro: paragraphs[0]?.slice(0, 100) ?? t('本地文本导入'),
      source: 'imported',
      subscribed: false,
      chapters: [{ title: t('正文'), paragraphs: paragraphs.length ? paragraphs : [t('（空文件）')], afterword: '' }],
      personas: { editor: profile.custom_editor, author: profile.custom_author, readers: [] },
      comments_enabled: false,
      comments: [],
      tts_files: [],
    }
    upsertBackendBook(fallbackBook)
    notify(t('已导入《{0}》', fallbackBook.title))
    return fallbackBook
  }, [notify, t, profile.custom_author, profile.custom_editor, upsertBackendBook])

  const importBookZipFile = useCallback(async (file: File) => {
    const buf = await file.arrayBuffer()
    const b64 = arrayBufferToBase64(buf)
    const book = await backend.importBookZip(b64)
    upsertBackendBook(book)
    notify(t('已导入书本 ZIP：《{0}》', book.title))
    return book
  }, [notify, t, upsertBackendBook])

  const exportBookZipFile = useCallback(async (book: Book) => {
    if (!isTauriRuntime()) {
      notify(t('请在 Tauri 桌面/安卓端导出完整书本 ZIP'))
      return
    }
    await writes.current
    const b64 = await backend.exportBookZip(book.id)
    downloadBlob(base64ToBlob(b64, 'application/zip'), `${book.title}.zip`)
    notify(t('已导出《{0}》.zip', book.title))
  }, [notify, t])

  const exportFullBackupFile = useCallback(async () => {
    await writes.current
    const b64 = await backend.exportFullBackupZip({ prefs, progress, bookmarks, notes, likes })
    const stamp = new Date().toISOString().slice(0, 10)
    downloadBlob(base64ToBlob(b64, 'application/zip'), `shizinovel-backup-${stamp}.zip`)
    notify(t('完整数据备份已导出'))
  }, [notify, t, prefs, progress, bookmarks, notes, likes])

  const importFullBackupFile = useCallback(async (file: File) => {
    const buf = await file.arrayBuffer()
    const b64 = arrayBufferToBase64(buf)
    await writes.current
    const state = await backend.importFullBackupZip(b64)
    applyPersistedState(state)
    const extra = state.extra_json
    setPrefs(restorePrefs(extra.prefs as Partial<Prefs> | undefined))
    setProgress((extra.progress ?? {}) as Record<number, Progress>)
    setBookmarks(Array.isArray(extra.bookmarks) ? extra.bookmarks : [])
    setNotes(Array.isArray(extra.notes) ? extra.notes : [])
    setLikes(Array.isArray(extra.likes) ? extra.likes : [])
    notify(createI18n(normalizeLanguage(state.settings.language)).t('完整数据备份已恢复'))
  }, [applyPersistedState, notify])

  const historyIds = shelfBooks.map(b => b.id).filter(id => progress[id]).sort((a, b) => progress[b].time - progress[a].time)
  const toggleLike = (id: string) => setLikes((ids) => ids.includes(id) ? ids.filter((k) => k !== id) : [...ids, id])
  const removeNote = (id: string) => {
    const book = shelfBooks.find(b => b.comments.some(c => c.id === id))
    if (book) changeComment(book.id, id, null)
    setNotes((all) => all.filter((note) => note.id !== id))
    notify(t('已删除'))
  }

  return {
    ...navigation,
    i18n,
    allBooks,
    getBook,
    read,
    message,
    notify,
    prefs,
    updatePrefs,
    fonts,
    profile,
    setProfile,
    aiSettings,
    setAiSettings,
    shelfBooks,
    customDraft, setCustomDraft,
    discoveries, setDiscoveries, ideas,
    ...generation,
    edits, updateEdits,
    deleteBook, changeComment, setBookComments, pendingComments, setPendingComments,
    upsertBackendBook,
    mergeGeneratedComments,
    mergeAudio,
    mergeCover: (id: number, cover: string) => setShelfBooks(books => books.map(b => b.id === id ? { ...b, cover_base64: cover } : b)),
    progress,
    setProgress,
    historyIds,
    notes,
    setNotes,
    removeNote,
    likes,
    toggleLike,
    bookmarks,
    setBookmarks,
    recent,
    setRecent,
    startupOpen,
    setStartupOpen,
    importPlainTextFile,
    importBookZipFile,
    exportBookZipFile,
    exportFullBackupFile,
    importFullBackupFile,
  }
}

const AppContext = createContext<ReturnType<typeof useShizi> | null>(null)

export function StateProvider({ children }: { children: ReactNode }) {
  const state = useShizi()
  return <AppContext.Provider value={state}>{children}</AppContext.Provider>
}

export function useI18n() {
  return useApp().i18n
}

export function useApp() {
  return useContext(AppContext)!
}
