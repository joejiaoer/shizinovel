// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import type { AvatarValue } from './avatar'
import type { CastMember, CharacterCard, SavedCharacter } from './characterCards'
import type { WorldBook } from './worldBooks'
import type { Language } from './i18n'

export type BookSource = 'preset' | 'idea' | 'shelf' | 'imported'

export interface ChapterRevision {
  chapter_index: number
  saved_at: number
  chapter: ChapterData
}

export interface ChapterData {
  title: string
  paragraphs: string[]
  afterword: string
  outline?: string | null
  summary?: string | null
}

export interface Persona {
  name: string
  enabled?: boolean
  role: string
  style: string
  personality: string
  preference: string
  avatar: AvatarValue
}

export interface ReaderPersona {
  id?: string
  name: string
  avatar: AvatarValue
  personality: string
  focus: string
  primary_tags: string[]
}

export interface Personas {
  editor: Persona
  author: Persona
  readers?: ReaderPersona[]
}

export interface BookComment {
  id: string
  book_id: number
  chapter_index: number
  author_id?: string | null
  reply_to?: string | null
  author_name: string
  author_avatar: AvatarValue
  text: string
  quote?: string | null
  start?: number | null
  end?: number | null
  likes: number
  is_user: boolean
  timestamp: number
}

export interface TtsAudioEntry {
  voice_key?: string
  language?: Language
  chapter_index: number
  mime_type: string
  base64_data: string
}

export interface BackendBook {
  id: number
  title: string
  author: string
  genre: string
  rating: number
  words: string
  complete: boolean
  avatar: AvatarValue
  intro: string
  source: BookSource
  subscribed: boolean
  novel_info?: NovelInfo | null
  chapters: ChapterData[]
  revisions?: ChapterRevision[]
  personas: Personas
  comments_enabled: boolean
  comments: BookComment[]
  cover_base64?: string | null
  tts_files: TtsAudioEntry[]
}

export interface UserProfileData {
  name: string
  bio: string
  avatar: AvatarValue
  preferences: string
  taboos: string
  custom_editor: Persona
  custom_author: Persona
}

export type ApiProviderKind = 'open_ai_compatible' | 'vertex_ai' | 'gemini' | 'anthropic'

export interface ApiEndpointConfig {
  id: string
  name: string
  kind: ApiProviderKind
  base_url: string
  api_key: string
  default_model: string
}

export interface VertexServiceAccount {
  project_id: string
  client_email: string
  private_key: string
  token_uri: string
  location: string
}

export interface PromptBlock {
  name?: string
  role: 'system' | 'user' | 'assistant' | string
  content: string
  enabled: boolean
}

export interface MessagePreset {
  imported?: boolean
  name: string
  prompts: PromptBlock[]
}

export interface RoleAssignment {
  api_id?: string | null
  model?: string | null
  prompts: PromptBlock[]
  active_preset?: string
  draft_prompts?: PromptBlock[]
  presets?: MessagePreset[]
}

export type ModelRoleKey =
  | 'default'
  | 'fast'
  | 'editor'
  | 'author'
  | 'reader'
  | 'translator'
  | 'image'
  | 'tts'

export interface PersonaLibrary {
  editors: Persona[]
  authors: Persona[]
  wanderers: (ReaderPersona & { id: string })[]
}

export interface MediaConfig {
  base_url: string
  api_key: string
  model: string
  voice: string
  options: Record<string, number | boolean | string>
}

export type ReasoningLevel = 'auto' | 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface AppSettingsData {
  reasoning_levels: Record<string, ReasoningLevel>
  media: { image: string; tts: string; profiles: Record<string, MediaConfig> }
  character_cards: SavedCharacter[]
  prompt_presets: MessagePreset[]
  world_books: WorldBook[]
  library: PersonaLibrary
  instructions: Record<string, string>
  language: Language
  endpoints: ApiEndpointConfig[]
  vertex_accounts: VertexServiceAccount[]
  vertex_model: string
  vertex_retry: { rotate: boolean; pvp: boolean; wait_seconds: number }
  roles: Record<string, RoleAssignment>
  logging_enabled: boolean
}

export interface ReplacementRule {
  id: string
  enabled: boolean
  pattern: string
  replacement: string
}

export interface TextVersion {
  id: string
  chapter: number
  saved_at: number
  kind: 'regex' | 'polish' | 'translate'
  detail: string
  text: string
}

export interface BookEdits {
  rules: ReplacementRule[]
  versions: TextVersion[]
}

export interface PersistedState {
  edits: Record<number, BookEdits>
  profile: UserProfileData
  settings: AppSettingsData
  shelf_books: BackendBook[]
  discoveries: NovelSeed[]
  extra_json: Record<string, unknown>
}

export const novelLengths = ['短篇', '中篇', '长篇', '无限流'] as const
export type NovelLength = typeof novelLengths[number]

export interface NovelSeed {
  length: NovelLength
  specified_characters?: CharacterCard[]
  world_book_ids?: string[]
  title: string
  tags: string[]
  summary: string
  protagonist: string
  opening_title: string
  author: Persona
  editor: Persona
}

export interface ChapterPlan {
  chapter: number
  title: string
  outline: string
  hint: string
}

export interface MajorEvent {
  title: string
  opening: string
  mainline: string
  decision: string
  ending: string
  arcs: { name: string; change: string }[]
}

export interface SectionPlan {
  title: string
  event: string
  states: Record<string, string>
  stories: { summary: string; chapters: ChapterPlan[] }[]
}

export interface Volume {
  cast: CastMember[]
  sections: SectionPlan[]
  secrets: { reveal_chapter: number; truth: string; markers: string[] }[]
}

export interface OpeningCharacter extends CharacterCard {
  examples: [string, string]
  state: string
  goal: string
}

export interface CustomContent {
  title: string
  summary: string
  protagonist: string
  supporting: string[]
  free_text: string
}

export interface CustomNovel extends CustomContent {
  editor: string
  author: string
  length: NovelLength
  tags: string[]
}

export interface NovelInfo extends NovelSeed {
  custom?: Pick<CustomContent, 'supporting' | 'free_text'>
  opening_cast?: { protagonist: OpeningCharacter; supporting: [OpeningCharacter, OpeningCharacter] }
  notes?: string
  plan?: { outline: MajorEvent[]; volumes: Volume[] }
}

export interface LogEntry {
  timestamp: string
  level: string
  category: string
  message: string
}

export const ROLE_META: { key: ModelRoleKey; label: string; desc: string }[] = [
  { key: 'default', label: '默认模型', desc: '下方未单独设置的项目都使用默认模型' },
  { key: 'fast', label: '快速模型', desc: '根据标签与阅读喜好构思九本新书' },
  { key: 'editor', label: '主编模型', desc: '订阅后设计角色、大纲、细纲和暗线' },
  { key: 'author', label: '作者模型', desc: '按本章细纲和提要撰写正文' },
  { key: 'reader', label: '网友模型', desc: '负责生成段评与章评' },
  { key: 'translator', label: '翻译润色模型', desc: '负责文本翻译与文风润色' },
  { key: 'image', label: '生图模型', desc: '负责生成书籍插图' },
  { key: 'tts', label: 'TTS 模型', desc: '负责生成听书音频' },
]

export function settingsRoles(immersive = false) {
  return ROLE_META.filter(m => m.key !== 'tts' && !(immersive && m.key === 'editor'))
}
