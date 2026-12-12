// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef } from 'react'
import { ArrowUp, ArrowDown, ChevronRight, Plus, Trash2, Braces } from 'lucide-react'
import { useI18n } from '@/state'
import type { ModelRoleKey, PromptBlock } from '@/lib/types'

const common = 'language language_code preferences taboos char user'
const variables: Record<ModelRoleKey, string> = {
  default: common,
  fast: common + ' genre tags count editor_persona author_persona',
  editor: common + ' editor_name editor_personality editor_style novel_length editor_persona event_rules author_persona author_personality title genre chapter_index volume count first first_section outline task',
  author: common + ' author_name author_personality author_style author_preference author_persona title tags genre chapter_index chapter_title summary characters outline hint previous',
  reader: common + ' genre title chapter_index chapter_title recent_outlines chapter_text reader_personas task',
  translator: common + ' chapter_text',
  image: common + ' genre title',
  tts: '',
}

export function TextEditor({ label, value, change, tokens }: {
  label: string; value: string; change: (s: string) => void; tokens: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const { t } = useI18n()
  function insert(token: string) {
    const field = ref.current!
    const { selectionStart: start, selectionEnd: end } = field
    change(value.slice(0, start) + token + value.slice(end))
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(start + token.length, start + token.length)
    })
  }
  return <div className="grid gap-2 min-w-0">
    <textarea ref={ref} aria-label={label} rows={Math.min(15, Math.max(3, value.split('\n').length + Math.floor(value.length / 48)))}
      spellCheck={false} value={value} onChange={e => change(e.target.value)} />
    {tokens && <details className="token-menu">
      <summary><Braces size={14} /> {t('插入变量')} <ChevronRight size={14} /></summary>
      <div className="flex flex-wrap gap-1.5 mt-2">
        {tokens.split(' ').map(key => <button key={key} onClick={() => insert('{{' + key + '}}')}>{'{{' + key + '}}'}</button>)}
      </div>
    </details>}
  </div>
}

export function PromptBlocks({ blocks, kind, update }: {
  blocks: PromptBlock[]; kind?: ModelRoleKey; update: (patch: { prompts: PromptBlock[] }) => void
}) {
  const { t } = useI18n()
  const tokens = kind ? variables[kind] : [...new Set(Object.values(variables).join(' ').trim().split(' '))].join(' ')
  function change(i: number, patch: Partial<PromptBlock>) {
    update({ prompts: blocks.map((b, k) => i === k ? { ...b, ...patch } : b) })
  }
  function move(i: number, to: number) {
    const prompts = [...blocks]
    const [item] = prompts.splice(i, 1)
    prompts.splice(to, 0, item)
    update({ prompts })
  }
  return <div className="grid gap-3">
    <div className="flex flex-wrap gap-2 justify-between items-center">
      <strong className="text-sm">{t('提示词结构 ({0} 段)', blocks.length)}</strong>
      <button className="text-action text-xs" onClick={() => update({ prompts: [...blocks, { role: 'user', enabled: true, content: '' }] })}>
        <Plus size={15} />{t('添加提示块')}
      </button>
    </div>
    {blocks.map((block, i) => <div className="prompt-block" key={i}>
      <div className="flex gap-2 items-center flex-wrap mb-2">
        {block.name && <strong className="text-sm basis-full [overflow-wrap:anywhere]">{block.name}</strong>}
        <select aria-label={t('消息身份')} value={block.role} onChange={e => change(i, { role: e.target.value })}>
          {['system', 'user', 'assistant'].map(r => <option key={r}>{r}</option>)}
        </select>
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={block.enabled}
          onChange={e => change(i, { enabled: e.target.checked })} />{t('启用')}</label>
        <div className="flex ml-auto">
          <button className="icon-btn" aria-label={t('上移')} disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp size={15} /></button>
          <button className="icon-btn" aria-label={t('下移')} disabled={i === blocks.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={15} /></button>
          <button className="icon-btn" aria-label={t('删除')} onClick={() => update({ prompts: blocks.filter((_, k) => k !== i) })}><Trash2 size={15} /></button>
        </div>
      </div>
      <TextEditor tokens={tokens} label={block.role + ' ' + (i + 1)} value={block.content} change={v => change(i, { content: v })} />
    </div>)}
  </div>
}
