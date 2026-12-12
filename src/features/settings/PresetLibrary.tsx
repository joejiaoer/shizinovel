// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react'
import { Check, ChevronLeft, CircleAlert, Plus, Search, Trash2 } from 'lucide-react'
import { useApp, useI18n } from '@/state'
import { randomAvatar, sameAvatar } from '@/lib/avatar'
import { AvatarPicker } from '@/components/AvatarPicker'
import { Avatar } from '@/components/ui'
import type { Persona, PersonaLibrary } from '@/lib/types'
import categories from '@/data/tags.json'

const primaryTags = Object.keys(categories)

type Group = keyof PersonaLibrary
type Character = Persona | PersonaLibrary['wanderers'][number]
const groups = { editors: '主编', authors: '写手', wanderers: '游荡读者' } as const

export function samePersona(a: Persona, b: Persona) {
  return a.name === b.name && sameAvatar(a.avatar, b.avatar) && a.personality === b.personality
    && a.style === b.style && a.preference === b.preference
}

export function CharacterFields({ actor, editor, update, rename, invalid, onBlur }: {
  actor: Character
  editor: boolean
  update: (next: Character) => void
  rename: (name: string) => void
  invalid: string | null
  onBlur?: () => void
}) {
  const { t, displayName } = useI18n()
  const guest = 'focus' in actor
  return <>
    <AvatarPicker value={actor.avatar} onChange={avatar => update({ ...actor, avatar })} />
    <label>{t('名称')}
      <input data-focus required value={invalid ?? actor.name} onChange={e => rename(e.target.value)} aria-invalid={invalid !== null}
        onBlur={onBlur} />
    </label>
    {invalid !== null && <p className="text-xs" role="alert">{t('请填写不重复的名称，留空或重名不会保存。')}</p>}
    <label>{t(editor ? '主编性格' : guest ? '读者性格' : '作家性格')}
      <textarea rows={2} value={actor.personality} onChange={e => update({ ...actor, personality: e.target.value })} />
    </label>
    {'focus' in actor ? <>
      <fieldset className="grid grid-cols-3 gap-2 min-w-0">
        <legend className="mb-2">{t('一级标签（固定三类）')}</legend>
        {actor.primary_tags.map((tag, i) => <select key={i} className="min-w-0 w-full"
          aria-label={t('一级标签（固定三类）') + ' ' + (i + 1)} value={tag}
          onChange={e => update({ ...actor, primary_tags: actor.primary_tags.map((v, j) => j === i ? e.target.value : v) })}>
          {primaryTags.map(value => <option key={value} value={value} disabled={value !== tag && actor.primary_tags.includes(value)}>{displayName(value)}</option>)}
        </select>)}
      </fieldset>
      <label>{t('阅读偏好')}
        <textarea rows={3} value={actor.focus} onChange={e => update({ ...actor, focus: e.target.value })} />
      </label>
    </> : <>
      <label>{t(editor ? '主编风格' : '作家文风')}
        <textarea rows={Math.min(9, Math.max(3, actor.style.split('\n').length))} value={actor.style}
          onChange={e => update({ ...actor, style: e.target.value })} />
      </label>
      {!editor && <label>{t('作家偏好')}
        <textarea rows={2} value={actor.preference} onChange={e => update({ ...actor, preference: e.target.value })} />
      </label>}
    </>}
  </>
}

export function PresetLibrary({ close }: { close: () => void }) {
  const { t } = useI18n()
  const { aiSettings: { library }, prefs: { immersive } } = useApp()
  const [selected, choose] = useState<Group>('editors')
  const group = immersive && selected === 'editors' ? 'authors' : selected
  return <>
    <div className="prompt-head">
      <button className="text-action" onClick={close}><ChevronLeft size={17} />{t('提示词设置')}</button>
      <strong className="library-min"><CircleAlert size={16} />{t('每一项至少需要一个角色')}</strong>
    </div>
    <h2>{t('编辑预置角色')}</h2>
    <div className="library-groups">
      {(Object.keys(groups) as Group[]).filter(key => !immersive || key !== 'editors').map(key => <button key={key} aria-pressed={group === key}
        onClick={() => choose(key)}>{t(groups[key])} <small>{library[key].length}</small></button>)}
    </div>
    <CharacterGroup key={group} group={group} />
  </>
}

