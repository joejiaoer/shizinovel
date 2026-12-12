// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from 'react'
import { ChevronRight, PencilLine, Plus, Trash2, Upload } from 'lucide-react'
import { initialAiSettings, useApp, useI18n } from '@/state'
import { addPresets, parsePromptPreset, presetKey, switchPreset, replacePreset } from '@/lib/promptPresets'
import { settingsRoles, type MessagePreset, type ModelRoleKey, type PromptBlock } from '@/lib/types'
import { PromptBlocks } from './PromptBlocks'

export function ImportPresets() {
  const { t } = useI18n()
  const { setAiSettings, notify } = useApp()
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function load(files: File[]) {
    setBusy(true)
    setError('')
    const incoming: MessagePreset[] = []
    const invalid: string[] = []
    for (const input of files) {
      try {
        incoming.push(parsePromptPreset(await input.text(), input.name))
      } catch {
        invalid.push(input.name)
      }
    }
    if (incoming.length) {
      setAiSettings(s => ({ ...s, prompt_presets: addPresets(s.prompt_presets ?? [], incoming, t('默认')) }))
      notify(t('已导入 {0} 个预设，可在各模型分工中选择。', incoming.length))
    }
    if (invalid.length) setError(t('无法导入 {0}，请选择含文本消息的酒馆预设 JSON。', invalid.join('、')))
    setBusy(false)
  }
  return <>
    <input hidden type="file" multiple accept=".json,application/json" ref={file} onChange={e => {
      const files = Array.from(e.target.files ?? [])
      e.target.value = ''
      if (files.length) void load(files)
    }} />
    <button className="outline-btn" disabled={busy} onClick={() => file.current?.click()}>
      <Upload size={16} />{t('导入预设')}
    </button>
    {error && <div role="alert" className="task-error basis-full order-last">{error}</div>}
  </>
}

function PresetSelect({ kind, label, onChange }: { kind: ModelRoleKey; label: string; onChange?: () => void }) {
  const { t } = useI18n()
  const { aiSettings, setAiSettings } = useApp()
  const role = aiSettings.roles[kind]
  const defaults = initialAiSettings.roles[kind].prompts
  const current = presetKey(role, defaults)
  function choose(key: string) {
    const blocks = key === 'default' ? defaults : key === 'custom' ? role.draft_prompts
      : aiSettings.prompt_presets.find(p => 'preset:' + p.name === key)?.prompts
    if (!blocks) return
    setAiSettings(s => ({ ...s, roles: { ...s.roles, [kind]: switchPreset(s.roles[kind], defaults, key, blocks) } }))
    onChange?.()
  }
  return <label className="preset-select">
    <span>{label}</span>
    <select value={current} aria-label={label} onChange={e => choose(e.target.value)}>
      <option value="default">{t('默认')}</option>
      {(current === 'custom' || role.draft_prompts) && <option value="custom">{t('自定义')}</option>}
      {[true, false].map(imported => {
        const group = aiSettings.prompt_presets.filter(p => !!p.imported === imported)
        return group.length ? <optgroup key={String(imported)} label={t(imported ? '已导入' : '已保存')}>
          {group.map(p => <option key={p.name} value={'preset:' + p.name}>{p.name}</option>)}
        </optgroup> : null
      })}
    </select>
  </label>
}

function useNameConflict(name: string, original?: string) {
  const { t } = useI18n()
  const { aiSettings } = useApp()
  return name !== original && (['默认', 'Default', '自定义', t('默认'), t('自定义')].includes(name)
    || aiSettings.prompt_presets.some(p => p.name === name))
}

export function MessagePresets({ kind }: { kind: ModelRoleKey }) {
  const { t } = useI18n()
  const { aiSettings, setAiSettings, notify } = useApp()
  const [name, setName] = useState('')
  const title = name.trim()
  const conflict = useNameConflict(title)
  function save() {
    setAiSettings(s => {
      const role = s.roles[kind]
      const preset = { name: title, prompts: structuredClone(role.prompts) }
      return { ...s, prompt_presets: [...s.prompt_presets, preset],
        roles: { ...s.roles, [kind]: { ...role, active_preset: 'preset:' + title } } }
    })
    setName('')
    notify(t('已保存'))
  }
  return <div className="preset-picker grid gap-3 min-w-0">
    <PresetSelect kind={kind} label={t('消息预设')} onChange={() => setName('')} />
    <p className="muted text-xs leading-5">{t('各分工独立选择。修改消息会保存为自定义，任务指令不随预设切换。')}</p>
    <div className="flex gap-3 items-center">
      <input className="flex-1" value={name} onChange={e => setName(e.target.value)}
        aria-label={t('预设名称')} placeholder={t('预设名称')} />
      <button className="text-action text-sm" type="button" disabled={!title || conflict || !aiSettings.roles[kind].prompts.some(p => p.content.trim())}
        onClick={save}>{t('保存预设')}</button>
    </div>
    {conflict && <small role="alert">{t('名称已占用，请换一个名称。')}</small>}
  </div>
}

