// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import { Channel, invoke } from '@tauri-apps/api/core'
import type {
  AppSettingsData,
  ApiEndpointConfig,
  BackendBook,
  BookComment,
  BookEdits,
  CustomContent,
  CustomNovel,
  LogEntry,
  NovelSeed,
  NovelInfo,
  PersistedState,
  TtsAudioEntry,
  UserProfileData,
  VertexServiceAccount,
} from './types'

export type PublishedBook = BackendBook & { comment_error?: string }

export type TraceEvent =
  | { stage: 'request'; role: string; model: string; body: string }
  | { stage: 'response'; status: number; raw: string; text: string; media_bytes: number | null }

export type TaskProgress =
  | TraceEvent
  | { stage: 'ready' | 'planning' }
  | { stage: 'vertex_wait'; seconds: number; pvp: boolean }
  | { stage: 'writing'; chapter: number; end: number }
  | { stage: 'saved'; chapter: number; book_id: number }
  | { stage: 'comments'; chapter: number; round: number }
export type TaskChannel = Channel<TaskProgress>

export function taskChannel(report: (event: TaskProgress) => void) {
  requireNative()
  return new Channel<TaskProgress>(report)
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

function requireNative() {
  if (!isTauriRuntime()) {
    throw new Error('当前处于浏览器预览模式，请通过 Tauri 桌面/安卓端运行 Rust 后端功能')
  }
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  requireNative()
  return invoke<T>(cmd, args)
}

export const backend = {
  listModels: (endpoint: ApiEndpointConfig) => call<string[]>('list_models', { endpoint }),
  loadState: () => call<PersistedState>('load_persisted_state'),
  loadBook: (bookId: number) => call<BackendBook | null>('load_book', { bookId }),
  saveProfile: (profile: UserProfileData) => call<void>('save_profile', { profile }),
  saveSettings: (settings: AppSettingsData) => call<void>('save_settings', { settings }),
  parseVertexKey: (rawJson: string) => call<VertexServiceAccount>('parse_vertex_key', { rawJson }),
  importPlainTextBook: (fileName: string, content: string) =>
    call<BackendBook>('import_plain_text_book', { fileName, content }),
  importBookZip: (bytesBase64: string) => call<BackendBook>('import_book_zip', { bytesBase64 }),
  exportBookZip: (bookId: number) => call<string>('export_book_zip_cmd', { bookId }),
  exportFullBackupZip: (extraJson: Record<string, unknown>) => call<string>('export_full_backup_zip_cmd', { extraJson }),
  importFullBackupZip: (bytesBase64: string) =>
    call<PersistedState>('import_full_backup_zip_cmd', { bytesBase64 }),
  removeBook: (bookId: number) => call<void>('remove_book', { bookId }),
  stopGeneration: (taskId: number) => call<void>('cmd_stop_generation', { taskId }),
  searchBooks: (tags: string[], worldBookIds: string[], characterIds: string[], creators: { author?: string; editor?: string; length?: NovelSeed['length'] }, progress: TaskChannel) =>
    call<NovelSeed[]>('cmd_search_books', { tags, worldBookIds, characterIds, creators, progress }),
  startBook: (seed: NovelSeed, commentsEnabled: boolean, progress: TaskChannel) =>
    call<PublishedBook>('cmd_start_book', { seed, commentsEnabled, progress }),
  polishCustom: (draft: CustomNovel, progress: TaskChannel) =>
    call<CustomContent>('cmd_polish_custom', { draft, progress }),
  startCustom: (draft: CustomNovel, progress: TaskChannel) =>
    call<PublishedBook>('cmd_start_custom', { draft, progress }),
  setCommentsEnabled: (bookId: number, enabled: boolean) => call<void>('set_comments_enabled', { bookId, enabled }),
  continueBook: (bookId: number, action: 'subscribe' | 'next' | 'section', progress: TaskChannel) =>
    call<PublishedBook>('cmd_continue_book', { bookId, action, progress }),
  feedback: (bookId: number, chapterIndex: number, kind: 'chapter' | 'outline', feedback: string, progress: TaskChannel) =>
    call<BackendBook>('cmd_feedback', { bookId, chapterIndex, kind, feedback, progress }),
  saveDesign: (bookId: number, info: NovelInfo, written: number) =>
    call<BackendBook>('cmd_save_design', { bookId, info, written }),
  comment: (bookId: number, id: string, comment: BookComment | null) =>
    call<void>('cmd_comment', { bookId, id, comment }),
  generateChapterComments: (bookId: number, chapterIndex: number, progress: TaskChannel) =>
    call<BookComment[]>('cmd_generate_chapter_comments', { bookId, chapterIndex, progress }),
  saveBookEdits: (bookId: number, edits: BookEdits) => call<void>('save_book_edits', { bookId, edits }),
  translateOrPolish: (text: string, mode: 'translate' | 'polish', detail: string, progress: TaskChannel) =>
    call<string>('cmd_translate_or_polish', { text, mode, detail, progress }),
  generateBookCover: (bookId: number, progress: TaskChannel) => call<string>('cmd_generate_book_cover', { bookId, progress }),
  synthesizeChapterTts: (bookId: number, chapterIndex: number, progress: TaskChannel) =>
    call<TtsAudioEntry>('cmd_synthesize_chapter_tts', { bookId, chapterIndex, progress }),
  readLogs: (limit = 100) => call<LogEntry[]>('cmd_read_logs', { limit }),
  clearLogs: () => call<void>('cmd_clear_logs'),
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function base64ToBlob(base64: string, mime = 'application/zip'): Blob {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64
  const binary = atob(clean)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mime })
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
