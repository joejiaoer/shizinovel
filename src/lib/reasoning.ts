// SPDX-License-Identifier: AGPL-3.0-or-later

import rules from '../data/reasoning.json' with { type: 'json' }
import type { ApiProviderKind, ReasoningLevel } from './types'

export const levelNames: Record<ReasoningLevel, string> = {
  off: '关闭', auto: '自动', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高',
}

interface Rule {
  hosts?: string[]
  models?: string[]
  field: string
  scale?: string
  toggle?: string
}

// 与后端按同样的顺序匹配。分工可以指定和服务商默认值不同的模型。
export function reasoningRule(kind: ApiProviderKind, host: string, model: string) {
  const group = kind === 'gemini' || kind === 'vertex_ai' ? 'google' : kind
  const candidates: Rule[] = rules[group]
  const name = model.toLowerCase()
  const rule = candidates.find(r => (!r.hosts || r.hosts.includes(host)) &&
    (!r.models || r.models.some(part => name.includes(part))))!
  const values = rules.scales[rule.scale as keyof typeof rules.scales]
  return { ...rule, values }
}
