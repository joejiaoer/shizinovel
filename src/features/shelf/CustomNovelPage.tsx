// SPDX-License-Identifier: AGPL-3.0-or-later

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, Loader2, Plus, Sparkles, X } from 'lucide-react'
import { backend } from '@/lib/backend'
import { TagBrowser } from '@/features/discover/Discover'
import { useApp, useI18n } from '@/state'
import { novelLengths, type CustomNovel, type NovelLength } from '@/lib/types'
import { OpenTasks } from '@/components/ui'
import { CustomContentView } from './CustomContentView'
import '@/styles/customNovel.css'

const blank = {
  editor: '', author: '', length: '' as const, tags: [] as string[], tagInput: '',
  title: '', summary: '', protagonist: '', supporting: [] as string[], free_text: '', preview: undefined,
}

export function CustomNovelPage() {
  const { t, displayName, diagnostic } = useI18n()
  const { aiSettings, customDraft, setCustomDraft, generating, runTask, navigate, upsertBackendBook, notify } = useApp()
  const draft = customDraft ?? blank
  const { editor, author, length, tags, tagInput, supporting, preview } = draft
  const [error, setError] = useState('')
  const result = useRef<HTMLElement>(null)
  const editors = aiSettings.library.editors.filter(p => p.enabled !== false)
  const authors = aiSettings.library.authors.filter(p => p.enabled !== false)
  const chosenEditor = editors.find(p => p.name === editor)
  const chosenAuthor = authors.find(p => p.name === author)
  const busy = generating.custom
  const allTags = [...new Set([...tags, ...tagInput.split(/[,，、]+/).filter(tag => tag.trim())])]
  const ready = chosenEditor && chosenAuthor && length && allTags.length > 0

  useEffect(() => {
    if (preview) {
      result.current?.focus({ preventScroll: true })
      result.current?.scrollIntoView({ block: 'start' })
    }
  }, [preview])

  function change(values: Partial<typeof draft>) {
    setError('')
    setCustomDraft({ ...draft, ...values })
  }
  const toggle = useCallback((tag: string) => {
    setCustomDraft(prev => {
      const d = prev ?? blank
      return { ...d, tags: d.tags.includes(tag) ? d.tags.filter(s => s !== tag) : [...d.tags, tag] }
    })
  }, [setCustomDraft])

  async function generate(polish: boolean) {
    if (!ready || !length || busy || preview) return
    setError('')
    const input: CustomNovel = {
      editor, author, length, tags: allTags, title: draft.title, summary: draft.summary,
      protagonist: draft.protagonist, supporting, free_text: draft.free_text,
    }
    const spec = { key: 'custom', title: input.title.trim() ? input.title : allTags[0] }
    try {
      if (polish) {
        const content = await runTask({ ...spec, kind: 'customPolish' }, channel => backend.polishCustom(input, channel))
        if (content) setCustomDraft({ ...draft, preview: content })
      } else {
        const book = await runTask({ ...spec, kind: 'opening', chapter: 0 }, channel => backend.startCustom(input, channel))
        if (!book) return
        upsertBackendBook(book)
        setCustomDraft(undefined)
        if (location.hash === '#/custom') navigate(`read/${book.id}/1/top`, true)
        else notify(t('已导入《{0}》', book.title))
      }
    } catch (e) {
      if (location.hash === '#/custom') setError(diagnostic(String(e)))
      else notify(String(e))
    }
  }

  return <main className="wrap sub-page custom-novel">
    <button className="text-action mb-3" onClick={() => history.state?.back ? history.back() : navigate('shelf', true)}><ChevronLeft size={16} />{t('书架')}</button>
    <div className="page-head"><h1>{t('定制小说')}</h1></div>
    <fieldset className="min-w-0" disabled={!!busy || !!preview}>
      <div className="custom-choices">
        <label>{t('指定主编')} <b>*</b>
          <select required value={chosenEditor?.name ?? ''} onChange={e => change({ editor: e.target.value })}>
            <option value="">{t('请选择')}</option>
            {editors.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        </label>
        <label>{t('指定写手')} <b>*</b>
          <select required value={chosenAuthor?.name ?? ''} onChange={e => change({ author: e.target.value })}>
            <option value="">{t('请选择')}</option>
            {authors.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        </label>
        <label>{t('指定篇幅')} <b>*</b>
          <select required value={length} onChange={e => change({ length: e.target.value as NovelLength | '' })}>
            <option value="">{t('请选择')}</option>
            {novelLengths.map(s => <option key={s} value={s}>{t(s)}</option>)}
          </select>
        </label>
      </div>
      <div className="custom-tags">
        <label htmlFor="custom-tag">{t('标签（至少一个）')} <b>*</b></label>
        <div className="tag-input mt-2">
          {tags.map(tag => <button key={tag} onClick={() => toggle(tag)}>{displayName(tag)}<X size={14} /></button>)}
          <input id="custom-tag" value={tagInput} placeholder={t('选择标签或输入自定义标签')} required={!tags.length}
            onChange={e => change({ tagInput: e.target.value })} onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (['Enter', ',', '，', '、'].includes(e.key)) {
                e.preventDefault()
                change({ tags: allTags, tagInput: '' })
              }
              if (e.key === 'Backspace' && !tagInput) change({ tags: tags.slice(0, -1) })
            }} />
          <button disabled={!tagInput.trim()} onClick={() => change({ tags: allTags, tagInput: '' })}>{t('添加')}</button>
        </div>
        <details><summary>{t('作品分类')}</summary><TagBrowser tags={tags} toggle={toggle} /></details>
      </div>
      <section className="custom-story">
        <h2>{t('作品信息')} <small className="muted">{t('选填')}</small></h2>
        <label>{t('标题')}<input value={draft.title} onChange={e => change({ title: e.target.value })} /></label>
        <label>{t('简介')}<textarea rows={3} value={draft.summary} onChange={e => change({ summary: e.target.value })} /></label>
        <label>{t('主角信息')}<textarea rows={3} value={draft.protagonist} onChange={e => change({ protagonist: e.target.value })} /></label>
        <div className="section-head">
          <span>{t('配角信息')} <small className="muted">{supporting.length} / 9</small></span>
          <button className="text-action" disabled={supporting.length >= 9}
            onClick={() => change({ supporting: [...supporting, ''] })}><Plus size={16} />{t('添加配角')}</button>
        </div>
        {supporting.map((person, i) => <div key={i} className="flex items-start gap-2">
          <label className="grow">{t('配角信息')} {i + 1}
            <textarea rows={2} value={person} onChange={e => change({ supporting: supporting.map((s, j) => j === i ? e.target.value : s) })} />
          </label>
          <button className="icon-btn" aria-label={t('删除') + ' ' + (i + 1)}
            onClick={() => change({ supporting: supporting.filter((_, j) => j !== i) })}><X size={16} /></button>
        </div>)}
        <label>{t('自由输入')}<textarea rows={5} placeholder={t('世界观、情节、叙事视角或其他创作要求')}
          value={draft.free_text} onChange={e => change({ free_text: e.target.value })} /></label>
      </section>
    </fieldset>
    {preview && <section className="custom-preview" ref={result} tabIndex={-1}>
      <h2>{t('润色预览')}</h2>
      <p className="muted">{[editor, author, t(length), ...allTags].join(' · ')}</p>
      <CustomContentView content={preview} />
      <div className="flex flex-wrap justify-end gap-3 mt-5">
        <button className="outline-btn" onClick={() => change({ preview: undefined })}>{t('取消')}</button>
        <button className="primary-btn" onClick={() => change({ ...preview, preview: undefined })}>{t('采用')}</button>
      </div>
    </section>}
    {error && <div className="task-error" role="alert">{error} <button onClick={() => navigate('settings?tab=model')}>{t('模型设置')}</button></div>}
    {busy && <p role="status" className="muted mt-4 flex items-center gap-2">
      <Loader2 size={16} className="animate-spin" />{busy} <OpenTasks />
    </p>}
    <footer>
      <p className="muted text-sm">{t('提交后原样保存作品信息，试读第一章后再决定是否订阅。')}</p>
      <button className="outline-btn" disabled={!ready || !!busy || !!preview} onClick={() => generate(true)}>
        <Sparkles size={16} />{t('主编润色')}
      </button>
      <button className="primary-btn" disabled={!ready || !!busy || !!preview} onClick={() => generate(false)}>
        {t('提交')}
      </button>
    </footer>
  </main>
}
