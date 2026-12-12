// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import art from '../src/data/coverArt.json' with { type: 'json' }
import tags from '../src/data/tags.json' with { type: 'json' }
import { coverTag, coverOrnaments } from '../src/lib/coverOrnaments.ts'
import { coverTile } from '../src/lib/coverTiles.ts'

test('each category includes all its tags, including shared tags and the sample catalogue', () => {
  assert.equal(Object.keys(art.categories).length, 32)
  assert.equal(Object.keys(art.drawings).length, 410)
  for (const [category, labels] of Object.entries(tags)) {
    const pool = art.categories[category]
    for (const tag of labels) assert.ok(pool.includes(tag), tag)
    for (let i = 0; i < pool.length; i++) {
      const tag = coverTag(i * 8, category)
      assert.equal(tag, pool[i])
      assert.ok(art.drawings[tag])
    }
  }
  for (let i = 0; i < 18; i++) assert.ok(art.drawings[coverTile('名字', '作者', i).sampleTag])
})

test('specific tags take priority, aliases and unclassified texts resolve deterministically', () => {
  assert.equal(coverTag(12, '科幻', ['自定义', '科幻', '星际文明']), '星际文明')
  assert.equal(coverTag(12, '仙侠', ['仙侠/古典仙侠']), '古典仙侠')
  assert.equal(coverTag(12, '世界观', ['世界观', '仙侠']), '仙侠')
  assert.equal(coverTag(12, '科幻', ['科幻', '星际文明', '治愈']), '星际文明')
  assert.equal(coverTag(12, '青春'), '青春校园')
  assert.ok(art.categories.悬疑灵异.includes(coverTag(12, '悬疑')))
  const fallback = coverTag(37, '本地')
  assert.ok(art.drawings[fallback])
  assert.equal(fallback, coverTag(37, 'constructor', ['自定义']))
})

test('all three variants of every drawing can be displayed using both chosen colors', () => {
  for (const [tag, files] of Object.entries(art.drawings)) {
    assert.equal(files.length, 3)
    const render = layout => coverOrnaments(tag, layout, '#012345', '#abcdef')
    const images = [...render('plain').slice(0, 2), ...render('lower')]
    images.forEach((image, i) => {
      const svg = decodeURIComponent(image.href)
      assert.ok(svg.includes(files[i].replaceAll('@ink', '#012345').replaceAll('@spot', '#abcdef')))
      assert.match(svg, /#012345/)
      assert.match(svg, /#abcdef/)
      assert.doesNotMatch(svg, /<script|<image|foreignObject|href=|@ink|@spot|var\(/i)
    })
  }
})
