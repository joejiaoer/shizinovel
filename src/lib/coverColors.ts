// SPDX-License-Identifier: AGPL-3.0-or-later

import { library, type ColorName } from './peise.ts'

type Color = typeof library[number]
const byName = new Map(library.map(color => [color.name, color]))
const grounds = library.filter(c => c.saturation >= 0.12 && c.saturation <= 0.32 &&
  ((c.light >= 0.76 && c.light <= 0.91) || (c.light >= 0.18 && c.light <= 0.30 && c.luminance <= 0.075)))

function contrast(a: Color, b: Color) {
  return (Math.max(a.luminance, b.luminance) + 0.05) / (Math.min(a.luminance, b.luminance) + 0.05)
}

// Choose actual catalogue colors, filtering for contrast before matching the desired hue.
function nearest(base: Color, hue: number, ink?: Color) {
  const dark = base.light < 0.5
  const light = ink ? (dark ? 0.64 : 0.42) : (dark ? 0.9 : 0.21)
  let score = Infinity, best = library[0]
  for (const c of library) {
    if (contrast(c, base) < (ink ? 3 : 5) || (ink && contrast(c, ink) < 1.65)) continue
    const gap = Math.abs(c.hue - hue)
    const cost = Math.min(gap, 360 - gap) / 90 + Math.abs(c.light - light) * 5 +
      Math.abs(c.saturation - (ink ? 0.77 : 0.5))
    if (cost < score) { score = cost; best = c }
  }
  return best
}

const cache = new Map<string, ReturnType<typeof compose>>()

function compose(base: Color, offset: number) {
  const ink = nearest(base, base.hue)
  const spot = nearest(base, (base.hue + offset) % 360, ink)
  // Tint light papers toward white and dark papers toward black. The ground is
  // always the lowest-contrast surface beneath both SVG colors.
  const dark = base.light < 0.5
  const tint = (amount: number) => '#' + base.rgb.map(c =>
    Math.round(255 * (c + ((dark ? 0 : 1) - c) * amount)).toString(16).padStart(2, '0')).join('')
  return { ground: base.hex, paper: tint(dark ? 0.23 : 0.38), accent: tint(dark ? 0.39 : 0.64),
    ink: ink.hex, spot: spot.hex }
}

export function coverColors(seed: number, sample?: ColorName) {
  const base = sample ? byName.get(sample)! : grounds[(seed >>> 8) % grounds.length]
  const offsets = [30, 330, 120, 240, 150, 180, 210]
  const offset = offsets[seed % offsets.length]
  const key = base.hex + offset
  let colors = cache.get(key)
  if (!colors) {
    colors = compose(base, offset)
    cache.set(key, colors)
  }
  return colors
}
