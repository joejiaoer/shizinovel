// SPDX-License-Identifier: AGPL-3.0-or-later
// Offline snapshot of 751 traditional Chinese colors. Each row contains the original color,
// its contrasting foreground (textFor) and an accent from makePalette.

import palettes from '../data/peise.json' with { type: 'json' }

export type ColorName = keyof typeof palettes
export const colorNames = Object.keys(palettes) as ColorName[]
export const nameByHex = new Map(colorNames.map(name => [palettes[name][0], name]))

export function palette(name: ColorName) {
  const [ground, paper, accent] = palettes[name]
  return { ground, paper, accent }
}

export function avatarColors(name: ColorName) {
  const [background, ink] = palettes[name]
  return { background, ink }
}

export function randomColors(random = Math.random) {
  return avatarColors(colorNames[Math.floor(random() * colorNames.length)])
}

// HSL hue for color relationships as in peise.html, relative luminance for fine line contrast.
function describe(name: ColorName) {
  const { ground: hex } = palette(name)
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  const [r, g, b] = rgb
  const hi = Math.max(...rgb), lo = Math.min(...rgb), delta = hi - lo
  const light = (hi + lo) / 2
  const saturation = delta ? delta / (1 - Math.abs(2 * light - 1)) : 0
  const sector = hi === r ? g - b : hi === g ? b - r + 2 * delta : r - g + 4 * delta
  const hue = delta ? (60 * sector / delta + 360) % 360 : 0
  const [lr, lg, lb] = rgb.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const luminance = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
  return { name, hex, rgb, hue, saturation, light, luminance }
}

// Keep seeded cover and avatar generation in the source order.
export const library = colorNames.map(describe)
const hueOrder = (color: typeof library[number]) => color.saturation ? color.hue : 360
export const colorsByHue = [...library].sort((a, b) => hueOrder(a) - hueOrder(b) || b.light - a.light)

export function normalizeHex(text: string) {
  const hex = text.trim().toLowerCase().replace(/^#/, '')
  if (/^[0-9a-f]{6}$/.test(hex)) return '#' + hex
  if (/^[0-9a-f]{3}$/.test(hex)) return '#' + hex.split('').map(c => c + c).join('')
  return null
}
