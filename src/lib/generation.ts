// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useRef, useState, type RefObject } from 'react'
import { backend, taskChannel, type PublishedBook, type TaskChannel, type TaskProgress } from './backend'
import type { I18n } from './i18n'
import { TaskTrace } from './taskTrace'
import { deleteTasks, readTasks, saveTask, statuses, summaryOf } from './taskHistory'
import type { BackendBook, BookComment, CustomContent, NovelSeed, TtsAudioEntry } from './types'

export const taskNames = {
  search: '书城搜索', opening: '试读首章', subscribe: '订阅', next: '生成下一章', section: '生成本节所有内容',
  outline: '改大纲', chapter: '改本章', comments: '生成评论', art: 'AI 生成插图', tts: '听书',
  polish: '文学润色', translate: '译文转换', customPolish: '主编润色',
}

interface TaskSpec {
  key: string
  kind: keyof typeof taskNames
  title: string
  bookId?: number
  chapter?: number // 阅读器的目标章节，从 0 开始。后端进度中的章号从 1 开始。
}

export interface GenerationTask extends TaskSpec {
  trace?: TaskTrace
  id: string
  started: number
  updated?: number
  finished?: number
  state: 'waiting' | 'running' | 'stopping' | 'done' | 'stopped' | 'failed'
  stage?: TaskProgress
  vertexWait?: { until: number; pvp: boolean }
  saved?: number
  end?: number
  error?: string
  output?: string
  hasOutput?: boolean
  superseded?: boolean
}

type Result = PublishedBook | NovelSeed[] | BookComment[] | TtsAudioEntry | CustomContent | string
type Control = { id: string; channelId?: number; stopping: boolean }
type Translate = I18n['t']

export function taskStatus(task: GenerationTask, t: Translate) {
  switch (task.state) {
    case 'waiting': return t('准备中…')
    case 'stopping': return t('正在停止…')
    case 'stopped': case 'failed': case 'done': return t(statuses[task.state])
  }
  if (task.vertexWait) {
    const seconds = Math.max(0, Math.ceil((task.vertexWait.until - Date.now()) / 1000))
    if (seconds) return t(task.vertexWait.pvp ? '429 限流，{0} 秒后重试' : '{0} 秒后切换 Vertex 账号', seconds)
  }
  const event = task.stage
  if (event?.stage === 'writing') return t('正在写第 {0} 章…', event.chapter)
  if (event?.stage === 'comments') return t('第 {0} 章 · 评论第 {1}/3 轮', event.chapter, event.round)
  if (event?.stage === 'saved') return t('已保存至第 {0} 章', event.chapter)
  if (event?.stage === 'planning' && task.kind !== 'subscribe') return t('正在规划下一卷…')
  switch (task.kind) {
    case 'search': return t('正在构思九本新书…')
    case 'opening': return t('正在写第一章…')
    case 'subscribe': return t('正在设计第一卷…')
    case 'next': case 'section': return t('正在准备下一章…')
    case 'outline': return t('主编模型正在修改后续大纲…')
    case 'chapter': return t('作者模型正在重写本章…')
    case 'tts': return t('正在合成音频…')
    case 'art': return t('正在绘制插图…')
    case 'customPolish': case 'polish': return t('正在润色…')
    case 'translate': return t('正在翻译…')
    case 'comments': return t('正在收集评论…')
  }
}

