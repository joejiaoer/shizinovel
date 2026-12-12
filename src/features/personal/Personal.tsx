// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import { useState } from 'react'
import {
  Bookmark,
  ChevronRight,
  History,
  Highlighter,
  MessageCircle,
  PencilLine,
  Settings,
  SlidersHorizontal,
  Trash2,
  Users,
  ContactRound,
} from 'lucide-react'
import { useI18n, useApp, usePageState, type Note } from '@/state'
import { CharacterManager } from '@/features/settings/CharacterManager'
import { AvatarPicker } from '@/components/AvatarPicker'
import { Avatar, Confirm, Cover, Empty, Modal } from '@/components/ui'
import { CreatorManager } from './CreatorManager'

function EditProfile({ close }: { close: () => void }) {
  const { t } = useI18n()
  const { profile, setProfile, notify } = useApp()
  const [draft, setDraft] = useState(profile)
  return (
    <Modal title={t('编辑资料')} onClose={close} className="edit-modal">
      <h2 className="modal-title">{t('编辑资料')}</h2>
      <form onSubmit={(event) => {
        event.preventDefault()
        if (!draft.name.trim()) return
        setProfile({ ...draft, name: draft.name.trim(), bio: draft.bio.trim() })
        close()
        notify(t('资料已更新'))
      }}>
        <AvatarPicker value={draft.avatar} onChange={avatar => setDraft({ ...draft, avatar })} />
        <label>{t('昵称')}<input data-focus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={16} required /></label>
        <label>{t('个人简介')}<input value={draft.bio} onChange={(e) => setDraft({ ...draft, bio: e.target.value })} maxLength={50} placeholder={t('写一句喜欢的话')} /></label>
        <div className="flex justify-end gap-3 mt-6">
          <button className="outline-btn" type="button" onClick={close}>{t('取消')}</button>
          <button className="primary-btn" disabled={!draft.name.trim()}>{t('保存')}</button>
        </div>
      </form>
    </Modal>
  )
}

