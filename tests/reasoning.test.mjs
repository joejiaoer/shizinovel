// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test'
import assert from 'node:assert/strict'
import catalog from '../src/data/providers.json' with { type: 'json' }
import rules from '../src/data/reasoning.json' with { type: 'json' }
import { levelNames, reasoningRule } from '../src/lib/reasoning.ts'

test('every preset has the seven budget choices and each scale covers every explicit choice', () => {
  assert.deepEqual(Object.keys(levelNames), ['off', 'auto', 'low', 'medium', 'high', 'xhigh', 'max'])
  for (const preset of catalog) {
    const rule = reasoningRule(preset.kind, new URL(preset.base_url).hostname, 'demo')
    assert.ok(rule.field === 'omit' || rule.values, preset.name)
  }
  for (const values of Object.values(rules.scales)) {
    assert.deepEqual(Object.keys(values), Object.keys(levelNames).filter(k => k !== 'auto'))
  }
  for (const group of [rules.google, rules.anthropic, rules.open_ai_compatible]) {
    for (const rule of group) {
      if (rule.field !== 'omit') assert.ok(rules.scales[rule.scale], rule.scale)
    }
  }
})

test('the selected model controls level, token and switch previews even on a shared host', () => {
  const compatible = (host, model) => reasoningRule('open_ai_compatible', host, model)
  assert.equal(compatible('api.siliconflow.cn', 'Qwen/Qwen3-8B').values.medium, 2000)
  assert.equal(compatible('api.siliconflow.cn', 'Pro/deepseek-ai/DeepSeek-V4-Pro').values.xhigh, 'max')
  assert.equal(compatible('api.moonshot.cn', 'kimi-k2.6').scale, 'switch')
  assert.equal(compatible('api.moonshot.cn', 'kimi-k3').values.off, 'low')
  assert.equal(compatible('openrouter.ai', 'google/gemini-3.8-flash').field, 'reasoning.effort')
  assert.equal(compatible('api.openai.com', 'gpt-4o-mini').field, 'omit')
  for (const kind of ['vertex_ai', 'gemini']) {
    assert.equal(reasoningRule(kind, '', 'models/Gemini-4-Argon').values.off, 'low')
    assert.equal(reasoningRule(kind, '', 'gemini-3.8-flash').values.max, 'high')
    assert.equal(reasoningRule(kind, '', 'gemini-2.5-flash').values.max, 24576)
  }
})
