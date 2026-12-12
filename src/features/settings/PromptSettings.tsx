// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react'
import { ChevronRight, RotateCcw, UsersRound } from 'lucide-react'
import { useApp, useI18n } from '@/state'
import { ROLE_META, settingsRoles, type ModelRoleKey, type PromptBlock } from '@/lib/types'
import tasks from '@/data/taskPrompts.json'
import { PresetLibrary } from './PresetLibrary'
import { CharacterManager } from './CharacterManager'
import { WorldBookManager } from './WorldBookManager'
import { ImportPresets, MessagePresets, PresetManager } from './MessagePresets'
import { PromptBlocks, TextEditor } from './PromptBlocks'

type TaskKey = keyof typeof tasks
const rules: Partial<Record<ModelRoleKey, [TaskKey, string][]>> = {
  fast: [['cards', '书本信息格式']],
  editor: [['short', '短篇'], ['medium', '中篇'], ['long', '长篇'], ['infinite', '无限流'], ['first_plan', '首次规划'], ['events', '大事件'], ['plan', '规划任务与格式'], ['cast', '角色卡与示例对话'], ['revise', '改大纲'], ['revise_boundary', '跨卷改大纲']],
  author: [['opening_system', '首章写作要求'], ['opening', '首章试读'], ['continue', '节内续写'], ['rewrite', '改本章']],
  reader: [['primary', '第一轮 · 主要读者'], ['extra', '第二轮 · 随机名称用户'], ['reply', '第三轮 · 回复']],
  translator: [['translate', '译文转换'], ['polish', '文学润色']],
}

function Instructions({ kind }: { kind: ModelRoleKey }) {
  const { aiSettings, setAiSettings } = useApp()
  const { t } = useI18n()
  const rows = rules[kind]
  if (!rows) return null
  function edit(key: TaskKey, value?: string) {
    setAiSettings(s => {
      const instructions = { ...s.instructions }
      if (value === undefined || value === tasks[key]) delete instructions[key]
      else instructions[key] = value
      return { ...s, instructions }
    })
  }
  return <div className="grid gap-2">
    <strong className="text-sm">{t('任务指令')}</strong>
    <p className="muted text-xs leading-5">{t('这些指令按场景自动加入。留空时使用默认内容。请保留 JSON 字段名和必要变量。')}</p>
    {rows.map(([key, label]) => {
      const value = aiSettings.instructions[key]
      const tokens = [...new Set(Array.from(tasks[key].matchAll(/\{\{(\w+)\}\}/g), m => m[1]))].join(' ')
      return <details className="task-block" key={key}>
        <summary><ChevronRight size={15} />{t(label)}{value != null && <span>{t('已修改')}</span>}</summary>
        <TextEditor label={t(label)} tokens={tokens} value={value ?? tasks[key]} change={v => edit(key, v)} />
        <button className="text-action text-xs mt-3" disabled={value == null} onClick={() => edit(key)}><RotateCcw size={13} />{t('恢复默认')}</button>
      </details>
    })}
  </div>
}

function PromptEditor({ kind }: { kind: ModelRoleKey }) {
  const { t } = useI18n()
  const { aiSettings, setAiSettings } = useApp()
  const role = aiSettings.roles[kind]
  const blocks = role.prompts
  const meta = ROLE_META.find(r => r.key === kind)!
  function update({ prompts }: { prompts: PromptBlock[] }) {
    setAiSettings(s => ({ ...s, roles: {
      ...s.roles, [kind]: { ...s.roles[kind], prompts, active_preset: 'custom', draft_prompts: undefined },
    } }))
  }
  return <div className="grid gap-5 min-w-0">
    <div>
      <h2>{t(meta.label)}</h2>
      <p className="text-sm muted">{t(kind === 'image' ? '留空时仅使用书名和分区。插图文案将合并为一条图片描述。'
        : kind === 'default' ? '其他模型没有消息块时使用这里的提示词。' : meta.desc)}</p>
    </div>
    <MessagePresets kind={kind} />
    <PromptBlocks blocks={blocks} kind={kind} update={update} />
    <Instructions kind={kind} />
  </div>
}

export function PromptSettings() {
  const { t } = useI18n()
  const { aiSettings, prefs: { immersive } } = useApp()
  const [selected, select] = useState<ModelRoleKey | 'world' | 'characters' | 'presets'>(location.hash.endsWith('?tab=characters') ? 'characters' : location.hash.endsWith('?tab=world') ? 'world' : 'editor')
  const kind = immersive && (selected === 'editor' || selected === 'characters') ? 'author' : selected
  const [library, open] = useState(false)
  return <div className="prompt-page">
    {library ? <PresetLibrary close={() => open(false)} /> : <>
      <div className="prompt-head">
        <p>{t(kind === 'presets' ? '导入酒馆 JSON 中的文本消息，保留身份、顺序和开关。不会导入接口、密钥或脚本。' : '修改自动保存。消息按顺序发送，点击变量可插入光标所在位置。')}</p>
        <ImportPresets />
        <button className="outline-btn" onClick={() => open(true)}><UsersRound size={17} />{t('编辑预置角色')}<ChevronRight size={15} /></button>
      </div>
      <div className="workbench">
        <nav aria-label={t('模型分工')} className="prompt-nav">
          {settingsRoles(immersive).map(m => <button key={m.key} aria-pressed={kind === m.key} onClick={() => select(m.key)}>
            {t(m.label)}<small>{aiSettings.roles[m.key].prompts.filter(p => p.enabled).length}</small>
          </button>)}
          <button aria-pressed={kind === 'presets'} onClick={() => select('presets')}>
            {t('预设管理')}<small>{aiSettings.prompt_presets.length + 1}</small>
          </button>
          <button aria-pressed={kind === 'world'} onClick={() => select('world')}>
            {t('世界书管理')}<small>{aiSettings.world_books?.length ?? 0}</small>
          </button>
          {!immersive && <button aria-pressed={kind === 'characters'} onClick={() => select('characters')}>
            {t('角色卡管理')}<small>{aiSettings.character_cards?.length ?? 0}</small>
          </button>}
        </nav>
        {kind === 'presets' ? <PresetManager /> : kind === 'characters' ? <CharacterManager />
          : kind === 'world' ? <WorldBookManager /> : <PromptEditor kind={kind} key={kind} />}
      </div>
    </>}
  </div>
}
