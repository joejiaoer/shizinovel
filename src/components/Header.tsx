import { useEffect, useRef, useState } from 'react'
import {
  BookMarked,
  ChevronRight,
  Compass,
  LibraryBig,
  ListChecks,
  Mail,
  Search,
  Settings,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { motion } from 'motion/react'
import { matches } from '@/lib/books'
import { useI18n, useApp } from '@/state'
import { Avatar, Brand, Cover, ThemeToggle } from './ui'

const nav = [
  { id: 'home', name: '推荐', icon: Compass },
  { id: 'store', name: '书城', icon: LibraryBig },
  { id: 'shelf', name: '书架', icon: BookMarked },
  { id: 'profile', name: '我的', icon: UserRound },
]

function TasksLink({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n()
  const { activeTasks, route, navigate, prefs } = useApp()
  const active = route.page === 'tasks'
  const Icon = prefs.immersive ? Mail : ListChecks
  const name = t('任务列表')
  return <button className={compact ? 'task-link icon-btn' : 'task-link'} onClick={() => navigate('tasks')}
    aria-current={active ? 'page' : undefined} aria-label={name}
    title={activeTasks.length ? name + ' · ' + t('{0} 项进行中', activeTasks.length) : name}>
    {compact ? <Icon size={21} /> : name}
    {activeTasks.length > 0 && <small>{activeTasks.length}</small>}
    {!compact && active && <motion.span className="nav-indicator" layoutId="nav" transition={{ type: 'spring', stiffness: 460, damping: 36 }} />}
  </button>
}

function Navigation({ mobile = false }: { mobile?: boolean }) {
  const { t } = useI18n()
  const { route, navigate } = useApp()
  return (
    <nav className={mobile ? 'mobile-nav' : 'desktop-nav'} aria-label={t('主导航')}>
      {nav.map(({ id, name, icon: Icon }) => {
        const active = route.page === id || (id === 'shelf' && route.page === 'custom')
        return (
          <button key={id} aria-current={active ? 'page' : undefined} onClick={() => navigate(id)}>
            {mobile && <Icon size={22} />}
            {t(name)}
            {!mobile && active && <motion.span className="nav-indicator" layoutId="nav" transition={{ type: 'spring', stiffness: 460, damping: 36 }} />}
          </button>
        )
      })}
      {!mobile && <TasksLink />}
    </nav>
  )
}

function SearchBox() {
  const { t, authorLabel, genreLabel } = useI18n()
  const { hash, recent, setRecent, navigate, setDetail, detail, allBooks } = useApp()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [active, setActive] = useState(-1)
  const field = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const query = value.trim()
  const results = query ? allBooks.filter((book) => matches(book, query, genreLabel(book.genre))).slice(0, 5) : allBooks.slice(0, 4)

  function close() {
    field.current?.blur()
    setOpen(false)
    setActive(-1)
    setValue('')
  }

  useEffect(() => { close() }, [hash])
  useEffect(() => {
    function outside(e: Event) {
      if (!box.current?.contains(e.target as Node)) close()
    }
    function shortcut(e: KeyboardEvent) {
      if (e.key === 'Escape') close()
      if (e.key !== '/' || e.metaKey || e.ctrlKey || detail || document.querySelector('[role="dialog"]')) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      e.preventDefault()
      setOpen(true)
      window.requestAnimationFrame(() => field.current?.focus())
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', shortcut)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', shortcut)
    }
  }, [detail])

  function remember(term: string) {
    if (term) setRecent((older) => [term, ...older.filter((q) => q !== term)].slice(0, 5))
    close()
  }
  function search(term: string) {
    remember(term)
    navigate(term ? `store?q=${encodeURIComponent(term)}` : 'store')
  }
  function showResult(index: number) {
    const book = results[index]
    remember(query || book.title)
    setDetail(book)
  }

  return (
    <div className={`search-box ${open ? 'searching' : ''}`} ref={box} onBlur={(e) => {
      if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) close()
    }}>
      <button aria-label={t('打开搜索')} className="icon-btn search-mobile" onClick={() => {
        setOpen(true)
        window.requestAnimationFrame(() => field.current?.focus())
      }}><Search size={21} /></button>
      <form role="search" onSubmit={(e) => {
        e.preventDefault()
        if (active >= 0) showResult(active)
        else search(query)
      }}>
        <div className="search-inner">
          <button type="button" aria-label={t('搜索')} onClick={() => query ? search(query) : field.current?.focus()}><Search size={18} /></button>
          <input ref={field} placeholder={t('搜索书名、作者')} aria-label={t('搜索书名、作者')} value={value} maxLength={60}
            onFocus={() => setOpen(true)} onChange={(e) => { setValue(e.target.value); setActive(-1); setOpen(true) }}
            onKeyDown={(e) => {
              if (!results.length || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
              e.preventDefault()
              const direction = e.key === 'ArrowDown' ? 1 : -1
              setActive((prev) => (prev + direction + results.length) % results.length)
            }} />
          {value ? <button type="button" aria-label={t('清空搜索')} onClick={() => { setValue(''); setActive(-1); field.current?.focus() }}><X size={16} /></button> : <kbd>/</kbd>}
        </div>
        <button type="button" className="search-cancel" onClick={close}>{t('取消')}</button>
      </form>
      {open && (
        <div className="search-results">
          {!query && recent.length > 0 && <>
            <div className="flex justify-between items-center muted text-sm mb-3">
              <span>{t('最近搜索')}</span><button className="hover-accent" aria-label={t('清空搜索记录')} onClick={() => setRecent([])}><Trash2 size={15} /></button>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-2 mb-5">
              {recent.map((q) => <button className="truncate max-w-full hover-accent text-sm" key={q} onClick={() => search(q)}>{q}</button>)}
            </div>
          </>}
          <div className="muted text-sm mb-2">{query ? t('搜索结果') : t('热门搜索')}</div>
          {results.map((book, i) => (
            <button key={book.id} className={`result-item ${active === i ? 'chosen' : ''}`} onClick={() => showResult(i)}>
              {query ? <Cover book={book} /> : <span className="rank-no">{i + 1}</span>}
              <span>{book.title}</span>
              <small>{authorLabel(book.author)}</small>
            </button>
          ))}
          {!results.length && <p className="muted text-center py-5 text-sm">{t('没有找到相关作品')}</p>}
          <button className="more-results" onClick={() => search(results.length ? query : '')}>
            {query && results.length ? t('查看全部结果') : t('去书城逛逛')}<ChevronRight size={15} />
          </button>
        </div>
      )}
    </div>
  )
}

export function Header() {
  const { t } = useI18n()
  const { profile, navigate, route } = useApp()
  return (
    <>
      <header className="site-header">
        <div className="wrap header-inner">
          <Brand />
          <Navigation />
          <div className="header-actions">
            <TasksLink compact />
            {route.page !== 'store' && <SearchBox />}
            <ThemeToggle />
            <button className="icon-btn header-settings" aria-current={route.page === 'settings' ? 'page' : undefined} title={t('设置')} aria-label={t('设置')} onClick={() => navigate('settings')}><Settings size={22} /></button>
            <span className="header-separator" />
            <button className="account-link" title={t('个人中心')} aria-label={t('个人中心')} onClick={() => navigate('profile')}><Avatar id={profile.avatar} /></button>
          </div>
        </div>
      </header>
      <Navigation mobile />
    </>
  )
}