// 生成通道只属于本次运行，记录和章节版本各自独立保存。
export function useGenerationTasks(t: Translate, notify: (message: string) => void,
  writes: RefObject<Promise<void>>, restoreBook: (book: BackendBook) => void) {
  const [tasks, setTasks] = useState<GenerationTask[]>([])
  const [historyError, setHistoryError] = useState(false)
  const current = useRef<GenerationTask[]>([])
  const ready = useRef(Promise.resolve())
  const controls = useRef(new Map<string, Control>())
  const deleting = useRef(new Set<string>())

  // 同一帧内可能收到多个通道事件，写库时使用最新快照，不在 React 状态更新器里做副作用。
  function publish(list: GenerationTask[]) {
    current.current = list
    setTasks(list)
  }

  useEffect(() => {
    let alive = true
    ready.current = readTasks().then(history => {
      if (alive) publish([...current.current, ...history])
    }).catch(() => { if (alive) setHistoryError(true) })
    return () => { alive = false }
  }, [])

  function persist(task: GenerationTask, replaced: GenerationTask[] = []) {
    // 删除事务提交前，迟到的报文或替换标记不能把相同的记录重新写入。
    if (deleting.current.has(task.id)) return
    void saveTask(task, replaced.filter(old => !deleting.current.has(old.id))).then(() => {
      if (!task.finished) return
      // 已写入的历史只在列表中留摘要，避免长时间运行时累积大报文。
      if (!current.current.some(item => item.id === task.id)) return
      publish(current.current.map(item => item.id === task.id
        ? { ...summaryOf(item), updated: task.updated } : item))
    }).catch(() => setHistoryError(true))
  }

  function patch(id: string, changes: Partial<GenerationTask>) {
    const list = current.current
    const previous = list.find(task => task.id === id)
    if (!previous || previous.finished) return
    const next = { ...previous, ...changes, updated: Date.now() }
    if (!next.finished) {
      publish(list.map(task => task === previous ? next : task))
      if (changes.stage) persist(next)
      return
    }
    // 书城和插图只保留最新结果。移除新记录后，旧记录也不能指向新结果。
    const replaces = next.state === 'done' && (next.kind === 'search' || next.kind === 'art')
    const replaced: GenerationTask[] = []
    const rest = list.filter(task => task !== previous).map(task => {
      if (!replaces || task.key !== next.key || task.state !== 'done' || task.superseded) return task
      const old = { ...task, superseded: true }
      replaced.push(old)
      return old
    })
    publish([...rest.filter(task => !task.finished), next, ...rest.filter(task => task.finished)])
    persist(next, replaced)
  }

  function sendStop(key: string, control: Control) {
    if (control.channelId == null) return
    void backend.stopGeneration(control.channelId).catch(error => {
      if (controls.current.get(key) !== control) return
      control.stopping = false
      patch(control.id, { state: 'running' })
      notify(String(error))
    })
  }

  function stopTask({ key, id }: GenerationTask) {
    const control = controls.current.get(key)
    if (!control || control.id !== id || control.stopping) return
    control.stopping = true
    patch(id, { state: 'stopping' })
    sendStop(key, control)
  }

  async function runTask<T extends Result>(spec: TaskSpec, request: (progress: TaskChannel) => Promise<T>): Promise<T | undefined> {
    const { key, kind } = spec
    if (controls.current.has(key)) return
    const id = crypto.randomUUID()
    const control: Control = { id, stopping: false }
    let bookId = spec.bookId
    controls.current.set(key, control)
    const started = Date.now()
    const trace = new TaskTrace()
    const task: GenerationTask = { ...spec, id, trace, state: 'waiting', started }
    publish([task, ...current.current])
    persist(task)
    let checkpoint: number | undefined
    let output: string | undefined
    try {
      await ready.current
      await writes.current
      if (control.stopping) throw 'GENERATION_STOPPED'
      const channel = taskChannel(event => {
        // 大报文有时在命令返回后才由 IPC 送达。它们只写入创建该通道的任务。
        if (event.stage === 'request' || event.stage === 'response') {
          trace.append(event)
          if (checkpoint == null) checkpoint = window.setTimeout(() => {
            checkpoint = undefined
            const latest = current.current.find(item => item.id === id)
            if (latest) persist({ ...latest, trace, output, updated: Date.now() })
          }, controls.current.get(key) === control ? 2000 : 80)
          return
        }
        if (controls.current.get(key) !== control) return
        if (event.stage === 'ready') {
          // Rust 登记后再发停止指令，避免在命令刚送出时错过取消。
          control.channelId = channel.id
          if (control.stopping) sendStop(key, control)
          else patch(id, { state: 'running' })
        } else if (event.stage === 'vertex_wait') {
          patch(id, { vertexWait: event.seconds ? { until: Date.now() + event.seconds * 1000, pvp: event.pvp } : undefined })
        } else if (event.stage === 'saved') {
          bookId = event.book_id
          patch(id, { stage: event, saved: event.chapter, bookId })
        } else if (event.stage === 'writing') {
          patch(id, { stage: event, end: event.end })
        } else patch(id, { stage: event })
      })
      const result = await request(channel)
      const summary: Partial<GenerationTask> = {}
      if (typeof result === 'string') {
        if (kind === 'polish' || kind === 'translate') output = result
      } else if (typeof result === 'object' && 'chapters' in result) {
        summary.bookId = result.id
        summary.error = result.comment_error
        if (kind !== 'outline' && kind !== 'chapter') summary.saved = result.chapters.length
      }
      patch(id, { ...summary, output, state: 'done', finished: Date.now() })
      return result
    } catch (error) {
      const stopped = error === 'GENERATION_STOPPED'
      const summary: Partial<GenerationTask> = {}
      // 订阅规划、每章正文都先于自动评论独立提交。只取回这一本，保留其他并行任务的新状态。
      if (bookId != null && control.channelId != null && ['opening', 'subscribe', 'next', 'section'].includes(kind)) {
        const book = await backend.loadBook(bookId).catch(e => { notify(String(e)); return null })
        if (book) {
          restoreBook(book)
          summary.bookId = book.id
          if (book.chapters.length > (spec.chapter ?? 0)) summary.saved = book.chapters.length
        }
      }
      patch(id, { ...summary, state: stopped ? 'stopped' : 'failed', finished: Date.now(),
        error: stopped ? undefined : String(error) })
      if (!stopped) throw error
    } finally {
      window.clearTimeout(checkpoint)
      checkpoint = undefined
      controls.current.delete(key)
    }
  }

  const activeTasks = tasks.filter(task => !task.finished)
  const generating = Object.fromEntries(activeTasks.map(task => [task.key, taskStatus(task, t)]))
  async function clearFinished(ids: string[]) {
    const selected = new Set(ids)
    const keys = new Set(current.current.filter(task => task.finished && selected.has(task.id)).map(task => task.id))
    if (!keys.size || deleting.current.size) return false
    deleting.current = keys
    try {
      await deleteTasks(keys)
      publish(current.current.filter(task => !keys.has(task.id)))
      return true
    } catch {
      notify(t('无法清空本地记录'))
      return false
    } finally {
      deleting.current = new Set()
    }
  }
  return { tasks, activeTasks, generating, runTask, stopTask, clearFinished, historyError }
}
