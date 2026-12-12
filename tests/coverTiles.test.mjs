// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { bannerTile, coverTile } from '../src/lib/coverTiles.ts'

test('the launch banner shares cover patterns and skips an immediately repeated motif', () => {
  const indices = new Set()
  for (let i = 0; i < 256; i++) {
    const cover = coverTile('星河' + i, '北岛')
    const banner = bannerTile(cover.seed)
    assert.deepEqual(banner, cover)
    indices.add(banner.index)
    const rerolled = bannerTile(cover.seed, String(banner.index))
    assert.notEqual(rerolled.index, banner.index)
    assert.notEqual(rerolled.shape, banner.shape)
  }
  assert.equal(indices.size, 18)
})

test('each sample shows a distinct motif', () => {
  const samples = Array.from({ length: 18 }, (_, i) => coverTile('书名', '作者', i))
  assert.equal(new Set(samples.map(tile => tile.shape)).size, samples.length)
  assert.deepEqual(coverTile('书名', '作者', 18), coverTile('书名', '作者'))
})

test('all eight title layouts are available independently of the book ID', () => {
  const layouts = ['corner', 'band', 'right', 'lower', 'top', 'left', 'center', 'label']
  assert.deepEqual(layouts.map((_, i) => coverTile('书名', '作者', i).titleStyle), layouts)
  const generated = Array.from({ length: 256 }, (_, i) => coverTile('青山' + i, '晚棠').titleStyle)
  assert.deepEqual(new Set(generated), new Set(layouts))
})

test('title and author generate a stable tile across normalized text and reloads', () => {
  const tile = coverTile('Café', '林深')
  assert.deepEqual(coverTile('Cafe\u0301', '林深'), tile)
  assert.deepEqual(coverTile('Café', '林深'), tile)
  assert.notDeepEqual(coverTile('Café', '晚棠'), tile)
})

test('generated books use bounded repeat counts, quarter turns and finite paths', () => {
  const variants = new Set()
  for (let i = 0; i < 1000; i++) {
    const tile = coverTile('第' + i + '本书', '测试作者')
    assert.ok([2, 3, 4, 5].includes(tile.columns))
    assert.ok([0, 90, 180, 270].includes(tile.rotation))
    for (const color of [tile.ground, tile.paper, tile.accent]) assert.match(color, /^#[a-f0-9]{6}$/)
    for (const path of [tile.shape, tile.detail].filter(Boolean)) {
      assert.match(path, /^M/)
      assert.doesNotMatch(path, /NaN|Infinity|undefined/)
    }
    variants.add(JSON.stringify(tile))
  }
  assert.ok(variants.size > 800)
})
