// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test'
import assert from 'node:assert/strict'
import { themes, currentTheme, customColors, applyTheme } from '../src/lib/themes.ts'
import { nameByHex } from '../src/lib/peise.ts'
import { defaultBackground, paperInk } from '../src/lib/readingPaper.ts'

test('each theme pairs distinct traditional colors with readable light and dark paper', () => {
  assert.equal(themes.length, 5)
  for (const key of ['primary', 'secondary', 'accent', 'dayColor', 'nightColor']) {
    const values = themes.map(t => t.colors[key])
    assert.equal(new Set(values).size, themes.length)
    for (const color of values) assert.ok(nameByHex.has(color))
  }
  for (const theme of themes) {
    const { dayColor, nightColor, primary } = theme.colors
    assert.equal(paperInk(dayColor), '#28251f')
    assert.equal(paperInk(nightColor), '#ece9e3')
    assert.equal(currentTheme({ ...theme.colors, primary: primary.toUpperCase() }), theme)
  }
})

test('changing themes preserves independent settings and the last custom colors', () => {
  const custom = { ...themes[0].colors, primary: '#883311', nightColor: '#123456' }
  const original = { ...defaultBackground, ...custom, customTheme: null,
    paperEnabled: true, coverMark: true, dark: true, size: 23 }
  assert.equal(currentTheme(original), undefined)
  let prefs = original
  for (const { colors } of themes) {
    prefs = { ...prefs, ...applyTheme(prefs, colors) }
    assert.deepEqual(prefs, { ...original, ...colors, customTheme: custom })
  }
  const saved = JSON.parse(JSON.stringify(prefs))
  assert.deepEqual(customColors(saved.customTheme), custom)
  assert.deepEqual(customColors(applyTheme(saved, saved.customTheme)), custom)
  assert.equal(customColors({ ...custom, primary: 'invalid' }), null)
  assert.equal(customColors(undefined), null)
})
