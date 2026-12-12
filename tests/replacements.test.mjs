// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test'
import assert from 'node:assert/strict'
import { replaceText } from '../src/lib/replacements.ts'

test('正则按顺序全局替换，支持分组、标志、禁用与删除', () => {
  assert.equal(replaceText('Sun sun!', [
    { enabled: true, pattern: '/(su)n/i', replacement: '$1m' },
    { enabled: false, pattern: 'm', replacement: 'x' },
    { enabled: true, pattern: 'm', replacement: 'nny' },
    { enabled: true, pattern: '!', replacement: '' },
  ]), 'Sunny sunny')
})

test('错误规则指出序号，空规则不替换', () => {
  assert.equal(replaceText('abc', [{ enabled: true, pattern: '', replacement: 'x' }]), 'abc')
  assert.throws(() => replaceText('abc', [{ enabled: false }, { enabled: true, pattern: '(' }]), /#2/)
})
