// SPDX-License-Identifier: AGPL-3.0-or-later

import type { TraceEvent } from './backend'

interface Exchange {
  index: number
  role: string
  model: string
  body: string
  status?: number
  text: string
  raw: string
  mediaBytes?: number
  clipped: boolean
}

const limit = 1024 * 1024
const size = (item: Exchange) => item.body.length + item.text.length + item.raw.length

// 同一任务的模型调用按顺序执行。订阅仅限已展开的卡片，避免每个分片都刷新整个阅读器。
export class TaskTrace {
  private items: Exchange[]
  private used: number
  private listeners = new Set<() => void>()
  private pending = false

  constructor(items: Exchange[] = []) {
    this.items = items
    this.used = items.reduce((sum, item) => sum + size(item), 0)
  }

  snapshot = () => this.items
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  append(event: TraceEvent) {
    const last = this.items[this.items.length - 1]
    if (event.stage === 'request') {
      const item = {
        index: (last?.index ?? 0) + 1, role: event.role, model: event.model,
        body: event.body.slice(0, limit), text: '', raw: '', clipped: event.body.length > limit,
      }
      this.items = [...this.items, item]
      this.used += size(item)
    } else {
      if (!last) return
      const raw = last.raw + event.raw
      const text = last.text + event.text
      const item = {
        ...last, status: event.status, mediaBytes: event.media_bytes ?? undefined,
        raw: raw.slice(-2 * limit), text: text.slice(-limit),
        clipped: last.clipped || raw.length > 2 * limit || text.length > limit,
      }
      this.items = [...this.items.slice(0, -1), item]
      this.used += size(item) - size(last)
    }
    while (this.used > 4 * limit || this.items.length > 100) {
      this.used -= size(this.items.shift()!)
    }
    if (this.listeners.size && !this.pending) {
      this.pending = true
      setTimeout(() => {
        this.pending = false
        this.listeners.forEach(listener => listener())
      }, 80)
    }
  }
}
