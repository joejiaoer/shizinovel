// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Volume } from './types'

export interface CharacterCard {
  name: string
  personality: string
  examples: string[]
}

export interface SavedCharacter extends CharacterCard {
  id: string
  enabled: boolean
  source: string
}

export interface CastMember {
  name: string
  role: '主角' | '主要配角' | '守望配角'
  outcome: string
  personality: string
  examples: [string, string, string][][]
}

export function collectCast(volumes: Volume[]) {
  const roles = ['主角', '主要配角', '守望配角']
  const people = new Map<string, {
    name: string
    role: CastMember['role']
    appearances: { index: number; member: CastMember }[]
  }>()
  volumes.forEach((volume, index) => {
    for (const member of volume.cast) {
      const { name, role } = member
      const person = people.get(name) ?? { name, role, appearances: [] }
      if (roles.indexOf(role) < roles.indexOf(person.role)) person.role = role
      person.appearances.push({ index, member })
      people.set(name, person)
    }
  })
  return Array.from(people.values()).sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role))
}

export function extractCard(person: ReturnType<typeof collectCast>[number]): CharacterCard {
  const { name, appearances } = person
  const examples = appearances.flatMap(({ member }) => member.examples.flat().map(([other, line, reply]) =>
    other + '：' + line + '\n' + name + '：' + reply))
  return { name, examples,
    personality: appearances[appearances.length - 1].member.personality }
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseCharacter(raw: string): SavedCharacter {
  const json = JSON.parse(raw.replace(/^\uFEFF/, ''))
  const card = json?.data ?? json
  const name = text(card?.name)
  const personality = text(card?.personality) || text(card?.description)
  const examples = text(card?.mes_example).split(/^[ \t]*<START>[ \t]*\r?$/gim).map(text).filter(Boolean)
  if (!name || (!personality && !examples.length)) throw Error('Invalid character')
  return { id: crypto.randomUUID(), enabled: true, source: '', name, personality, examples }
}

// 酒馆 PNG 的 tEXt 块保存了 Base64 编码的 JSON，优先读取 V3。
export function readCharacterFile(bytes: ArrayBuffer): SavedCharacter {
  const view = new DataView(bytes)
  const decode = (start: number, length: number) => new TextDecoder().decode(new Uint8Array(bytes, start, length))
  if (bytes.byteLength < 8 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a)
    return parseCharacter(decode(0, bytes.byteLength))
  const chunks = new Map<string, string>()
  for (let i = 8; i + 12 <= bytes.byteLength;) {
    const size = view.getUint32(i)
    if (i + size + 12 > bytes.byteLength) throw Error('Incomplete PNG')
    if (decode(i + 4, 4) === 'tEXt') {
      const data = decode(i + 8, size)
      const key = data.slice(0, data.indexOf('\0')).toLowerCase()
      if (key === 'chara' || key === 'ccv3') chunks.set(key, data.slice(key.length + 1))
    }
    i += size + 12
  }
  for (const key of ['ccv3', 'chara']) {
    const encoded = chunks.get(key)
    if (!encoded) continue
    try {
      return parseCharacter(new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))))
    } catch { /* A dual-format card can still have a readable fallback. */ }
  }
  throw Error('Missing character data')
}

export function exportCharacter(card: CharacterCard) {
  return JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: {
    name: card.name, description: '', personality: card.personality, scenario: '', first_mes: '',
    mes_example: card.examples.map(s => '<START>\n' + s).join('\n'),
    creator_notes: '', system_prompt: '', post_history_instructions: '', alternate_greetings: [],
    tags: [], creator: '', character_version: '1.0', extensions: {},
  } }, null, 2)
}
