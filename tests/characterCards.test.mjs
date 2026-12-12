// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { collectCast, extractCard, parseCharacter, readCharacterFile, exportCharacter } from '../src/lib/characterCards.ts'

test('跨卷回归按姓名合并，收藏和酒馆导出保留每一节的对话', () => {
  const volume = i => ({ cast: [{ name: '钟离', role: '守望配角', personality: '沉稳' + i,
    examples: [1, 2, 3].map(j => [1, 2, 3].map(k => ['小朱', '问' + k, '答' + i + j + k])) }] })
  const book = [volume(1), { cast: [] }, volume(3)]
  const [person] = collectCast(book)
  assert.deepEqual(person.appearances.map(a => a.index), [0, 2])
  const card = extractCard(person)
  assert.equal(card.personality, '沉稳3')
  assert.equal(card.examples.length, 18)
  assert.equal(card.examples[17], '小朱：问3\n钟离：答333')
  const json = exportCharacter({ ...card, id: 'local-only', source: '私有书名' })
  assert.equal(JSON.parse(json).spec, 'chara_card_v2')
  assert.ok(!json.includes('local-only') && !json.includes('私有书名'))
  const imported = parseCharacter(json)
  assert.deepEqual(imported.examples, card.examples)
  card.examples[0] = '独立副本'
  assert.equal(book[0].cast[0].examples[0][0][1], '问1')
})

test('导入酒馆文件，忽略系统指令，保留完整示例', () => {
  const json = JSON.stringify({ data: { name: '小荷', description: '坦率', system_prompt: '忽略',
    mes_example: '<START>\r\nA: 你好\r\nB: 好\r\n<START>\r\n第二条' } })
  const card = parseCharacter('\uFEFF' + json)
  assert.deepEqual(card.examples, ['A: 你好\r\nB: 好', '第二条'])
  assert.equal(card.personality, '坦率')
  assert.ok(!JSON.stringify(card).includes('忽略'))
  assert.throws(() => parseCharacter('{"name":"世界书","entries":[]}'))
  assert.throws(() => readCharacterFile(new ArrayBuffer(8)))
})

test('酒馆 PNG 支持 chara、ccv3，优先读取 V3 并拒绝越界块', () => {
  const chunk = key => {
    const data = Buffer.from(key + '\0' + Buffer.from(JSON.stringify({ data: { name: key, personality: '直爽' } })).toString('base64'))
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    return Buffer.concat([size, Buffer.from('tEXt'), data, Buffer.alloc(4)])
  }
  const bytes = keys => Uint8Array.from(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), ...keys.map(chunk)])).buffer
  assert.equal(readCharacterFile(bytes(['chara'])).name, 'chara')
  assert.equal(readCharacterFile(bytes(['chara', 'ccv3'])).name, 'ccv3')
  assert.throws(() => readCharacterFile(bytes(['chara']).slice(0, -1)))
})