function Preferences() {
  const { t } = useI18n()
  const { profile, setProfile, notify } = useApp()
  const [preferences, setPreferences] = useState(profile.preferences)
  const [taboos, setTaboos] = useState(profile.taboos)

  return (
    <div className="profile-preferences">
      <section className="rounded-2xl grid gap-4" style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}>
        <h3 className="font-semibold text-base">{t('口味设置（AI 创作与推书会优先遵守）')}</h3>
        <label className="grid gap-1.5 text-sm">
          <span>{t('【偏好】喜欢的元素、文风与节奏')}</span>
          <textarea
            rows={2}
            className="w-full px-3.5 py-2.5 rounded-xl text-sm"
            style={{ border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)' }}
            value={preferences}
            onChange={(e) => setPreferences(e.target.value)}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          <span>{t('【雷区】明确不想出现的情节或设定')}</span>
          <textarea
            rows={2}
            className="w-full px-3.5 py-2.5 rounded-xl text-sm"
            style={{ border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)' }}
            value={taboos}
            onChange={(e) => setTaboos(e.target.value)}
          />
        </label>
        <div className="flex justify-end">
          <button
            type="button"
            className="primary-btn"
            style={{ minHeight: 36, fontSize: 13 }}
            onClick={() => {
              setProfile({ ...profile, preferences: preferences.trim(), taboos: taboos.trim() })
              notify(t('已保存偏好与雷区'))
            }}
          >
            {t('保存偏好与雷区')}
          </button>
        </div>
      </section>
    </div>
  )
}

function ReadingHistory() {
  const { t, chapterLabel, timeAgo } = useI18n()
  const { historyIds, progress, setProgress, read, notify, getBook } = useApp()
  const [clear, setClear] = useState(false)
  if (!historyIds.length) return <Empty label={t('暂无阅读记录')} />
  return (
    <div className="profile-items">
      {historyIds.map((id) => {
        const book = getBook(id)
        const item = progress[id]
        const chapterObj = book.chapters[item.chapter] ?? book.chapters[0]
        return (
          <button className="history-row" onClick={() => read(id)} key={id}>
            <Cover book={book} />
            <span className="flex flex-col gap-1.5 min-w-0">
              <strong>{book.title}</strong>
              <span className="muted truncate text-sm">{chapterLabel(item.chapter)} · {chapterObj?.title ?? t('正文')}</span>
              <small className="muted">{timeAgo(item.time)}</small>
            </span>
            <span className="history-read">{t('继续阅读')}<ChevronRight size={16} /></span>
          </button>
        )
      })}
      <button className="text-action ml-auto mt-6" onClick={() => setClear(true)}><Trash2 size={15} />{t('清空阅读记录')}</button>
      {clear && <Confirm title={t('清空阅读记录')} text={t('阅读进度将同时清除。书架中的书籍、书签、划线和评论不受影响。')} label={t('清空')}
        accept={() => { setProgress({}); notify(t('已清空阅读记录')) }} cancel={() => setClear(false)} />}
    </div>
  )
}

function Bookmarks() {
  const { t, chapterLabel } = useI18n()
  const { bookmarks, setBookmarks, read, notify, getBook } = useApp()
  if (!bookmarks.length) return <Empty label={t('在阅读时点按书签图标，即可在这里找到章节')} />
  return (
    <div className="profile-items">
      {bookmarks.map((mark) => {
        const { book, chapter } = mark
        const item = getBook(book)
        return (
          <div className="saved-item" key={`${book}-${chapter}`}>
            <button className="text-left flex-1 min-w-0 hover-accent" onClick={() => read(book, chapter, 'top')}>
              <strong className="block">{item.title}</strong>
              <span className="block text-sm mt-2 muted">{chapterLabel(chapter)} · {item.chapters[chapter]?.title ?? t('正文')}</span>
            </button>
            <button className="icon-btn accent" aria-label={t('移除书签')} onClick={() => {
              setBookmarks(bookmarks.filter((other) => other !== mark))
              notify(t('已移除书签'))
            }}><Bookmark fill="currentColor" size={20} /></button>
          </div>
        )
      })}
    </div>
  )
}

function SavedNotes({ passages }: { passages: boolean }) {
  const { t, chapterLabel, timeAgo } = useI18n()
  const { notes, removeNote, read, getBook } = useApp()
  const [removing, setRemoving] = useState<Note | null>(null)
  const items = notes.filter((note) => passages ? note.passage : note.text)
  if (!items.length) return <Empty label={passages ? t('选中正文后，划线与划线评论都会收在这里') : t('还没有发表过评论')} />
  return (
    <div className="profile-items note-cards">
      {items.map((note) => <div className="saved-item" key={note.id}>
        <button className="text-left flex-1 min-w-0" onClick={() => read(note.book, note.chapter, `note-${note.id}`)}>
          <span className="muted text-sm">{getBook(note.book).title} · {chapterLabel(note.chapter)} · {timeAgo(note.time)}</span>
          {note.passage && <span className="quote line-clamp-3 mt-3">{note.passage.quote}</span>}
          {note.text && <span className="user-text block mt-3">{note.text}</span>}
        </button>
        <button className="icon-btn muted" aria-label={t('删除')} onClick={() => setRemoving(note)}><Trash2 size={17} /></button>
      </div>)}
      {removing && <Confirm title={removing.text ? t('删除评论') : t('删除划线')} text={t('删除后将无法恢复，是否继续？')} label={t('删除')} cancel={() => setRemoving(null)}
        accept={() => { removeNote(removing.id); setRemoving(null) }} />}
    </div>
  )
}

export function Profile() {
  const { t } = useI18n()
  const { profile, navigate } = useApp()
  const [editing, setEditing] = useState(false)
  const [tab, setTab] = usePageState('profileTab', 0)
  const tabs = [
    [0, '我的偏好', SlidersHorizontal, <Preferences />],
    [1, '主编与作者管理', Users, <CreatorManager />],
    [6, '我的角色', ContactRound, <CharacterManager />],
    [2, '阅读记录', History, <ReadingHistory />],
    [3, '我的书签', Bookmark, <Bookmarks />],
    [4, '我的划线', Highlighter, <SavedNotes passages />],
    [5, '我的评论', MessageCircle, <SavedNotes passages={false} />],
  ] as const
  const current = tabs.find(([id]) => id === tab) ?? tabs[0]
  return (
    <main className="wrap sub-page profile-page">
      <div className="page-head">
        <h1>{t('个人中心')}</h1>
        <button className="text-action" onClick={() => navigate('settings')}><Settings size={18} />{t('设置')}</button>
      </div>
      <div className="profile-header">
        <Avatar id={profile.avatar} size={90} />
        <div className="profile-copy">
          <h2>{profile.name}</h2>
          {profile.bio && <p>{profile.bio}</p>}
        </div>
        <button className="outline-btn" onClick={() => setEditing(true)}><PencilLine size={16} />{t('编辑资料')}</button>
      </div>
      <nav className="profile-tabs" aria-label={t('我的阅读')}>
        {tabs.map(([id, name, Icon]) => <button key={id} aria-pressed={current[0] === id}
          onClick={() => setTab(id)}>
          <Icon size={20} aria-hidden />
          <span>{t(name)}</span>
        </button>)}
      </nav>
      <div key={current[0]} className="profile-panel">{current[3]}</div>
      {editing && <EditProfile close={() => setEditing(false)} />}
    </main>
  )
}
