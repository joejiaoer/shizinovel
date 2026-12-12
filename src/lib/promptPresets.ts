// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AppSettingsData, MessagePreset, PromptBlock, RoleAssignment } from './types'

type Row = Record<string, unknown>
function record(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function label(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

// 完整聊天预设按 character_id 分组，提示词管理器单独导出的顺序是平铺数组。
function promptOrder(value: unknown): Row[] {
  if (value == null) return []
  if (!Array.isArray(value)) throw Error('Invalid prompt_order')
  const rows = value.filter(record)
  const groups = rows.filter(row => Array.isArray(row.order))
  const global = groups.find(row => String(row.character_id) === '100001')
    ?? groups.find(row => String(row.character_id) === '100000') ?? groups[0]
  const entries = global ? (global.order as unknown[]).filter(record) : rows
  return entries.filter(row => label(row.identifier))
}

function block(row: Row, enabled: unknown): PromptBlock | undefined {
  if (row.marker || typeof row.content !== 'string' || !row.content.trim()) return
  const role = label(row.role).toLowerCase() || 'system'
  if (!['system', 'user', 'assistant'].includes(role)) return
  const name = label(row.name)
  return { ...(name ? { name } : {}), role, content: row.content, enabled: (enabled ?? row.enabled) !== false }
}

export function parsePromptPreset(text: string, filename: string): MessagePreset {
  const raw: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
  const root = Array.isArray(raw) ? { prompts: raw } : raw
  if (!record(root)) throw Error('Invalid preset')
  const data = record(root.data) && Array.isArray(root.data.prompts) ? root.data : root
  const name = label(data.name) || label(root.name) || filename.replace(/\.json$/i, '').trim()
  const definitions = data.prompts ?? data.messages ?? (typeof data.content === 'string' ? [data] : null)
  if (!name || !Array.isArray(definitions)) throw Error('Missing preset data')
  const rows = definitions.filter(record)
  const order = promptOrder(data.prompt_order)
  const lookup = new Map(rows.map(row => [label(row.identifier), row]))
  const prompts: PromptBlock[] = []
  const used = new Set<Row>()
  function append(row: Row | undefined, enabled?: unknown) {
    if (!row || used.has(row)) return
    used.add(row)
    const prompt = block(row, enabled)
    if (prompt) prompts.push(prompt)
  }
  for (const ref of order) append(lookup.get(label(ref.identifier)), ref.enabled)
  // 未列入当前顺序的块保留在末尾，避免自动发送其他配置中的提示词。
  for (const row of rows) append(row, order.length ? false : undefined)
  if (!prompts.length) throw Error('No text prompts')
  return { name, prompts, imported: true }
}

export function addPresets(current: MessagePreset[], incoming: MessagePreset[], reserved = '默认') {
  const taken = new Set(['默认', 'Default', '自定义', reserved, ...current.map(p => p.name)])
  const added = incoming.map(preset => {
    let name = preset.name
    for (let i = 2; taken.has(name); i++) name = preset.name + ' (' + i + ')'
    taken.add(name)
    return { ...preset, name }
  })
  return [...current, ...added]
}

export function presetKey(role: RoleAssignment, defaults: PromptBlock[]) {
  if (role.active_preset) return role.active_preset
  const same = (blocks: PromptBlock[]) => blocks.length === role.prompts.length && blocks.every((b, i) => {
    const current = role.prompts[i]
    return current.role === b.role && current.enabled === b.enabled && current.content === b.content && current.name === b.name
  })
  return same(defaults) ? 'default' : 'custom'
}

export function switchPreset(role: RoleAssignment, defaults: PromptBlock[], key: string, prompts: PromptBlock[]): RoleAssignment {
  const draft = presetKey(role, defaults) === 'custom' ? role.prompts : role.draft_prompts
  return { ...role, active_preset: key, prompts: structuredClone(prompts), draft_prompts: key === 'custom' ? undefined : draft }
}

// 将原先按分工保存的具名组合纳入同一份列表，保留同名但内容不同的组合。
export function unifyPresets(settings: AppSettingsData) {
  const roles = { ...settings.roles }
  let presets = settings.prompt_presets ?? []
  for (const [kind, role] of Object.entries(roles)) {
    if (!role.presets?.length) continue
    presets = addPresets(presets, role.presets)
    const index = role.presets.findIndex(p => JSON.stringify(p.prompts) === JSON.stringify(role.prompts))
    const selected = index < 0 ? undefined : presets[presets.length - role.presets.length + index]
    roles[kind] = { ...role, presets: undefined, active_preset: selected ? 'preset:' + selected.name : role.active_preset }
  }
  return { ...settings, roles, prompt_presets: presets }
}

// 只同步仍引用这个预设的分工。已手动修改的分工有独立副本。
export function replacePreset(settings: AppSettingsData, defaults: AppSettingsData, name: string, next?: MessagePreset) {
  const roles = { ...settings.roles }
  for (const [key, role] of Object.entries(roles)) {
    if (role.active_preset !== 'preset:' + name) continue
    const original = defaults.roles[key].prompts
    roles[key] = switchPreset(role, original, next ? 'preset:' + next.name : 'default', next?.prompts ?? original)
  }
  const presets = settings.prompt_presets.flatMap(p => p.name !== name ? [p] : next ? [next] : [])
  return { ...settings, roles, prompt_presets: presets }
}
