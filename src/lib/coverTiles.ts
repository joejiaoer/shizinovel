// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ColorName } from './peise.ts'
import { coverColors } from './coverColors.ts'

// One square repeat in local coordinates [0,24) × [0,24).
// Each pair is painted on the ground in paper, then in the accent color.
type Motif = (weight: number) => [paper: string, accent?: string]

function disc(x: number, y: number, radius: number) {
  const arc = `a${radius} ${radius} 0 1 0`
  return `M${x - radius} ${y} ${arc} ${2 * radius} 0 ${arc} ${-2 * radius} 0Z`
}

function ribbon(y: number, bend: number, width: number) {
  const arc = `c6 0 6 ${bend} 12 ${bend}s6 ${-bend} 12 ${-bend}`
  return `M0 ${y} ${arc}v${width}` +
    `c-6 0 -6 ${bend} -12 ${bend}s-6 ${-bend} -12 ${-bend}Z`
}

const motifs: Motif[] = [
  // Petals, harlequin, waves
  w => ['M0 0Q12 0 12 12Q0 12 0 0M24 0Q24 12 12 12Q12 0 24 0' +
    'M24 24Q12 24 12 12Q24 12 24 24M0 24Q0 12 12 12Q12 24 0 24', disc(12, 12, w)],
  () => ['M12 0L24 12 12 24 0 12Z', 'M12 0L24 12H12ZM12 12V24L0 12Z'],
  w => [ribbon(1, w, 5) + ribbon(13, w, 5), ribbon(7, w, 4)],
  // Pyramids, bullseyes, staggered scallops
  () => ['M0 12L6 0 12 12 18 0 24 12ZM6 24L12 12 18 24Z',
    'M0 12L6 24H0ZM24 12V24H18Z'],
  w => [disc(12, 12, 10) + disc(12, 12, 8 - w), disc(12, 12, 2)],
  w => [`M0 0H24Q12 ${4*w} 0 0ZM0 12H24V${12+2*w}Q12 ${12+2*w} 12 12Q12 ${12+2*w} 0 ${12+2*w}Z`],
  // Checks, chevrons, offset spots
  () => ['M0 0H12V12H0ZM12 12H24V24H12Z', 'M0 12H6V18H0ZM18 6H24V12H18Z'],
  w => [`M0 0L12 ${w+2} 24 0V10L12 ${w+12} 0 10Z`,
    `M0 10L12 ${w+12} 24 10V14L12 ${w+16} 0 14Z`],
  w => [disc(6, 6, w) + disc(18, 18, w), disc(6, 18, 2) + disc(18, 6, 2)],
  // Arches, interlocking lozenges, crosses
  () => ['M0 24V12A12 12 0 0 1 24 12V24Z', 'M5 24V12A7 7 0 0 1 19 12V24Z'],
  w => [`M0 ${w}L${12-w} 12 0 ${24-w}ZM24 ${w}L${12+w} 12 24 ${24-w}Z` +
    `M${w} 0L12 ${12-w} ${24-w} 0ZM${w} 24L12 ${12+w} ${24-w} 24Z`],
  w => [`M${12-w} 0H${12+w}V${12-w}H24V${12+w}H${12+w}V24H${12-w}V${12+w}H0V${12-w}H${12-w}Z`,
    `M${12-w} ${12-w}h${2*w}v${2*w}h${-2*w}Z`],
  // Sunrises, stripes, four-pointed stars
  () => ['M0 12A12 12 0 0 1 24 12ZM0 24A12 12 0 0 1 24 24Z', 'M6 12A6 6 0 0 1 18 12Z'],
  w => [`M0 0H${w}L24 ${24-w}V24H${24-w}L0 ${w}ZM0 ${24-w}L${w} 24H0ZM${24-w} 0H24V${w}Z`,
    'M0 9L15 24H9L0 15ZM9 0H15L24 9V15Z'],
  w => ['M12 0Q12 12 24 12Q12 12 12 24Q12 12 0 12Q12 12 12 0Z', disc(12, 12, w / 2)],
  // Split cones, rainbow corners, stepped checks
  () => ['M0 24L12 0 24 24Z', 'M12 0L24 24H12Z'],
  () => ['M0 24A24 24 0 0 1 24 0V4A20 20 0 0 0 4 24ZM8 24A16 16 0 0 1 24 8V12A12 12 0 0 0 12 24Z',
    'M4 24A20 20 0 0 1 24 4V8A16 16 0 0 0 8 24ZM16 24A8 8 0 0 1 24 16V24Z'],
  () => ['M0 24V18H6V12H12V6H18V0H24V24Z', 'M6 12H12V18H6ZM18 0H24V6H18ZM18 12H24V18H18Z'],
]

// The sample collection shows each motif once, with a chosen palette and scale.
const samples: [color: ColorName, columns: number, tag: string][] = [
  ['玄青', 3, '东方玄幻'], ['艾绿', 3, '古代言情'], ['云峰灰', 3, '规则怪谈'],
  ['丁香淡紫', 3, '豪门总裁'], ['杏子灰', 3, '架空历史'], ['蓟粉红', 4, '七零'],
  ['苍绿', 3, '古典仙侠'], ['浅苋菜紫', 4, '快穿'], ['灰蓝', 4, '科幻末世'],
  ['淡翠绿', 3, '古言脑洞'], ['云水蓝', 3, '都市脑洞'], ['野葡萄紫', 3, '仙侠奇缘'],
  ['龙葵紫', 2, '游戏异界'], ['藕色', 3, '现言脑洞'], ['斑鸠灰', 4, '传统武侠'],
  ['淡青紫', 3, '女频悬疑'], ['月白天青', 3, '星际文明'], ['井天蓝', 3, '科幻空间'],
]

const titleStyles = ['corner', 'band', 'right', 'lower', 'top', 'left', 'center', 'label'] as const
export type TitleStyle = typeof titleStyles[number]

// Keep the same artwork when a discovery gets a shelf ID or a ZIP gets reimported.
export function coverTile(title: string, author: string, catalogueIndex?: number) {
  let seed = 2166136261
  for (const char of (title + '\0' + author).normalize('NFC')) {
    seed = Math.imul(seed ^ char.codePointAt(0)!, 16777619) >>> 0
  }
  return tileFromSeed(seed, catalogueIndex)
}

export function bannerTile(seed: number, previous?: string | null) {
  // A fresh launch should change the motif even if the random draw repeats it.
  if (String(seed % motifs.length) === previous) seed = (seed + 1) >>> 0
  return tileFromSeed(seed)
}

function tileFromSeed(seed: number, catalogueIndex?: number) {
  const sample = catalogueIndex === undefined ? undefined : samples[catalogueIndex]
  const index = sample ? catalogueIndex! : seed % motifs.length
  const columns = sample?.[1] ?? 2 + (seed >>> 20) % 4
  const [shape, detail] = motifs[index](3 + (seed >>> 16) % 3)
  const rotation = sample ? 0 : (seed >>> 30) * 90
  const titleStyle = titleStyles[(sample ? index : seed >>> 24) % titleStyles.length]
  return { ...coverColors(seed, sample?.[0]), seed, index, shape, detail, columns, rotation, titleStyle, sampleTag: sample?.[2] }
}
