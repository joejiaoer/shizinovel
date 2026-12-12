// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { avatarColors, colorNames, colorsByHue, nameByHex, normalizeHex, palette } from '../src/lib/peise.ts'
import source from '../src/data/peise.json' with { type: 'json' }
import { avatarPresets, randomAvatar, resolveAvatar } from '../src/lib/avatar.ts'
import { coverTile } from '../src/lib/coverTiles.ts'

function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(part => {
    const channel = parseInt(part, 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

test('all 751 palettes use traditional colors and distinguish foreground from background', () => {
  assert.equal(colorNames.length, 751)
  assert.equal(nameByHex.size, 751)
  assert.equal(palette('柿红').ground, '#f2481b')
  assert.equal(palette('霁蓝').ground, '#1e5a8f')
  for (const name of colorNames) {
    const { ground, paper, accent } = palette(name)
    assert.equal(nameByHex.get(ground), name)
    assert.ok(nameByHex.has(paper) && nameByHex.has(accent))
    assert.equal(new Set([ground, paper, accent]).size, 3)
    const [a, b] = [luminance(ground), luminance(paper)].sort((x, y) => x - y)
    assert.ok((b + 0.05) / (a + 0.05) >= 3, name)
  }
})

test('the picker follows hue, then grayscale, without reordering seeded colors', () => {
  assert.deepEqual(colorNames, Object.keys(source))
  assert.deepEqual(colorsByHue.map(c => c.name).sort(), [...colorNames].sort())
  let previous = -1
  for (const { hex } of colorsByHue) {
    const [r, g, b] = hex.slice(1).match(/../g).map(x => parseInt(x, 16))
    const high = Math.max(r, g, b)
    const range = high - Math.min(r, g, b)
    const sector = high === r ? (g - b) / range : high === g ? 2 + (b - r) / range : 4 + (r - g) / range
    const hue = range ? (sector * 60 + 360) % 360 : 360
    assert.ok(hue >= previous - 1e-8, hex)
    previous = hue
  }
  assert.equal(previous, 360)
})

test('custom theme colors accept exactly three or six hex digits', () => {
  for (const input of ['#aBc', 'abc', ' AaBbCC ', '#aabbcc']) assert.equal(normalizeHex(input), '#aabbcc')
  for (const input of ['', '##aaa', '12', '#xyg', '1234', 'abcdef0', '#ff00ff88']) assert.equal(normalizeHex(input), null)
})

test('sample and generated covers and avatars share the offline library', () => {
  for (let i = 0; i < colorNames.length; i++) {
    const { background, ink } = avatarPresets[i] ?? randomAvatar(() => i / colorNames.length)
    assert.deepEqual(avatarColors(nameByHex.get(background)), { background, ink })
    const tile = coverTile('书名' + i, '作者', i < 18 ? i : undefined)
    for (const color of [tile.ground, tile.ink, tile.spot]) assert.ok(nameByHex.has(color))
  }
  const custom = { formula: 'cos(4*t)', ink: '#abcd12', background: '#992233' }
  assert.deepEqual(resolveAvatar(custom), custom)
})

test('tile colors are muted and both ornament colors contrast with every tile surface', () => {
  function ratio(x, y) {
    const a = luminance(x), b = luminance(y)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }
  for (let i = 0; i < 3000; i++) {
    const tile = coverTile('夜话' + i, '许晚', i < 18 ? i : undefined)
    for (const color of [tile.ground, tile.paper, tile.accent]) {
      const rgb = color.slice(1).match(/../g).map(part => parseInt(part, 16))
      const hi = Math.max(...rgb), lo = Math.min(...rgb)
      assert.ok(hi - lo <= 0.33 * (255 - Math.abs(hi + lo - 255)), color)
      assert.ok(ratio(tile.ink, color) >= 5, tile.ink + ' on ' + color)
      assert.ok(ratio(tile.spot, color) >= 3, tile.spot + ' on ' + color)
    }
    assert.ok(ratio(tile.ink, tile.spot) >= 1.65)
  }
})
