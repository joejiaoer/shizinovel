// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { randomAvatar } from '@/lib/avatar'
import { InteractionHint } from '@/components/InteractionHint'
import { CharacterFields, samePersona } from '@/features/settings/PresetLibrary'
import { useApp, useI18n } from '@/state'
import type { Persona } from '@/lib/types'
import { Avatar, Modal, ReadingSwitch } from '@/components/ui'

type Group = 'editors' | 'authors'

export function CreatorManager() {
  const { t } = useI18n()
  const { prefs } = useApp()
  return <div className="creator-manager">
    <InteractionHint className="muted text-sm mb-5">
      {t('书城可分别指定写手、主编和篇幅，未指定的项目按书随机分配。')}
    </InteractionHint>
    <div className="grid md:grid-cols-2 gap-5 items-start">
      {!prefs.immersive && <CreatorList group="editors" />}
      <CreatorList group="authors" />
    </div>
  </div>
}

function CreatorInfo({ person, editor = false }: { person: Persona; editor?: boolean }) {
  return <>
    <Avatar id={person.avatar} size={44} />
    <span className="min-w-0">
      <strong className="block truncate">{person.name}</strong>
      <span className="block truncate muted text-sm">{person.personality || person.style || (!editor && person.preference)}</span>
    </span>
  </>
}

function AuthorFollows({ authors, toggle }: {
  authors: Persona[]; toggle: (author: Persona, enabled: boolean) => void
}) {
  const { t } = useI18n()
  return <>{[true, false].map(following => {
    const people = authors.filter(p => (p.enabled !== false) === following)
    const title = t(following ? '我的关注' : '作者推荐')
    const action = t(following ? '取消关注' : '关注')
    return <section key={title} className="creator-list" aria-label={title}>
      <header><h2>{title} <small>{people.length}</small></h2></header>
      {!following && !people.length && <p className="muted text-sm py-4">{t('已关注全部作者')}</p>}
      <ul>
        {people.map(person => <li key={person.name}>
          <div className="creator-info"><CreatorInfo person={person} /></div>
          <button className={following ? 'outline-btn' : 'primary-btn'} aria-label={action + ' ' + person.name}
            onClick={() => toggle(person, !following)}>{action}</button>
        </li>)}
      </ul>
    </section>
  })}</>
}

function CreatorList({ group }: { group: Group }) {
  const { t } = useI18n()
  const { aiSettings: { library }, setAiSettings, notify, profile, setProfile, prefs } = useApp()
  const [editing, setEditing] = useState<Persona | 'new' | null>(null)
  const list = library[group]
  const enabled = list.filter(p => p.enabled !== false).length
  const editor = group === 'editors'
  const title = t(editor ? '主编' : '作者')
  const add = t(editor ? '新增主编' : '新增作者')
  const profileKey = editor ? 'custom_editor' : 'custom_author'
  const current = profile[profileKey]

  function save(next: Persona[]) {
    setAiSettings(s => ({ ...s, library: { ...s.library, [group]: next } }))
  }

  function toggle(person: Persona, checked: boolean) {
    if (!checked && enabled === 1) {
      notify(t('请至少开启一位主编和一位作者。'))
      return
    }
    save(list.map(p => p === person ? { ...p, enabled: checked } : p))
  }

  function submit(person: Persona) {
    if (editing === 'new') {
      save([person, ...list])
    } else if (editing) {
      save(list.map(p => p === editing ? person : p))
      if (samePersona(current, editing)) setProfile(s => ({ ...s, [profileKey]: person }))
    }
    setEditing(null)
  }

  if (prefs.immersive) return <AuthorFollows authors={list} toggle={toggle} />

  return <section className="creator-list" aria-label={title}>
    <header className="flex items-center justify-between gap-3">
      <h2>{title} <small>{enabled} / {list.length}</small></h2>
      <button className="outline-btn" onClick={() => setEditing('new')}><Plus size={15} />{add}</button>
    </header>
    <ul>
      {list.map(person => <li key={person.name}>
        <button className="creator-info" onClick={() => setEditing(person)}>
          <CreatorInfo person={person} editor={editor} />
        </button>
        <ReadingSwitch label={person.name} checked={person.enabled !== false} onChange={value => toggle(person, value)} />
      </li>)}
    </ul>
    {editing && <CreatorForm editor={editor} list={list} original={editing === 'new' ? null : editing}
      current={current} submit={submit} close={() => setEditing(null)} />}
  </section>
}

function CreatorForm({ editor, list, original, current, submit, close }: {
  editor: boolean
  list: Persona[]
  original: Persona | null
  current: Persona
  submit: (person: Persona) => void
  close: () => void
}) {
  const { t } = useI18n()
  const title = original ? t(editor ? '定制主编' : '定制作者') : t(editor ? '新增主编' : '新增作者')
  const [draft, setDraft] = useState<Persona>(() => original ?? {
    role: editor ? '主编' : '作者', name: '', avatar: randomAvatar(), enabled: true,
    personality: '', style: '', preference: '',
  })
  const name = draft.name.trim()
  const duplicate = list.some(p => p !== original && p.name.trim() === name)
  const canLoad = !original && !list.some(p => samePersona(p, current))

  return <Modal title={title} onClose={close} className="creator-modal">
    <h2 className="modal-title">{title}</h2>
    <form className="character-detail grid gap-3" onSubmit={e => {
      e.preventDefault()
      if (name && !duplicate) submit({ ...draft, name })
    }}>
      {canLoad && <button className="text-action justify-self-start" type="button"
        onClick={() => setDraft({ ...current, enabled: true })}>{t('载入定制人设')}</button>}
      <CharacterFields actor={draft} editor={editor} rename={name => setDraft({ ...draft, name })}
        invalid={duplicate || (draft.name && !name) ? draft.name : null}
        update={next => { if ('style' in next) setDraft(next) }} />
      <div className="flex justify-end gap-3 mt-2">
        <button className="outline-btn" type="button" onClick={close}>{t('取消')}</button>
        <button className="primary-btn" disabled={!name || duplicate}>{t('保存')}</button>
      </div>
    </form>
  </Modal>
}
