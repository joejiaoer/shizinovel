// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultBackground, paperColors, paperInk, paperPixels, restoreBackground } from '../src/lib/readingPaper.ts'

test('existing backgrounds keep their grain and new preferences restore independently', () => {
  assert.deepEqual(restoreBackground({ paper: 'plain' }), defaultBackground)
  assert.deepEqual(restoreBackground({}), defaultBackground)
  for (const paper of ['fine', 'matte']) {
    const old = restoreBackground({ paper })
    assert.equal(old.paperEnabled, true)
    assert.equal(old.coverMark, false)
    assert.equal(old.paper, paper)
    const saved = { ...old, dayColor: '#feeada', nightColor: '#123456', paperEnabled: false, coverMark: true }
    assert.deepEqual(restoreBackground(saved), saved)
  }
  assert.deepEqual(restoreBackground({ dayColor: 'bad', nightColor: '#fe0', paper: 'unknown' }), defaultBackground)
})

test('the foreground follows the actual paper color even when day and night are reversed', () => {
  for (const color of paperColors.dayColor) assert.equal(paperInk(color), '#28251f')
  for (const color of paperColors.nightColor) assert.equal(paperInk(color), '#ece9e3')
  assert.equal(paperInk('#000000'), '#ece9e3')
  assert.equal(paperInk('#ffffff'), '#28251f')
})

test('paper grain is reproducible, translucent and includes both highlights and shadows', () => {
  const pixels = paperPixels()
  assert.deepEqual(pixels, paperPixels())
  const size = Math.sqrt(pixels.length / 4)
  assert.ok(Number.isInteger(size) && size >= 256)
  let light = 0, dark = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]
    assert.ok(alpha <= 52)
    if (alpha && pixels[i] > 200) light++
    if (alpha && pixels[i] < 100) dark++
  }
  assert.ok(Math.min(light, dark) > size * size * 0.4)
})

test('opposite tile edges have the same grain variation as neighbouring pixels', () => {
  const pixels = paperPixels()
  const size = Math.sqrt(pixels.length / 4)
  const tone = (x, y) => {
    const i = 4 * (x + size * y)
    return (pixels[i] > 128 ? 1 : -1) * pixels[i + 3]
  }
  for (const value of [tone, (x, y) => tone(y, x)]) {
    let edge = 0, interior = 0
    for (let y = 0; y < size; y++) {
      edge += Math.abs(value(0, y) - value(size - 1, y))
      for (let x = 1; x < size; x++) interior += Math.abs(value(x, y) - value(x - 1, y))
    }
    const ratio = edge / (interior / (size - 1))
    assert.ok(ratio > 0.8 && ratio < 1.2, String(ratio))
  }
})
