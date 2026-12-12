// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { addPresets, parsePromptPreset, presetKey, replacePreset, switchPreset, unifyPresets } from '../src/lib/promptPresets.ts'

const main = { name: '叙述方式', identifier: 'main', role: 'system', content: '用{{language}}写作。', enabled: false }
const tail = { identifier: 'tail', role: 'assistant', content: '好的' }
const prompts = [null, main, tail, { identifier: 'history', marker: true, content: '忽略' },
  { identifier: 'spare', role: 'user', content: '备用' }]
const order = [{ identifier: 'tail', enabled: false }, null, { identifier: 'main', enabled: true }, { identifier: 'history' }]

test('酒馆聊天预设优先使用 100001 的顺序，不复制接口字段和动态标记', () => {
  const parsed = parsePromptPreset('\uFEFF' + JSON.stringify({ prompts, proxy_password: 'secret',
    prompt_order: [{ character_id: 100000, order: [{ identifier: 'tail', enabled: true }] },
      { character_id: '100001', order }] }), '晨雾.JSON')
  assert.deepEqual(parsed, { name: '晨雾', imported: true, prompts: [
    { role: 'assistant', content: '好的', enabled: false },
    { role: 'system', content: main.content, name: main.name, enabled: true },
    { role: 'user', content: '备用', enabled: false },
  ] })
})

test('支持提示词管理器的平铺顺序、单段系统预设和消息数组，拒绝无效文件', () => {
  const parse = obj => parsePromptPreset(JSON.stringify(obj), 'a.json')
  const full = parse({ version: 1, type: 'full', data: { prompts, prompt_order: order } })
  assert.deepEqual(full.prompts.map(p => p.role), ['assistant', 'system', 'user'])
  assert.equal(parse({ name: '人物', content: '写 {{char}}' }).prompts[0].role, 'system')
  assert.equal(parse([tail]).prompts[0].content, '好的')
  for (const invalid of [{ entries: [] }, { prompts: [null] }, { prompts: [{ content: ' ' }] },
    { data: { name: '角色卡', personality: '安静' } }, { prompts: [tail], prompt_order: 1 }]) {
    assert.throws(() => parse(invalid))
  }
})

test('同名导入不覆盖已有条目，切换保留编辑副本，改名和删除只更新已关联分工', () => {
  const builtin = [{ role: 'system', content: '初始', enabled: true }]
  const draft = [{ role: 'user', content: '编辑中', enabled: true }]
  const saved = { name: '晨雾', prompts: [main] }
  const defaults = { roles: { author: { prompts: builtin }, editor: { prompts: builtin } } }
  const original = unifyPresets({ roles: { author: { presets: [saved], prompts: [main] }, editor: { prompts: draft } } })
  assert.equal(original.roles.author.active_preset, 'preset:晨雾')
  const list = addPresets(original.prompt_presets, [saved, { ...saved, name: '默认' }])
  assert.deepEqual(list.map(p => p.name), ['晨雾', '晨雾 (2)', '默认 (2)'])
  const editor = switchPreset(original.roles.editor, builtin, 'preset:晨雾', saved.prompts)
  assert.deepEqual(editor.draft_prompts, draft)
  assert.notEqual(editor.prompts[0], main)
  const renamed = replacePreset({ ...original, roles: { ...original.roles, editor } }, defaults,
    '晨雾', { name: '暮色', prompts: [tail] })
  assert.equal(renamed.roles.author.active_preset, 'preset:暮色')
  assert.equal(renamed.roles.editor.prompts[0].content, '好的')
  renamed.roles.editor = switchPreset(renamed.roles.editor, builtin, 'custom', renamed.roles.editor.draft_prompts)
  const deleted = replacePreset(renamed, defaults, '暮色')
  assert.equal(presetKey(deleted.roles.author, builtin), 'default')
  assert.deepEqual(deleted.roles.author.prompts, builtin)
  assert.deepEqual(deleted.roles.editor.prompts, draft)
  assert.equal(deleted.prompt_presets.length, 0)
})
