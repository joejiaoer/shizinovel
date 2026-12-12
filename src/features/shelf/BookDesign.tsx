// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from 'react'
import { ArrowUp, ChevronLeft, Pencil, Save } from 'lucide-react'
import { InteractionHint } from '@/components/InteractionHint'
import { Cover } from '@/components/ui'
import { backend, isTauriRuntime } from '@/lib/backend'
import { useApp, useI18n } from '@/state'
import { novelLengths, type BackendBook, type NovelInfo, type NovelLength } from '@/lib/types'
import { CustomContentView } from './CustomContentView'
import { OutlineMap, type OutlineSelection } from './OutlineMap'
import '@/styles/outline.css'

const eventFields = [
  ['opening', '开局时局'], ['mainline', '明线'], ['decision', '关键抉择'], ['ending', '结束时局'],
] as const

export function BookDesign({ book, close }: { book: BackendBook; close: () => void }) {
  const { t, chapterLabel, diagnostic } = useI18n()
  const { upsertBackendBook, generating, prefs } = useApp()
  const [draft, setDraft] = useState<NovelInfo>(() => structuredClone(book.novel_info ?? {
    title: book.title, length: '短篇', tags: [book.genre], summary: book.intro, protagonist: '', opening_title: book.chapters[0]?.title ?? '',
    editor: book.personas.editor, author: { ...book.personas.author, name: book.author },
  }))
  const [written] = useState(book.chapters.length)
  const [focus, setFocus] = useState<OutlineSelection>({ view: 'event', volume: 0 })
  const [editing, setEditing] = useState(false)
  const inspector = useRef<HTMLElement>(null)
  const workspace = useRef<HTMLDivElement>(null)
  const { view, volume: vi, section: si = 0, story: gi = 0, chapter: ci = 0 } = focus
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [status, setStatus] = useState('')
  const locked = saving || !!generating[book.id]
  const plan = draft.plan
  const volume = plan?.volumes[vi]
  const section = volume?.sections[si]
  const story = section?.stories[gi]
  const chapter = story?.chapters[ci]
  const sectionName = t('第 {0} 节', si + 1)
  const heading = {
    event: t('大事件') + (plan && !editing ? ' · ' + plan.outline[vi].title : ''),
    section: section?.title, story: t('小故事') + ' ' + (gi + 1),
    chapter: chapter && chapterLabel(chapter.chapter - 1) + ' · ' + chapter.title,
    cast: t('角色设计'), opening: t('首章人设'), secrets: t('暗线 · 展开含剧透'),
  }[view]

  function choose(next: OutlineSelection) {
    setFocus(next)
    const target = inspector.current
    if (target && (window.matchMedia('(max-width: 900px)').matches || target.getBoundingClientRect().top < 100)) {
      requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }))
    }
  }

  function field(label: string, value: string, apply: (next: NovelInfo, text: string) => void, rows = 3) {
    if (plan && (!editing || view === 'opening')) return <div className="design-entry">
      <small>{label}</small><p>{value || '—'}</p>
    </div>
    return <label>{label}
      <textarea disabled={locked} rows={rows} value={value} onChange={e => {
        const next = structuredClone(draft)
        apply(next, e.target.value)
        setDraft(next)
        setDirty(true)
        setStatus('')
      }} />
    </label>
  }
  async function save() {
    setSaving(true)
    try {
      const updated = isTauriRuntime() ? await backend.saveDesign(book.id, draft, written) : { ...book, novel_info: draft }
      upsertBackendBook(updated)
      setDirty(false)
      setEditing(false)
      setDiscard(false)
      setStatus(t('已保存'))
    } catch (e) { setStatus(diagnostic(String(e))) }
    finally { setSaving(false) }
  }
  const opening = draft.opening_cast
  function openingMember(d: NovelInfo, i: number) {
    const cast = d.opening_cast!
    return i === 0 ? cast.protagonist : cast.supporting[i - 1]
  }
  const openingProfiles = opening && [opening.protagonist, ...opening.supporting].map((member, i) =>
    <details key={i} open={i === 0}>
      <summary>{t(i === 0 ? '主角' : '主要配角')} · {member.name}</summary>
      {([['personality', '性格'], ['state', '开篇处境'], ['goal', '目标']] as const).map(([key, label]) =>
        <div key={key}>{field(t(label), member[key], (d, v) => {
          openingMember(d, i)[key] = v
        }, 2)}</div>)}
      {member.examples.map((example, j) => <div key={j}>
        {field(t('示例对话') + ' ' + (j + 1), example, (d, v) => {
          openingMember(d, i).examples[j] = v
        }, 2)}
      </div>)}
    </details>)

  return <main className="wrap sub-page design">
    <div className="design-tools">
      <button className="text-action" disabled={saving} onClick={() => dirty ? setDiscard(true) : close()}><ChevronLeft size={18} />{t('书架')}</button>
      <span role="status">{status || (dirty ? t('尚未保存') : '')}</span>
      <button className="primary-btn" onClick={save} disabled={!dirty || locked}><Save size={16} />{t('保存设计')}</button>
    </div>
    {discard && <div className="task-error">{t('尚未保存')} <button onClick={close}>{t('放弃修改')}</button> <button onClick={() => setDiscard(false)}>{t('继续编辑')}</button></div>}
    <header className="design-book">
      <Cover book={book} />
      <div>
        <h1>{book.title}</h1>
        <p className="muted my-2">
          {(plan || draft.custom) && <span>{t(draft.length)}</span>}
          <span>{draft.tags.join(' · ')}</span>
          <span>{t('作者')} {draft.author.name}</span>
          {!prefs.immersive && <span>{t('主编')} {draft.editor.name}</span>}
        </p>
        {!draft.custom && <p className="leading-7">{draft.summary}</p>}
      </div>
    </header>
    {draft.custom && <details className="custom-info mb-6" open={!plan}>
      <summary>{t('作品信息')}</summary>
      <p className="muted mt-3">{[draft.editor.name, draft.author.name, t(draft.length), ...draft.tags].join(' · ')}</p>
      <CustomContentView content={{ ...draft, ...draft.custom }} />
    </details>}
    <fieldset className="min-w-0" disabled={!plan && locked}>
      {!plan ? <>
        {!book.complete && !draft.custom && <label>{t('指定篇幅')}
          <select className="ml-2 rounded-lg bg-[var(--field)] p-2" value={draft.length}
            onChange={e => { setDraft({ ...draft, length: e.target.value as NovelLength }); setDirty(true); setStatus('') }}>
            {novelLengths.map(length => <option key={length} value={length}>{t(length)}</option>)}
          </select>
        </label>}
        {!draft.custom && field(t('主角'), draft.protagonist, (d, v) => { d.protagonist = v })}
        {opening && <><h2>{t('首章人设')}</h2>{openingProfiles}</>}
        {field(t('大纲'), draft.notes ?? '', (d, v) => { d.notes = v }, 7)}
      </> : <div className="outline-workspace" ref={workspace}>
        <OutlineMap plan={plan} focus={focus} written={written} choose={choose} />
        <section className="outline-inspector" ref={inspector}>
          <div className="outline-toolbar">
            <button className="text-action map-return" onClick={() => workspace.current?.scrollIntoView()}><ArrowUp size={14} />{t('大纲结构图')}</button>
            {view !== 'opening' && <span>{t('第 {0} 卷', vi + 1)}{focus.section != null && ' / ' + sectionName}</span>}
            {!['opening','secrets'].includes(view) && <button className="text-action ml-auto" disabled={locked} aria-pressed={editing}
              onClick={() => setEditing(!editing)}><Pencil size={15} />{t(editing ? '返回' : '编辑')}</button>}
          </div>
          <h2>{heading}</h2>
          {editing && !['opening','secrets'].includes(view) && <InteractionHint className="muted text-sm">{t('修改不会重写已生成的正文。已规划的章节可直接修改细纲和提要。')}</InteractionHint>}
          {view === 'opening' && <>
            <p>{chapterLabel(0)} · {draft.opening_title}</p>
            {field(t('主角'), draft.protagonist, () => {})}
            {draft.notes && field(t('大纲'), draft.notes, () => {})}
            {openingProfiles}
          </>}
          {view === 'event' && <>
            {editing && field(t('大事件'), plan.outline[vi].title, (d, v) => { d.plan!.outline[vi].title = v }, 1)}
            <div className="event-path">
              {eventFields.map(([key, label]) => <div key={key}>
                {field(t(label), plan.outline[vi][key], (d, v) => { d.plan!.outline[vi][key] = v })}
              </div>)}
            </div>
            <h3>{t('人物变化')}</h3>
            {plan.outline[vi].arcs.map((arc, i) => <div key={arc.name}>
              {field(arc.name, arc.change, (d, v) => { d.plan!.outline[vi].arcs[i].change = v }, 2)}
            </div>)}
          </>}
          {view === 'cast' && volume && <div key={vi}>
          {volume.cast.map((member, ci) => <details key={ci}>
            <summary>{t(member.role)} · {member.name}</summary>
            {field(t('性格'), member.personality, (d, v) => { d.plan!.volumes[vi].cast[ci].personality = v }, 2)}
            {field(t('卷末去向'), member.outcome, (d, v) => { d.plan!.volumes[vi].cast[ci].outcome = v }, 2)}
            {member.examples.map((group, gi) => <details key={gi}>
              <summary>{t('第 {0} 节', gi + 1)} · {volume.sections[gi].title} · {t('示例对话')}</summary>
              {group.map(([other, line, reply], ei) => <div className="grid gap-x-4 sm:grid-cols-2" key={ei}>
                {field(other, line, (d, v) => { d.plan!.volumes[vi].cast[ci].examples[gi][ei][1] = v }, 2)}
                {field(member.name, reply, (d, v) => { d.plan!.volumes[vi].cast[ci].examples[gi][ei][2] = v }, 2)}
              </div>)}
            </details>)}
          </details>)}
          </div>}
          {view === 'section' && volume && section && <>
            {field(t('本节核心事件'), section.event, (d, v) => { d.plan!.volumes[vi].sections[si].event = v })}
            <h3>{t('本节角色处境')}</h3>
            {volume.cast.map(c => <div key={c.name}>
              {field(c.name, section.states[c.name], (d, v) => { d.plan!.volumes[vi].sections[si].states[c.name] = v }, 2)}
            </div>)}
          </>}
          {view === 'story' && story && <>
            {editing ? field(t('小故事'), story.summary, (d, v) => { d.plan!.volumes[vi].sections[si].stories[gi].summary = v }) : <p>{story.summary}</p>}
            <div className="event-path">
              {story.chapters.map((ch, i) => <div key={ch.chapter}>
                <button className="text-action" onClick={() => choose({ ...focus, view: 'chapter', chapter: i })}>
                  {chapterLabel(ch.chapter - 1)} · {ch.title}
                </button>
                <p>{ch.outline}</p>
              </div>)}
            </div>
          </>}
          {view === 'chapter' && chapter && <>
            {editing && chapter.chapter > written && field(t('章节标题'), chapter.title, (d, v) => { d.plan!.volumes[vi].sections[si].stories[gi].chapters[ci].title = v }, 1)}
            {field(t('细纲'), chapter.outline, (d, v) => { d.plan!.volumes[vi].sections[si].stories[gi].chapters[ci].outline = v }, 6)}
            {field(t('提要'), chapter.hint, (d, v) => { d.plan!.volumes[vi].sections[si].stories[gi].chapters[ci].hint = v }, 3)}
          </>}
          {view === 'secrets' && volume?.secrets.map((secret, i) => <div className="design-entry" key={i}>
            <small>{chapterLabel(secret.reveal_chapter - 1)}</small>
            <p>{secret.truth}</p>
            <div className="marker-list">{secret.markers.map((marker, j) => <span key={j}>{marker}</span>)}</div>
          </div>)}
        </section>
      </div>}
    </fieldset>
  </main>
}
