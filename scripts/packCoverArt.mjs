// SPDX-License-Identifier: AGPL-3.0-or-later
// Run with node scripts/packCoverArt.mjs after updating the source SVG collection.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const root = resolve(project, '../002素材/svg图案')
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
const { tags, variants, viewBox } = manifest
if (viewBox !== '0 0 120 120' || variants.join() !== '01_emblem,02_corner,03_mark') {
  throw new Error('Unexpected SVG format')
}

const categories = {}
const drawings = {}
const assets = new Set()
for (const [tag, entry] of Object.entries(tags)) {
  for (const group of entry.allCategories) (categories[group] ??= []).push(tag)
  if (entry.files.length !== variants.length) throw new Error(tag)
  drawings[tag] = entry.files.map((file, index) => {
    if (!file.endsWith('_0' + (index + 1) + '.svg')) throw new Error(file)
    const svg = readFileSync(join(root, file), 'utf8').trim()
    if (!svg.includes('viewBox="' + viewBox + '"') || !svg.endsWith('</svg>')) throw new Error(file)
    assets.add(file)
    // Store only the drawing. Tokens are replaced with computed colors inside an isolated SVG image.
    return svg.slice(svg.indexOf('>') + 1, -6).trim().replace(/>\s+</g, '><')
      .replaceAll('var(--cover-paper, #2B2623)', '@ink')
      .replaceAll('var(--cover-accent, #C8553D)', '@spot')
  })
}
if (Object.keys(drawings).length !== manifest.totalTags || assets.size !== manifest.totalFiles ||
    JSON.stringify(drawings).includes('var(')) throw new Error('Check asset counts and color variables')

const rows = data => Object.entries(data).map(([k, v]) => '  ' + JSON.stringify(k) + ': ' + JSON.stringify(v)).join(',\n')
writeFileSync(join(project, 'src/data/coverArt.json'),
  '{"categories": {\n' + rows(categories) + '\n}, "drawings": {\n' + rows(drawings) + '\n}}\n')
console.log(Object.keys(categories).length, 'categories,', Object.keys(drawings).length, 'tags,', assets.size, 'SVGs')
