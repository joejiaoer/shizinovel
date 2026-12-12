// SPDX-License-Identifier: AGPL-3.0-or-later

export interface WorldBook {
  id: string
  name: string
  enabled: boolean
  entries: WorldEntry[]
}

interface WorldEntry {
  name: string
  content: string
  enabled: boolean
  constant: boolean
  keys: string[]
  secondary: string[]
  logic: number
  case_sensitive: boolean
  scan_depth: number
  position: number
  depth: number
  order: number
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function integer(value: unknown, fallback: number, min = 0, max = 2147483647) {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback
}

function keywords(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string' && !!s.trim()) : []
}

export function parseWorldBook(text: string, filename: string): WorldBook {
  const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!record(data)) throw Error('Invalid world book')
  const root = record(data.character_book) ? data.character_book : data
  const rows = Array.isArray(root.entries) ? root.entries : record(root.entries) ? Object.values(root.entries) : []
  const entries: WorldEntry[] = []
  for (const row of rows) {
    if (!record(row) || typeof row.content !== 'string' || !row.content.trim()) continue
    const ext = record(row.extensions) ? row.extensions : {}
    const keys = keywords(row.key ?? row.keys)
    const label = row.comment || row.name
    entries.push({
      name: typeof label === 'string' && label.trim() ? label.trim() : keys[0] || row.content.trim().slice(0, 24),
      content: row.content,
      enabled: row.disable !== true && row.enabled !== false,
      constant: row.constant === true,
      keys,
      secondary: row.selective === false ? [] : keywords(row.keysecondary ?? row.secondary_keys),
      logic: integer(row.selectiveLogic ?? ext.selectiveLogic, 0, 0, 3),
      case_sensitive: (row.caseSensitive ?? row.case_sensitive ?? ext.case_sensitive) === true,
      scan_depth: integer(row.scanDepth ?? ext.scan_depth ?? root.scan_depth, 4),
      position: integer(ext.position ?? row.position, row.position === 'after_char' ? 1 : 0, 0, 255),
      depth: integer(row.depth ?? ext.depth, 4),
      order: integer(row.order ?? row.insertion_order, 100, -2147483648),
    })
  }
  if (!entries.length) throw Error('No world book entries')
  const name = (typeof root.name === 'string' && root.name.trim()) || filename.replace(/\.json$/i, '').trim()
  if (!name) throw Error('Missing world book name')
  return { id: crypto.randomUUID(), name, enabled: true, entries }
}
