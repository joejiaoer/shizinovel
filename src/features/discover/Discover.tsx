// SPDX-License-Identifier: AGPL-3.0-or-later

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  BookUser,
  ChevronDown,
  ContactRound,
  Feather,
  Library,
  Loader2,
  Search,
  X,
} from 'lucide-react'
import { InteractionHint } from '@/components/InteractionHint'
import { backend } from '@/lib/backend'
import { sameBook, type Book } from '@/lib/books'
import { useApp, useI18n, usePageState } from '@/state'
import { Cover, OpenTasks, Rating, TileBackground } from '@/components/ui'
import { bannerTile } from '@/lib/coverTiles'
import { ImportWorldBook } from '@/features/settings/WorldBookManager'
import { ImportCharacter } from '@/features/settings/CharacterManager'
import categories from '@/data/tags.json'
import { novelLengths, type NovelLength, type Persona } from '@/lib/types'

function Collection({ title, books }: { title: string; books: Book[] }) {
  const { setDetail } = useApp()
  const { t, authorLabel, genreLabel } = useI18n()
  if (!books.length) return null
  return <section className="collection">
    <h2>{title}</h2>
    <div className="book-grid">
      {books.map(book => <button key={book.id} className="book-tile" onClick={() => setDetail(book)}>
        <Cover book={book} />
        <span className="tile-info">
          <span className="tile-line"><strong>{book.title}</strong>{book.rating > 0 && <Rating book={book} />}</span>
          <span className="tile-meta">{genreLabel(book.genre)}<i>·</i>{book.chapters.length ? t('共 {0} 章', book.chapters.length) : authorLabel(book.author)}</span>
        </span>
      </button>)}
    </div>
  </section>
}

// Initialize once per app launch, including when Home is unmounted during navigation.
function startupBanner() {
  const seed = crypto.getRandomValues(new Uint32Array(1))[0]
  const key = 'shizi:banner:motif'
  try {
    const tile = bannerTile(seed, localStorage.getItem(key))
    localStorage.setItem(key, String(tile.index))
    return tile
  } catch {
    return bannerTile(seed)
  }
}
const banner = startupBanner()

export function Home() {
  const { allBooks, navigate } = useApp()
  const { t } = useI18n()
  const presets = allBooks.filter(b => b.source === 'preset')
  return <main className="wrap home-page">
    <div className="welcome" style={{ backgroundColor: banner.ground, color: banner.ink }}>
      <TileBackground tile={banner} banner />
      <h1>{t('柿子小说')}</h1>
      <p>{t('在书城选几个标签，AI 会为你构思九本小说。加入书架就能试读第一章，订阅后，主编和作家会按你的催更继续连载。')}</p>
      <button className="primary-btn" onClick={() => navigate('store')}>{t('去书城看看')}<ArrowRight size={17} /></button>
    </div>
    <Collection title={t('已订阅')} books={allBooks.filter(b => b.subscribed)} />
    <Collection title={t('首章试读')} books={allBooks.filter(b => b.source === 'shelf' && !b.subscribed)} />
    <Collection title={t('为你构思')} books={allBooks.filter(b => b.source === 'idea')} />
    <Collection title={t('编辑精选')} books={presets.slice(0, 6)} />
    <Collection title={t('人气推荐')} books={presets.slice(6)} />
  </main>
}

const groups = Object.keys(categories).filter(k => k !== '同人') as (keyof typeof categories)[]

