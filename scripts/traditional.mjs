// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile, writeFile } from 'node:fs/promises'
import { Converter } from 'opencc-js'

const source = new URL('../src/', import.meta.url)
async function read(name) {
  return JSON.parse(await readFile(new URL(name + '.json', source), 'utf8'))
}

// tw 只处理繁体字形。twp 还会替换地区用词，不适用于本项目。
const convert = Converter({ from: 'cn', to: 'tw' })
const simplified = await read('locales/zh-CN')
const startup = await read('locales/startup')
const tags = await read('data/tags')
const colors = await read('data/peise')

// 通用词条使用英文词典的简体键，补上尚未收录的界面文案。
const keys = new Set([
  ...Object.keys(await read('locales/en')),
  ...Object.keys(simplified),
  ...startup.flat(),
  '最近阅读',
  '发送',
])
const names = new Set([...Object.keys(tags), ...Object.values(tags).flat(), ...Object.keys(colors)])

const dictionaries = {
  'zh-TW': Object.fromEntries([...keys].map(key => [key, convert(simplified[key] ?? key)])),
  'zh-TW-names': Object.fromEntries([...names].map(key => [key, convert(key)]).filter(([key, value]) => key !== value)),
}

for (const [name, entries] of Object.entries(dictionaries)) {
  const file = new URL('locales/' + name + '.json', source)
  const json = JSON.stringify(entries, null, 2) + '\n'
  if (process.argv.includes('--check')) {
    if ((await readFile(file, 'utf8')).replaceAll('\r\n', '\n') !== json) {
      throw new Error(name + '.json 已过期，请运行 npm run i18n:tw')
    }
  } else {
    await writeFile(file, json)
  }
}
