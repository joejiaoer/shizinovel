// SPDX-License-Identifier: AGPL-3.0-or-later

import { avatarColors, randomColors } from './peise.ts'

export interface Pattern {
  formula: string
  ink: string
  background: string
}

export type AvatarValue = number | Pattern
export const formulaLimit = 160

// The first nine positions are stable for old profiles, characters and comments.
export const avatarPresets: Pattern[] = [
  { formula: '0.32+sqrt(abs(cos(3*t))) | 0.2', ...avatarColors('柿红') },
  { formula: 'cos(4*t)', ...avatarColors('青黛') },
  { formula: '1/(1+2.8*abs(sin(2*t)))', ...avatarColors('鹅黄') },
  { formula: '0.44+sqrt(abs(sin(2*t))) | 0.64', ...avatarColors('海棠红') },
  { formula: '0.6+0.4*cos(12*t) | 0.12', ...avatarColors('黛绿') },
  { formula: '0.52+0.38*sin(6*t)+0.16*sin(12*t)', ...avatarColors('浅紫藤萝') },
  { formula: '0.75+0.25*cos(8*t) | 0.38+0.22*cos(8*t)', ...avatarColors('藕荷') },
  { formula: '0.25+0.75*cos(4*t)^4 | 0.12', ...avatarColors('青莲') },
  { formula: '0.45+sqrt(abs(cos(2*t))) | 0.2+abs(cos(2*t))', ...avatarColors('天水碧') },
  { formula: '0.8+0.2*sqrt(max(0,cos(10*t))) | 0.8-0.2*sqrt(max(0,cos(10*t)))', ...avatarColors('霁蓝') },
  { formula: '1/(1+abs(cos(2*t)))^2 | 0.18', ...avatarColors('藤萝紫') },
  { formula: '0.2+abs(sin(5*t))^0.65', ...avatarColors('缃绮') },
]

export function randomAvatar(random = Math.random): Pattern {
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)]
  const { ink, background } = randomColors(random)
  const n = pick([2, 3, 4, 5, 6, 8])
  const wave = `${pick(['sin', 'cos'])}(${n}*t)`
  const power = pick([0.45, 0.7, 1, 1.5, 2, 3])
  const hole = pick(['', ' | 0.14', ' | 0.2'])
  const dots = `0.2*sqrt(max(0,cos(${pick([6, 8, 10, 12])}*t)))`
  const formula = pick([
    `0.26+0.74*abs(${wave})^${power}${hole}`,
    `1/(1+${pick([1, 1.8, 3])}*abs(${wave}))${hole}`,
    `0.72+0.28*cos(${2*n}*t) | 0.36+0.23*sin(${2*n}*t)`,
    `abs(${wave})^${power}`,
    `0.4+sqrt(abs(${wave})) | 0.2+0.85*abs(${wave})`,
    `0.24+abs(cos(${n}*t+${pick([0.4, 0.65, 1])}*sin(${2*n}*t)))^0.6${hole}`,
    `0.56+0.36*sin(${2*n}*t)+0.16*sin(${4*n}*t)`,
    `0.8+${dots} | 0.8-${dots}`,
  ])
  return { formula, ink, background }
}

type Radius = (t: number) => number
const functions = new Map<string, (x: number) => number>([
  ['cos', Math.cos], ['sin', Math.sin], ['abs', Math.abs], ['sqrt', Math.sqrt],
])

// Parse a bounded arithmetic expression. Identifiers never resolve to JS objects.
function compile(source: string): Radius {
  const tokens = source.toLowerCase().replace(/^\s*r\s*=/, '').match(/\d+(?:\.\d*)?|\.\d+|[a-z]+|[^\s]/g) ?? []
  let i = 0
  function expect(token: string) {
    if (tokens[i++] !== token) throw Error('syntax')
  }
  function atom(): Radius {
    const token = tokens[i++]
    if (token === 't' || token === 'θ') return t => t
    if (token === 'pi' || token === 'π') return () => Math.PI
    if (token === '(') {
      const inner = expression()
      expect(')')
      return inner
    }
    const fn = functions.get(token)
    if (fn || token === 'min' || token === 'max') {
      expect('(')
      const x = expression()
      if (fn) {
        expect(')')
        return t => fn(x(t))
      }
      expect(',')
      const y = expression()
      expect(')')
      const pair = token === 'min' ? Math.min : Math.max
      return t => pair(x(t), y(t))
    }
    const value = Number(token)
    if (!Number.isFinite(value)) throw Error('syntax')
    return () => value
  }
  function power(): Radius {
    if (tokens[i] === '-' || tokens[i] === '+') {
      const sign = tokens[i++] === '-' ? -1 : 1
      const x = power()
      return t => sign * x(t)
    }
    const base = atom()
    if (tokens[i] !== '^') return base
    i++
    const exponent = power()
    return t => base(t) ** exponent(t)
  }
  function product(): Radius {
    let left = power()
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op = tokens[i++], x = left, y = power()
      left = op === '*' ? t => x(t) * y(t) : t => x(t) / y(t)
    }
    return left
  }
  function expression(): Radius {
    let left = product()
    while (tokens[i] === '+' || tokens[i] === '-') {
      const op = tokens[i++], x = left, y = product()
      left = op === '+' ? t => x(t) + y(t) : t => x(t) - y(t)
    }
    return left
  }
  const radius = expression()
  if (i !== tokens.length) throw Error('syntax')
  return radius
}

const steps = Array.from({ length: 360 }, (_, i) => Math.PI * i / 360)
const paths = new Map<string, string>()

// A second contour toggles the fill inside it. Negate rounded coordinates
// instead of resampling the second half, even for non-periodic expressions.
export function avatarPath(formula: string): string | undefined {
  if (typeof formula !== 'string' || formula.length > formulaLimit) return
  const cached = paths.get(formula)
  if (cached) return cached
  const parts = formula.split('|')
  if (parts.length > 2) return
  let contours: number[][]
  try {
    contours = parts.map(part => {
      const radius = compile(part)
      return steps.map(t => Math.abs(radius(t)))
    })
  } catch {
    return
  }
  const peak = Math.max(...contours.flat())
  if (!Number.isFinite(peak) || peak <= 0) return
  const [outer, inner] = contours
  const area = outer.reduce((sum, r, i) =>
    sum + Math.abs((r / peak) ** 2 - ((inner?.[i] ?? 0) / peak) ** 2), 0)
  if (area < 0.001 * steps.length) return
  const path = contours.map(radii => {
    const points = steps.map((t, i) => {
      const r = radii[i] / peak * 4200
      return [Math.round(r * Math.cos(t)) / 100, Math.round(r * Math.sin(t)) / 100]
    })
    return 'M' + points.concat(points.map(([x, y]) => [-x, -y])).join(' ') + 'Z'
  }).join('')
  if (paths.size >= 128) paths.delete(paths.keys().next().value!)
  paths.set(formula, path)
  return path
}

const color = /^#[a-f0-9]{6}$/i
export function resolveAvatar(value: AvatarValue): Pattern {
  if (typeof value === 'number') {
    if (avatarPresets[value]) return avatarPresets[value]
    // Temporary readers get a persistent 32-bit seed from the backend.
    let seed = value
    return randomAvatar(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    })
  }
  return value && color.test(value.ink) && color.test(value.background) && avatarPath(value.formula)
    ? value : avatarPresets[0]
}

export function sameAvatar(a: AvatarValue, b: AvatarValue) {
  const x = resolveAvatar(a), y = resolveAvatar(b)
  return x.formula === y.formula && x.ink === y.ink && x.background === y.background
}