export const TagBrowser = memo(function TagBrowser({ tags, toggle }: {
  tags: string[]; toggle: (tag: string) => void
}) {
  const { t, displayName } = useI18n()
  const [group, setGroup] = usePageState('category', groups[0])
  const nav = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const active = useRef(Math.max(0, groups.indexOf(group)))
  const panelWidth = useRef(0)

  function jumpTo(index: number) {
    const panel = list.current!
    panel.scrollTop = (panel.children[index] as HTMLElement).offsetTop
  }

  // 标签换行后按分类重新定位，不滚动外层页面。
  useLayoutEffect(() => {
    const panel = list.current!
    function align() {
      if (panelWidth.current !== panel.clientWidth) {
        panelWidth.current = panel.clientWidth
        jumpTo(active.current)
      }
      reveal(active.current)
    }
    align()
    const resize = new ResizeObserver(align)
    resize.observe(panel)
    return () => resize.disconnect()
  }, [])

  function reveal(index: number) {
    const menu = nav.current!
    const item = menu.children[index] as HTMLElement
    const top = item.offsetTop
    if (top < menu.scrollTop || top + item.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = top - (menu.clientHeight - item.offsetHeight) / 2
  }

  function syncGroup() {
    const panel = list.current!
    if (panelWidth.current !== panel.clientWidth) return
    let index = 0
    while (index + 1 < groups.length && (panel.children[index + 1] as HTMLElement).offsetTop <= panel.scrollTop + 1) index++
    if (active.current !== index) {
      active.current = index
      setGroup(groups[index])
      reveal(index)
    }
  }

  const sections = useMemo(() => groups.map(k => <section key={k} aria-label={displayName(k)}>
    <h2>{displayName(k)}</h2>
    <div className="tag-options">
      {[k, ...categories[k]].map(tag =>
        <button key={tag} aria-pressed={tags.includes(tag)} onClick={() => toggle(tag)}>{displayName(tag)}</button>)}
    </div>
  </section>), [tags, toggle, displayName])

  return <div className="tag-browser">
    <nav ref={nav} aria-label={t('作品分类')}>
      {groups.map((k, i) => <button key={k} aria-pressed={group === k} onClick={() => jumpTo(i)}>{displayName(k)}</button>)}
    </nav>
    <div className="tag-list" ref={list} onScroll={syncGroup}>{sections}</div>
  </div>
})

function toggleId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]
}

function CreatorPicker({ kind, people, selected, change }: {
  kind: 'author' | 'editor'; people: Persona[]; selected?: Persona; change: (value: string) => void
}) {
  const { t } = useI18n()
  return <fieldset className="creator-options" aria-label={t(kind === 'author' ? '指定写手' : '指定主编')}>
    <label>
      <input type="radio" name={kind} checked={!selected} onChange={() => change('')} />
      {t('随机分配')}
    </label>
    {people.filter(p => p.enabled !== false).map(p => <label key={p.name} title={p.personality || p.style}>
      <input type="radio" name={kind} checked={selected?.name === p.name} onChange={() => change(p.name)} />
      {p.name}
    </label>)}
  </fieldset>
}