function Preview({ blocks }: { blocks: PromptBlock[] }) {
  const { t } = useI18n()
  return <div className="preset-preview">
    {!blocks.length && <p className="muted">{t('留空时仅使用书名和分区。插图文案将合并为一条图片描述。')}</p>}
    {blocks.map((block, i) => <div key={i}>
      <strong>{[block.name, block.role, !block.enabled && t('已停用')].filter(Boolean).join(' · ')}</strong>
      <p>{block.content}</p>
    </div>)}
  </div>
}

function PresetEntry({ preset, endCreate }: { preset?: MessagePreset; endCreate?: () => void }) {
  const { t } = useI18n()
  const { aiSettings, setAiSettings, notify, prefs } = useApp()
  const roles = settingsRoles(prefs.immersive)
  const [draft, setDraft] = useState<MessagePreset | undefined>(endCreate ? preset : undefined)
  const [removing, remove] = useState(false)
  const name = draft?.name.trim() ?? ''
  const conflict = useNameConflict(name, preset?.name)
  const key = preset ? 'preset:' + preset.name : 'default'
  const users = settingsRoles().filter(r => presetKey(aiSettings.roles[r.key], initialAiSettings.roles[r.key].prompts) === key)
  const visibleUsers = users.filter(r => roles.includes(r))
  function commit(next?: MessagePreset) {
    if (!preset) return
    if (endCreate && next) {
      setAiSettings(s => ({ ...s, prompt_presets: [...s.prompt_presets, next] }))
      endCreate()
    } else {
      setAiSettings(s => replacePreset(s, initialAiSettings, preset.name, next))
    }
    setDraft(undefined)
    remove(false)
    notify(t(next ? '已保存' : '已删除'))
  }
  return <article className="preset-entry">
    {!endCreate && <><div className="flex gap-2 flex-wrap items-center">
      <strong className="text-base">{preset?.name ?? t('默认')}</strong>
      <small className="muted">{t(!preset ? '内置' : preset.imported ? '已导入' : '已保存')}</small>
      {preset && !draft && !removing && <div className="flex gap-2 items-center ml-auto">
        <button className="text-action" onClick={() => setDraft(structuredClone(preset))}><PencilLine size={14} />{t('编辑')}</button>
        <button className="icon-btn" aria-label={t('删除预设') + ' ' + preset.name} onClick={() => remove(true)}><Trash2 size={15} /></button>
      </div>}
    </div>
    <p className="text-xs muted">{visibleUsers.map(r => t(r.label)).join(' · ') || t(users.length ? '使用中' : '未使用')}</p></>}
    {draft ? <>
      <input aria-label={t('预设名称')} placeholder={t('预设名称')} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
      {conflict && <small role="alert">{t('名称已占用，请换一个名称。')}</small>}
      <PromptBlocks blocks={draft.prompts} update={patch => setDraft({ ...draft, ...patch })} />
      {!!users.length && <p className="muted text-xs">{t('保存后同步更新使用此预设的所有分工。')}</p>}
      <div className="flex gap-3 justify-end">
        <button className="outline-btn" onClick={() => endCreate ? endCreate() : setDraft(undefined)}>{t('取消')}</button>
        <button className="primary-btn" disabled={conflict || !name || !draft.prompts.some(p => p.content.trim())}
          onClick={() => commit({ ...draft, name })}>{t('保存')}</button>
      </div>
    </> : <details>
      <summary><ChevronRight size={14} />{preset ? t('提示词结构 ({0} 段)', preset.prompts.length) : t('查看内置提示词')}</summary>
      {preset ? <Preview blocks={preset.prompts} /> : roles.map(r => <details className="mt-3" key={r.key}>
        <summary><ChevronRight size={14} />{t(r.label)}</summary>
        <Preview blocks={initialAiSettings.roles[r.key].prompts} />
      </details>)}
    </details>}
    {removing && <div className="flex gap-3 flex-wrap">
      <span>{t('删除后，使用此预设的所有分工将切回默认。')}</span>
      <button className="text-action" onClick={() => remove(false)}>{t('取消')}</button>
      <button className="text-action" onClick={() => commit()}>{t('确认删除')}</button>
    </div>}
  </article>
}

export function PresetManager() {
  const { t } = useI18n()
  const { aiSettings, prefs } = useApp()
  const [creating, create] = useState(false)
  return <div className="grid gap-3 min-w-0">
    <div className="flex items-center justify-between flex-wrap gap-2">
      <h2>{t('预设管理')}</h2>
      <button className="text-action text-sm" disabled={creating} onClick={() => create(true)}><Plus size={16} />{t('新增预设')}</button>
    </div>
    <div className="preset-assignments preset-picker">
      {settingsRoles(prefs.immersive).map(r => <PresetSelect key={r.key} kind={r.key} label={t(r.label)} />)}
    </div>
    {creating && <PresetEntry endCreate={() => create(false)}
      preset={{ name: '', prompts: [{ role: 'system', content: '', enabled: true }] }} />}
    <PresetEntry />
    {aiSettings.prompt_presets.map(p => <PresetEntry key={p.name} preset={p} />)}
  </div>
}
