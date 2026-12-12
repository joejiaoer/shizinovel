// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import creative from '../src/data/creativePersonas.json' with { type: 'json' }
import tags from '../src/data/tags.json' with { type: 'json' }
import art from '../src/data/coverArt.json' with { type: 'json' }
import { presetBooks, sameBook } from '../src/lib/books.ts'
import { coverTag } from '../src/lib/coverOrnaments.ts'
import { coverTile } from '../src/lib/coverTiles.ts'

const validTags = new Set([
  ...Object.keys(tags),
  ...Object.values(tags).flat(),
])
const presetAuthorNames = new Set(creative.authors.map(a => a.name))
const presetEditorNames = new Set(creative.editors.map(e => e.name))

test('custom trials with identical display titles and summaries keep separate identities', () => {
  const original = presetBooks[0]
  const custom = { ...original, id: 210, novel_info: { ...original.novel_info, custom: { supporting: [], free_text: '' } } }
  assert.equal(sameBook(original, custom), false)
  assert.equal(sameBook(custom, { ...custom, id: 211 }), false)
  assert.equal(sameBook(custom, { ...custom }), true)
  assert.equal(sameBook(original, { ...original, id: 212 }), true)
})

test('preset books have balanced male/female channels, valid tags, and use creativePersonas.json creators', () => {
  assert.equal(presetBooks.length, 18)
  assert.equal(presetBooks.filter(b => b.audience === 'male').length, 9)
  assert.equal(presetBooks.filter(b => b.audience === 'female').length, 9)
  assert.equal(presetBooks.slice(0, 6).filter(b => b.audience === 'male').length, 3)
  assert.equal(presetBooks.slice(0, 6).filter(b => b.audience === 'female').length, 3)

  const titles = new Set()
  const usedAuthors = new Set()
  const usedEditors = new Set()
  for (const book of presetBooks) {
    assert.ok(!titles.has(book.title), `duplicate title: ${book.title}`)
    titles.add(book.title)

    assert.ok(Object.hasOwn(tags, book.genre), `genre not in tags.json: ${book.genre}`)
    assert.ok(book.novel_info, `missing novel_info for ${book.title}`)
    assert.equal(book.novel_info.tags[0], book.genre)
    assert.ok(book.novel_info.tags.length >= 4, `expected >=4 tags for ${book.title}`)
    for (const tag of book.novel_info.tags) {
      assert.ok(validTags.has(tag), `invalid tag "${tag}" in ${book.title}`)
    }

    assert.ok(book.protagonist?.trim().length, `missing protagonist for ${book.title}`)
    assert.equal(book.protagonist, book.novel_info.protagonist)
    assert.ok(['短篇','中篇','长篇','无限流'].includes(book.novel_info.length))
    assert.equal(book.novel_info.editor.preference, '')
    assert.ok(book.novel_info.opening_title.trim().length, `missing opening_title for ${book.title}`)

    const { author, editor } = book.novel_info
    assert.equal(author.name, book.author)
    assert.ok(presetAuthorNames.has(author.name), `author not in creativePersonas.json: ${author.name}`)
    assert.ok(presetEditorNames.has(editor.name), `editor not in creativePersonas.json: ${editor.name}`)
    usedAuthors.add(author.name)
    usedEditors.add(editor.name)

    assert.deepEqual(book.personas, { editor, author })
    const tile = coverTile(book.title, book.author, book.id - 1)
    const ornamentTag = coverTag(tile.seed, book.genre, book.novel_info.tags)
    assert.ok(art.drawings[ornamentTag], `missing cover drawing for ${ornamentTag}`)
  }

  assert.equal(usedAuthors.size, creative.authors.length, 'all preset authors should be represented')
  assert.equal(usedEditors.size, creative.editors.length, 'all preset editors should be represented')
})
