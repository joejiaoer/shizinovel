// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseWorldBook } from '../src/lib/worldBooks.ts'

test('酒馆世界书保留常驻、禁用与匹配规则，允许 BOM 和空条目', () => {
  const book = parseWorldBook('\uFEFF' + JSON.stringify({ entries: {
    0: { content: '常驻资料', constant: true, scanDepth: null },
    1: { key: ['Sea', ''], keysecondary: ['风'], selectiveLogic: 2, content: '港口',
      position: 4, depth: 2, order: 36, scanDepth: 6, caseSensitive: true, disable: true },
    2: { content: ' ' },
  } }), '雾城.JSON')
  assert.equal(book.name, '雾城')
  assert.equal(book.entries.length, 2)
  assert.equal(book.entries[0].constant, true)
  assert.equal(book.entries[0].scan_depth, 4)
  assert.deepEqual(book.entries[1], {
    name: 'Sea', keys: ['Sea'], secondary: ['风'], logic: 2, content: '港口', enabled: false,
    constant: false, position: 4, depth: 2, order: 36, scan_depth: 6, case_sensitive: true,
  })
})

test('数组条目与无效文件', () => {
  const book = parseWorldBook(JSON.stringify({ name: '雨城', entries: [
    { keys: ['塔'], content: '钟塔', enabled: false, position: 'after_char' },
  ] }), 'a.json')
  assert.equal(book.name, '雨城')
  assert.equal(book.entries[0].position, 1)
  assert.equal(book.entries[0].enabled, false)
  for (const input of ['{', 'null', '{}', '{"entries":[{}]}']) {
    assert.throws(() => parseWorldBook(input, 'a.json'))
  }
})
