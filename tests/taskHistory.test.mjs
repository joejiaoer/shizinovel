// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { finishedIds, groupTasks, restoreTask, statuses, summaryOf } from '../src/lib/taskHistory.ts'
import { TaskTrace } from '../src/lib/taskTrace.ts'
import { createI18n, languages } from '../src/lib/i18n.ts'

test('clear snapshots distinguish stopped and failed tasks and exclude live work', () => {
  const tasks = ['waiting', 'running', 'stopping', 'stopped', 'failed', 'done'].map((state, i) =>
    ({ id: String(i), state, finished: i < 3 ? undefined : 500 }))
  const groups = groupTasks(tasks)
  assert.deepEqual(finishedIds(groups.active), [])
  assert.deepEqual(finishedIds(groups.stopped), ['3'])
  assert.deepEqual(finishedIds(groups.failed), ['4'])
  assert.deepEqual(finishedIds(groups.done), ['5'])
  const selected = finishedIds(groups.all)
  Object.assign(tasks[1], { state: 'done', finished: 600 })
  assert.deepEqual(selected, ['3', '4', '5'])
  assert.equal(finishedIds(groupTasks(Array.from({ length: 120 }, (_, id) =>
    ({ id, state: 'done', finished: 1 }))).done).length, 120)
})

test('restoring interrupted work keeps saved chapters without inventing a failure', () => {
  for (const state of ['waiting', 'running', 'stopping']) {
    const item = { state, started: 10, updated: 40, saved: 3 }
    assert.deepEqual(restoreTask(item), { ...item, state: 'stopped', finished: 40 })
    assert.equal(restoreTask({ state, started: 10 }).finished, 10)
  }
  const failure = { state: 'failed', finished: 30, error: 'timeout' }
  assert.deepEqual(restoreTask(failure), failure)
})

test('summaries omit model data and keep the result action across saves', () => {
  const trace = new TaskTrace()
  trace.append({ stage: 'request', body: 'request', role: 'author', model: 'model' })
  trace.append({ stage: 'response', text: 'text', raw: 'raw', status: 200, media_bytes: null })
  const item = { id: 'one', state: 'done', finished: 5, output: 'translation', trace }
  const summary = structuredClone(summaryOf(item))
  assert.deepEqual(summary, { id: 'one', state: 'done', finished: 5, hasOutput: true })
  assert.deepEqual(summaryOf(summary), summary)
  assert.deepEqual(new TaskTrace(structuredClone(trace.snapshot())).snapshot(), trace.snapshot())
})

test('task list and inbox both name stopped and failed categories explicitly', () => {
  for (const { code } of languages) for (const immersive of [false, true]) {
    const { t } = createI18n(code, immersive)
    assert.notEqual(t(statuses.failed), t(statuses.stopped))
    if (code === 'zh-CN') assert.deepEqual([t(statuses.stopped), t(statuses.failed)], ['终止', '失败'])
    assert.ok(t('清空{0}记录', t(statuses.failed)).includes(t(statuses.failed)))
  }
})
