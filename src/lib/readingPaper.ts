// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState, type CSSProperties } from 'react'
import { themes } from './themes.ts'

export const paperColors = {
  dayColor: themes.map(theme => theme.colors.dayColor),
  nightColor: themes.map(theme => theme.colors.nightColor),
}

export const defaultBackground = {
  dayColor: paperColors.dayColor[0],
  nightColor: paperColors.nightColor[0],
  paper: 'matte' as 'fine' | 'matte',
  paperEnabled: false,
  coverMark: false,
}

type Background = typeof defaultBackground
type SavedBackground = Partial<Omit<Background, 'paper'>> & { paper?: string }

// Older backups stored texture and color together as plain, fine or matte.
export function restoreBackground(saved?: SavedBackground | null): Background {
  if (!saved) return defaultBackground
  const legacyPaper = saved.paper === 'matte' || saved.paper === 'fine'
  function color(key: keyof typeof paperColors) {
    const hex = saved?.[key]
    if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) return hex.toLowerCase()
    if (legacyPaper && saved?.paperEnabled === undefined) return key === 'dayColor' ? '#f5ecdf' : '#302824'
    return defaultBackground[key]
  }
  return {
    dayColor: color('dayColor'), nightColor: color('nightColor'),
    paper: saved.paper === 'fine' ? 'fine' : 'matte',
    paperEnabled: typeof saved.paperEnabled === 'boolean' ? saved.paperEnabled : legacyPaper,
    coverMark: saved.coverMark === true,
  }
}

export function paperInk(color: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  if (light < 0.1) return '#ece9e3'
  if (light > 0.36) return '#28251f'
  return light < 0.179 ? '#ffffff' : '#000000'
}

const side = 384

// Periodic noise at three scales: pulp clouds, short fibres and individual grains.
// A fixed seed keeps the sheet still when switching chapters or reopening the app.
export function paperPixels() {
  let seed = 0x5368697a
  function noise() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296 - 0.5
  }
  function layer(width: number, height: number) {
    const grid = Float32Array.from({ length: width * height }, noise)
    return (x: number, y: number) => {
      const u = x * width / side, v = y * height / side
      const left = Math.floor(u), top = Math.floor(v)
      const right = (left + 1) % width, bottom = (top + 1) % height
      const dx = u - left, dy = v - top
      const a = grid[top * width + left] * (1 - dx) + grid[top * width + right] * dx
      const b = grid[bottom * width + left] * (1 - dx) + grid[bottom * width + right] * dx
      return a * (1 - dy) + b * dy
    }
  }
  const pulp = layer(16, 16), fibres = layer(48, 288), grain = layer(192, 192)
  const pixels = new Uint8ClampedArray(side * side * 4)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const value = 15 * pulp(x, y) + 15 * fibres(x, y) + 22 * grain(x, y) + 33 * (noise() + noise())
      const i = (y * side + x) * 4
      pixels[i] = value > 0 ? 255 : 44
      pixels[i + 1] = value > 0 ? 250 : 32
      pixels[i + 2] = value > 0 ? 239 : 18
      pixels[i + 3] = Math.min(52, Math.abs(value))
    }
  }
  return pixels
}

// One small transparent tile for both themes and both strengths, cached for this document.
let texture: Promise<string> | undefined
async function createTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.putImageData(new ImageData(paperPixels(), side, side), 0, 0)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve))
  return blob ? 'url("' + URL.createObjectURL(blob) + '")' : ''
}

export function useReadingPaper(prefs: Background & { dark: boolean }): CSSProperties {
  const [image, setImage] = useState('')
  const enabled = prefs.paperEnabled
  useEffect(() => {
    if (!enabled) return
    let active = true
    texture ??= createTexture().catch(() => '')
    texture.then(value => { if (active) setImage(value) })
    return () => { active = false }
  }, [enabled])

  const color = prefs.dark ? prefs.nightColor : prefs.dayColor
  const wash = prefs.paper === 'fine' ? 'var(--fine-wash)' : 'var(--matte-wash)'
  return {
    '--paper-base': color,
    '--paper-ink': paperInk(color),
    backgroundColor: color,
    backgroundImage: enabled && image ? `linear-gradient(${wash}, ${wash}), ${image}` : 'none',
  } as CSSProperties
}
