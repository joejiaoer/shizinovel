// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReplacementRule } from './types'

export function replaceText(text: string, rules: ReplacementRule[]) {
  for (const [index, rule] of rules.entries()) {
    if (!rule.enabled || !rule.pattern) continue
    try {
      const literal = rule.pattern.match(/^\/(.*)\/([gimsu]*)$/s)
      const flags = literal?.[2] ?? ''
      const regex = new RegExp(literal?.[1] ?? rule.pattern, flags.includes('g') ? flags : flags + 'g')
      text = text.replace(regex, rule.replacement)
      if (text.length > 8_000_000) throw Error('Replacement output too large')
    } catch (error) {
      throw Error('#' + (index + 1) + ' · ' + String(error))
    }
  }
  return text
}