export function Store() {
  const { aiSettings, route, ideas, shelfBooks, setDiscoveries, setDetail, navigate, generating, runTask, tasks, prefs: { immersive } } = useApp()
  const { t, diagnostic, displayName } = useI18n()
  const [tags, setTags] = usePageState<string[]>('tags', route.query ? [route.query] : [])
  const books = aiSettings.world_books ?? []
  const [selected, setSelected] = usePageState<string[]>('worldBookIds', [])
  const chosen = books.filter(b => b.enabled && selected.includes(b.id))
  const cards = aiSettings.character_cards ?? []
  const [ids, setIds] = usePageState<string[]>('characterIds', [])
  const actors = cards.filter(c => c.enabled && ids.includes(c.id))
  const [authorName, setAuthor] = usePageState('storeAuthor', '')
  const [editorName, setEditor] = usePageState('storeEditor', '')
  const [length, setLength] = usePageState<NovelLength | ''>('storeLength', '')
  const { authors, editors } = aiSettings.library
  const author = authors.find(p => p.enabled !== false && p.name === authorName)
  // 保留普通模式的历史选择，沉浸模式下仅由后端从已启用的主编中分配。
  const editor = immersive ? undefined : editors.find(p => p.enabled !== false && p.name === editorName)
  const [savedPanel, setPanel] = usePageState<'world' | 'characters' | 'author' | 'editor' | 'length' | ''>('storePanel', '')
  const panel = immersive && savedPanel === 'editor' ? '' : savedPanel
  const latest = tasks.find(task => task.kind === 'search' && task.state === 'done' && !task.superseded)?.id
  const [collapsed, collapse] = usePageState('tagsCollapsed', location.hash.endsWith('?tab=results') || (!!latest && !route.query))
  const folded = collapsed && !!ideas.length
  const previous = useRef(latest)
  useLayoutEffect(() => {
    // 也处理搜索期间离开书城又返回，结果由原页面的后台任务提交的情况。
    if (latest && previous.current !== latest) collapse(true)
    previous.current = latest
  }, [latest, collapse])
  const toggleBook = (id: string) => setSelected(old => toggleId(old, id))
  const toggleActor = (id: string) => setIds(old => toggleId(old, id))
  const tagInput = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const field = tagInput.current
    if (field) field.scrollTop = field.scrollHeight
  }, [tags.length, chosen.length, actors.length, folded])
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const busy = !!generating.search
  const toggle = useCallback((tag: string) => {
    setTags(old => old.includes(tag) ? old.filter(x => x !== tag) : [...old, tag])
  }, [setTags])
  function commit() {
    const next = [...new Set([...tags, ...input.trim().split(/[,，、\s]+/).filter(Boolean)])]
    setTags(next)
    setInput('')
    return next
  }
  async function search() {
    const next = [...new Set([...commit(), ...chosen.map(b => b.name), ...actors.map(c => c.name)])]
    if (busy || !next.length) return
    setError('')
    try {
      const results = await runTask({ key: 'search', kind: 'search', title: next.join(' · ') },
        channel => backend.searchBooks(next, chosen.map(b => b.id), actors.map(c => c.id),
          { author: author?.name, editor: editor?.name, length: length || undefined }, channel))
      if (!results?.length) return
      setDiscoveries(results)
      collapse(true)
      if (tagInput.current) window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e) { setError(diagnostic(String(e))) }
  }
  return <main className="wrap sub-page store-page">
    {folded ? <div className="store-summary">
      <h1>{t('书城')}</h1>
      <span className="truncate muted">{[...tags.map(displayName), ...chosen.map(b => b.name), ...actors.map(c => c.name)].join(' · ') || ideas[0].novel_info?.tags.join(' · ')}</span>
      <button className="text-action" aria-expanded="false" onClick={() => collapse(false)}>{t('展开标签')}<ChevronDown size={16} /></button>
    </div> : <div className="store-picker">
      <form className="tag-search" onSubmit={e => { e.preventDefault(); void search() }}>
        <h1>{t('书城')}</h1>
        <div className="tag-input" ref={tagInput}>
          {tags.map(tag => <button type="button" key={tag} onClick={() => toggle(tag)}>{displayName(tag)}<X size={14} /></button>)}
          {chosen.map(book => <button type="button" key={book.id} onClick={() => toggleBook(book.id)}>
            {book.name}<X size={14} />
          </button>)}
          {actors.map(card => <button type="button" key={card.id} onClick={() => toggleActor(card.id)}>
            <ContactRound size={14} />{card.name}<X size={14} />
          </button>)}
          <input aria-label={t('选择标签或输入自定义标签')} placeholder={t('选择标签或输入自定义标签')} value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (['Enter', ',', '，', '、'].includes(e.key) && input.trim()) { e.preventDefault(); commit() }
              if (e.key === 'Backspace' && !input) {
                if (actors.length) toggleActor(actors[actors.length - 1].id)
                else if (chosen.length) toggleBook(chosen[chosen.length - 1].id)
                else setTags(tags.slice(0, -1))
              }
            }} />
        </div>
        <button className="primary-btn" disabled={busy || (!tags.length && !chosen.length && !actors.length && !input.trim())}>
          {busy ? <Loader2 className="animate-spin" size={17} /> : <Search size={17} />}{t('搜索')}
        </button>
      </form>
      <InteractionHint className="muted text-sm">{t('可跨分类多选，按回车添加标签。搜索会根据你的阅读喜好生成九本新书。')}</InteractionHint>
      <div aria-live="polite" className="store-status">
        {busy && <p className="muted">{generating.search} <OpenTasks /></p>}
        {error && <div className="task-error">{error} <button onClick={() => void search()}>{t('重试')}</button> <button onClick={() => navigate('settings?tab=model')}>{t('模型设置')}</button></div>}
      </div>
      <div className="store-sources">
        <div className="source-tabs">
          <button aria-expanded={panel === 'world'} onClick={() => setPanel(panel === 'world' ? '' : 'world')}>
            <BookOpen size={17} />{t('同人')}{!!chosen.length && <small>{chosen.length}</small>}<ChevronDown size={15} />
          </button>
          <button aria-expanded={panel === 'characters'} onClick={() => setPanel(panel === 'characters' ? '' : 'characters')}>
            <ContactRound size={17} />{t('指定角色')}{!!actors.length && <small>{actors.length}</small>}<ChevronDown size={15} />
          </button>
          <button aria-expanded={panel === 'author'} onClick={() => setPanel(panel === 'author' ? '' : 'author')}>
            <Feather size={17} />{t('指定写手')}{author && <small>{author.name}</small>}<ChevronDown size={15} />
          </button>
          {!immersive && <button aria-expanded={panel === 'editor'} onClick={() => setPanel(panel === 'editor' ? '' : 'editor')}>
            <BookUser size={17} />{t('指定主编')}{editor && <small>{editor.name}</small>}<ChevronDown size={15} />
          </button>}
          <button aria-expanded={panel === 'length'} onClick={() => setPanel(panel === 'length' ? '' : 'length')}>
            <Library size={17} />{t('指定篇幅')}{length && <small>{t(length)}</small>}<ChevronDown size={15} />
          </button>
          {!!ideas.length && !busy && <button className="ml-auto" onClick={() => collapse(true)}>{t('收起标签')}</button>}
        </div>
        {panel === 'length' && <div className="source-panel">
          <fieldset className="creator-options" aria-label={t('指定篇幅')}>
            {(['', ...novelLengths] as const).map(value => <label key={value}>
              <input type="radio" name="length" checked={length === value} onChange={() => setLength(value)} />
              {t(value || '随机分配')}
            </label>)}
          </fieldset>
        </div>}
        {(panel === 'author' || panel === 'editor') && <div className="source-panel">
          {panel === 'author'
            ? <CreatorPicker kind="author" people={authors} selected={author} change={setAuthor} />
            : <CreatorPicker kind="editor" people={editors} selected={editor} change={setEditor} />}
        </div>}
        {(panel === 'world' || panel === 'characters') && <div className="source-panel">
          {(panel === 'world' || !immersive) && <div className="flex items-center gap-4 flex-wrap">
            {panel === 'world' ? <ImportWorldBook onImport={id => setSelected(old => [...new Set([...old, id])])} />
              : <ImportCharacter onImport={toggleActor} />}
            <button className="text-action text-sm" onClick={() => navigate('settings?tab=' + panel)}>
              {t(panel === 'world' ? '世界书管理' : '角色卡管理')}
            </button>
          </div>}
          <div className="tag-options">
            {panel === 'world' ? books.map(b => <button key={b.id} disabled={!b.enabled}
              aria-pressed={b.enabled && selected.includes(b.id)} onClick={() => toggleBook(b.id)}>{b.name}</button>)
              : cards.map(c => <button key={c.id} disabled={!c.enabled} title={c.personality}
                aria-pressed={c.enabled && ids.includes(c.id)} onClick={() => toggleActor(c.id)}>
                {c.name}{c.source && <small> · {c.source}</small>}
              </button>)}
            {!(panel === 'world' ? books : cards).length && <span className="muted text-sm">
              {t(panel === 'world' ? '尚未导入世界书' : '可从已订阅的书籍详情收藏角色，或导入角色卡。')}
            </span>}
          </div>
        </div>}
      </div>
      <TagBrowser tags={tags} toggle={toggle} />
    </div>}
    {!!ideas.length && <section className="ideas" aria-live="polite">
      <h2>{t('为你构思')}</h2>
      <div className="ideas-grid">
        {ideas.map(book => <button className="idea" key={book.id} onClick={() => setDetail(book)}>
          <strong><Cover book={shelfBooks.find(saved => sameBook(saved, book)) ?? book} />{book.title}</strong>
          <span>{book.novel_info?.protagonist}</span>
          <p>{book.intro}</p>
          {book.novel_info && <div className="idea-creators">
            {t('写手')} {book.author}{!immersive && <> · {t('主编')} {book.novel_info.editor.name}</>} · {t(book.novel_info.length)}
          </div>}
          <small>{book.novel_info?.tags.join(' · ')}</small>
        </button>)}
      </div>
    </section>}
  </main>
}
