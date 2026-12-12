// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GenerationTask } from './generation'
import type { TaskTrace } from './taskTrace'

// 独立于书架和备份。启动时只加载摘要，长报文和译文等展开后再读。
type TaskSummary = Omit<GenerationTask, 'trace' | 'output'>
type Details = { calls: ReturnType<TaskTrace['snapshot']>; output?: string }

export const statuses = { all: '全部', active: '进行中', done: '已完成', stopped: '终止', failed: '失败' }
export type Status = keyof typeof statuses

export function groupTasks(tasks: GenerationTask[]) {
  const groups: Record<Status, GenerationTask[]> = { all: tasks, active: [], done: [], stopped: [], failed: [] }
  for (const task of tasks) {
    const { state } = task
    groups[state === 'done' || state === 'stopped' || state === 'failed' ? state : 'active'].push(task)
  }
  return groups
}

export function finishedIds(tasks: GenerationTask[]) {
  return tasks.filter(task => task.finished != null).map(task => task.id)
}

let database: Promise<IDBDatabase> | undefined
function openHistory() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('shizi-serial-tasks', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('tasks', { keyPath: 'id' })
      request.result.createObjectStore('details')
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); database = undefined }
      resolve(db)
    }
  }).catch(error => { database = undefined; throw error })
}

async function transaction<T>(mode: IDBTransactionMode, run: (tasks: IDBObjectStore, details: IDBObjectStore) => T) {
  const db = await openHistory()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['tasks', 'details'], mode)
    tx.onabort = () => reject(tx.error)
    try {
      const result = run(tx.objectStore('tasks'), tx.objectStore('details'))
      tx.oncomplete = () => resolve(result)
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}

export function restoreTask(task: TaskSummary): TaskSummary {
  // 退出后原来的生成通道已经失效。用最后一次保存的时间标记中断。
  return task.finished != null ? task : { ...task, state: 'stopped', finished: task.updated ?? task.started }
}

export async function readTasks() {
  const request: IDBRequest<TaskSummary[]> = await transaction('readonly', tasks => tasks.getAll())
  return request.result.map(restoreTask).sort((a, b) => b.finished! - a.finished!)
}

export async function readTaskDetails(id: string) {
  const request: IDBRequest<Details | undefined> = await transaction('readonly', (_, details) => details.get(id))
  return request.result
}

export function summaryOf({ trace, output, ...task }: GenerationTask): TaskSummary {
  return { ...task, hasOutput: !!output || task.hasOutput }
}

export function saveTask(task: GenerationTask, replaced: GenerationTask[] = []) {
  return transaction('readwrite', (tasks, details) => {
    tasks.put(summaryOf(task))
    for (const old of replaced) tasks.put(summaryOf(old))
    if (task.trace) details.put({ calls: task.trace.snapshot(), output: task.output }, task.id)
  })
}

export function deleteTasks(ids: Set<string>) {
  return transaction('readwrite', (tasks, details) => {
    for (const id of ids) {
      tasks.delete(id)
      details.delete(id)
    }
  })
}
