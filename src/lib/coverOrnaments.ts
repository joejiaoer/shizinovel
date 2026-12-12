// SPDX-License-Identifier: AGPL-3.0-or-later

import art from '../data/coverArt.json' with { type: 'json' }
import type { TitleStyle } from './coverTiles.ts'

const drawings = new Map(Object.entries(art.drawings))
const categories = new Map(Object.entries(art.categories))
const aliases = new Map([['青春', '青春校园'], ['悬疑', '悬疑灵异']])
const neutral = ['短故事', '温馨', '日常', '治愈', '慢热', '人间百态']

export function coverTag(seed: number, genre = '', tags: readonly string[] = []) {
  const labels = [...new Set([...tags, genre].flatMap(label => label.split(/[,，、·/\s]+/))
    .map(label => aliases.get(label) ?? label))]
  // 武侠 and 仙侠 are both categories and tags under other categories.
  const group = labels.find(label => categories.has(label))
  const pool = group && categories.get(group)
  const within = pool && labels.filter(label => pool.includes(label))
  if (within?.length) return within[(seed >>> 3) % within.length]
  const exact = labels.filter(label => drawings.has(label) && !categories.has(label))
  if (exact.length) return exact[(seed >>> 3) % exact.length]
  const choices = pool || neutral
  return choices[(seed >>> 3) % choices.length]
}

type Placement = [variant: 'emblem' | 'corner' | 'mark', x: number, y: number, size: number, rotate?: number]

// Canvas 120 × 160. Keep the subject in the free space around each title panel.
// Corner drawings face the upper left in the source collection.
const frames: Record<TitleStyle | 'plain', Placement[]> = {
  plain: [['emblem', 6, 26, 108], ['corner', 0, 0, 49], ['corner', 71, 111, 49, 180]],
  corner: [['emblem', 25, 74, 85]],
  band: [['corner', 0, 0, 59], ['corner', 61, 101, 59, 180]],
  right: [['mark', 1, 48, 63], ['corner', 0, 0, 46]],
  lower: [['mark', 25, -2, 70]],
  top: [['emblem', 14, 67, 92]],
  left: [['mark', 51, 89, 69], ['corner', 69, 0, 51, 90]],
  center: [['corner', 0, 0, 51], ['corner', 69, 109, 51, 180]],
  label: [['emblem', 26, 92, 68]],
}

const variants = { emblem: 0, corner: 1, mark: 2 }

export function coverOrnaments(tag: string, layout: TitleStyle | 'plain', ink: string, spot: string) {
  const files = drawings.get(tag)!
  return frames[layout].map(([variant, x, y, size, rotate = 0]) => {
    const body = files[variants[variant]].replace(/@ink/g, ink).replace(/@spot/g, spot)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">' + body + '</svg>'
    const href = 'data:image/svg+xml,' + encodeURIComponent(svg)
    const transform = rotate ? 'rotate(' + rotate + ' ' + (x + size / 2) + ' ' + (y + size / 2) + ')' : undefined
    return { href, x, y, width: size, height: size, transform }
  })
}
