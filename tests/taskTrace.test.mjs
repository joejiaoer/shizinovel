// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { TaskTrace } from '../src/lib/taskTrace.ts'

const request = body => ({ stage: 'request', role: 'author', model: 'test', body })
const response = text => ({ stage: 'response', status: 200, text, raw: 'data: ' + text + '\r\n\r\n', media_bytes: null })

test('background traces keep raw lines, separate rounds and isolate concurrent tasks', () => {
  const a = new TaskTrace()
  const b = new TaskTrace()
  a.append(request('第一轮'))
  b.append(request('另一任务'))
  a.append(response('春'))
  const previous = a.snapshot()
  b.append(response('秋'))
  a.append(response('雨'))
  a.append(request('第二轮'))
  a.append(response('夏'))
  assert.equal(previous[0].text, '春')
  assert.equal(a.snapshot()[0].raw, 'data: 春\r\n\r\ndata: 雨\r\n\r\n')
  assert.deepEqual(a.snapshot().map(x => [x.index, x.text]), [[1, '春雨'], [2, '夏']])
  assert.equal(b.snapshot()[0].text, '秋')
})

test('limits discard the oldest request first and keep the live output tail', () => {
  const trace = new TaskTrace()
  const block = '甲'.repeat(1024 * 1024)
  trace.append(request('旧请求'))
  trace.append(request(block))
  trace.append(response(block))
  trace.append(response(block))
  trace.append(response('末尾'))
  const items = trace.snapshot()
  assert.equal(items.length, 1)
  assert.equal(items[0].index, 2)
  assert.equal(items[0].clipped, true)
  assert(items[0].text.endsWith('末尾'))
  assert(items[0].raw.endsWith('末尾\r\n\r\n'))
})