function CharacterGroup({ group }: { group: Group }) {
  const { t } = useI18n()
  const { aiSettings: { library }, setAiSettings, profile, setProfile, notify } = useApp()
  const list: Character[] = library[group]
  const editor = group === 'editors'
  const guest = group === 'wanderers'
  const current = editor ? profile.custom_editor : profile.custom_author
  const [index, select] = useState(() => Math.max(0, list.findIndex(p => 'style' in p && samePersona(current, p))))
  const [query, search] = useState('')
  const [invalid, setInvalid] = useState<string | null>(null)
  const [removing, confirm] = useState(false)
  const actor = list[index] ?? list[0]
  const active = 'style' in actor && samePersona(current, actor)
  const results = list.map((p, i) => ({ p, i })).filter(({ p }) =>
    Object.values(p).join(' ').toLowerCase().includes(query.trim().toLowerCase()))

  function focus(i: number) {
    select(i)
    setInvalid(null)
    confirm(false)
  }
  function assign(person: Persona) {
    setProfile(prev => ({ ...prev, [editor ? 'custom_editor' : 'custom_author']: person }))
  }
  function save(next: Character[]) {
    if (next.length) setAiSettings(s => ({ ...s, library: { ...s.library, [group]: next } }))
  }
  function update(next: Character) {
    save(list.map((p, i) => i === index ? next : p))
    if (active && 'style' in next) assign(next)
    confirm(false)
  }
  function rename(name: string) {
    const key = name.trim()
    if (!key || list.some((p, i) => i !== index && p.name.trim() === key)) {
      setInvalid(name)
      return
    }
    setInvalid(null)
    update({ ...actor, name })
  }
  function add() {
    let n = list.length + 1
    const base = t('新角色')
    while (list.some(p => p.name === base + n)) n++
    const basic = { name: base + n, avatar: randomAvatar(), personality: '' }
    const next = guest ? { ...basic, id: 'wander-' + crypto.randomUUID(), focus: '', primary_tags: primaryTags.slice(0, 3) }
      : { ...basic, role: editor ? '主编' : '作者', style: '', preference: '' }
    save([next, ...list])
    search('')
    focus(0)
  }
  function remove() {
    if (list.length <= 1) return
    const next = list.filter((_, i) => i !== index)
    if (!guest && !next.some(p => 'style' in p && p.enabled !== false)) {
      notify(t('请至少开启一位主编和一位作者。'))
      confirm(false)
      return
    }
    save(next)
    if (active && 'style' in next[0]) assign(next[0])
    search('')
    focus(0)
  }
  return <div className="workbench library-body">
    <div className="grid gap-3 min-w-0">
      <div className="character-search">
        <Search size={16} />
        <input type="search" placeholder={t('搜索角色')} aria-label={t('搜索角色')} value={query}
          onChange={e => search(e.target.value)} />
      </div>
      <button className="outline-btn" onClick={add}><Plus size={15} />{t('新增角色')}</button>
      <div className="character-list">
        {results.map(({ p, i }) => <button key={'id' in p ? p.id : i} aria-pressed={index === i} onClick={() => focus(i)}>
          <Avatar id={p.avatar} size={32} />
          <span className="min-w-0">
            <strong>{p.name}</strong>
            <small>{'focus' in p ? p.id : p.personality || p.style}</small>
          </span>
          {'style' in p && samePersona(current, p) && <Check size={15} />}
        </button>)}
        {!results.length && <p className="text-sm muted">{t('没有匹配的角色')}</p>}
      </div>
    </div>
    <div className="character-detail grid gap-4 min-w-0">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar id={actor.avatar} size={48} />
        <div className="min-w-0 flex-1">
          <strong className="block truncate">{actor.name}</strong>
          <small className="muted block truncate" title={'id' in actor ? actor.id : undefined}>{'id' in actor ? actor.id : t(groups[group])}</small>
        </div>
        {'style' in actor && <button className="outline-btn" disabled={active} onClick={() => assign(actor)}>
          {active && <Check size={15} />}{t(active ? '使用中' : '设为当前角色')}
        </button>}
      </div>
      <p className="text-xs leading-5 muted">{t(guest ? '修改自动保存。游荡读者只参与匹配任一所选一级标签的书，可被抽为主要读者或参与回复。改名不改变 ID。'
        : '修改自动保存。当前角色用于预置书和导入文本，书城新书可从已开启的名单中指定人选。')}</p>
      <CharacterFields key={list.length + '-' + index} actor={actor} editor={editor} update={update} rename={rename} invalid={invalid}
        onBlur={() => { setInvalid(null); if (actor.name.trim() !== actor.name) rename(actor.name.trim()) }} />
      <div className="flex flex-wrap gap-3 items-center justify-end">
        {removing && <><span className="text-xs">{t(active ? '删除后将启用列表中的第一位角色。' : '确认删除这个角色？')}</span>
          <button className="text-action" onClick={() => confirm(false)}>{t('取消')}</button></>}
        <button className="text-action" disabled={list.length <= 1} onClick={() => removing ? remove() : confirm(true)}>
          <Trash2 size={15} />{t(removing ? '确认删除' : '删除角色')}
        </button>
      </div>
    </div>
  </div>
}
