// SPDX-License-Identifier: AGPL-3.0-or-later

import de from '../locales/de.json' with { type: 'json' }
import en from '../locales/en.json' with { type: 'json' }
import fr from '../locales/fr.json' with { type: 'json' }
import ja from '../locales/ja.json' with { type: 'json' }
import ru from '../locales/ru.json' with { type: 'json' }
import simplified from '../locales/zh-CN.json' with { type: 'json' }
import traditional from '../locales/zh-TW.json' with { type: 'json' }
import traditionalNames from '../locales/zh-TW-names.json' with { type: 'json' }
import { readerLabels } from '../locales/readerLabels.ts'

export const defaultLanguage = 'zh-CN'

// 注册顺序即设置菜单的顺序。简体中文直接使用原文，只列出例外。
const locales = {
  'zh-CN': { name: '简体中文', messages: simplified },
  'zh-TW': { name: '繁體中文', messages: traditional },
  'en-US': { name: 'English', messages: en },
  'ru-RU': { name: 'Русский', messages: ru },
  'fr-FR': { name: 'Français', messages: fr },
  'de-DE': { name: 'Deutsch', messages: de },
  'ja-JP': { name: '日本語', messages: ja },
} satisfies Record<string, { name: string, messages: typeof en | typeof simplified }>

export type Language = keyof typeof locales
export type I18n = ReturnType<typeof createI18n>
export const languages = Object.entries(locales).map(([code, { name }]) => ({ code, name }))

export function normalizeLanguage(value: unknown): Language {
  if (value === 'zh-Hant') return 'zh-TW'
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(locales, value)
    ? value as Language : defaultLanguage
}

function lookup(dict: Record<string, string>, key: string) {
  return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key
}

const genres = new Set(['全部', '青春', '悬疑', '古言', '现言', '历史', '仙侠', '玄幻', '科幻', '治愈', '本地'])

export function createI18n(language: Language, immersive = false) {
  const dict = locales[language].messages
  const chinese = language.startsWith('zh-')
  const wordSpace = chinese || language === 'ja-JP' ? '' : ' '
  // 标签和色名只转换显示文本，保留选项值及自定义输入。
  const displayName = (name: string) => language === 'zh-TW' ? lookup(traditionalNames, name) : name
  const relative = new Intl.RelativeTimeFormat(language)
  function t(key: string, ...args: (string | number)[]) {
    const label = immersive ? lookup(readerLabels, key) : key
    const pattern = lookup(dict, label)
    return pattern.replace(/\{(\d+)\}/g, (token, i) => args[i] == null ? token : String(args[i]))
  }
  // Translate only the application's diagnostic prefix, preserving server responses and file names.
  function diagnostic(text: string) {
    const message = text.replace(/^Error: /, '')
    const role = message.match(/^模型角色 (`[^`]+`) 没有有效的提示词内容$/)
    if (role) return t('模型角色 {0} 没有有效的提示词内容', role[1])
    const head = message.split(/: | ID=| \(\d{3}/, 1)[0]
    if (!Object.prototype.hasOwnProperty.call(dict, head)) return text
    return t(head) + message.slice(head.length)
  }
  function number(value: number, digits = 0) {
    return value.toLocaleString(language, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  }
  function chapterLabel(index: number) {
    const n = chinese && index < 10 ? '一二三四五六七八九十'[index] : index + 1
    return t('第{0}章', n)
  }
  function timeAgo(time: number) {
    const minutes = (Date.now() - time) / 60000
    if (minutes < 1) return t('刚刚')
    if (minutes < 60) return relative.format(-Math.floor(minutes), 'minute')
    if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour')
    if (minutes < 10080) return relative.format(-Math.floor(minutes / 1440), 'day')
    return new Date(time).toLocaleDateString(language)
  }
  const genreLabel = (genre: string) => genres.has(genre) ? t(genre) : displayName(genre)
  const authorLabel = (name: string) => name === '本地导入' ? t(name) : name
  const endpointName = (name: string) => name === '默认 OpenAI 兼容接口' ? t(name) : name
  return { language, wordSpace, displayName, t, diagnostic, authorLabel, number, chapterLabel, timeAgo, genreLabel, endpointName }
}
