// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { createI18n, languages, normalizeLanguage } from '../src/lib/i18n.ts'
import { readerLabels } from '../src/locales/readerLabels.ts'
import traditional from '../src/locales/zh-TW.json' with { type: 'json' }

const tw = createI18n('zh-TW')

test('Chinese options stay together and old settings default to simplified', () => {
  assert.deepEqual(languages.slice(0, 2), [
    { code: 'zh-CN', name: '简体中文' },
    { code: 'zh-TW', name: '繁體中文' },
  ])
  assert.equal(normalizeLanguage('zh-Hant'), 'zh-TW')
  for (const value of [undefined, 'unknown', 'constructor']) assert.equal(normalizeLanguage(value), 'zh-CN')
})

test('traditional UI preserves wording, placeholders and user text', () => {
  assert.equal(tw.t('导出'), '導出')
  assert.equal(tw.t('发送'), '發送')
  assert.equal(tw.t('关闭窗口'), '關閉')
  assert.equal(tw.t('已导出《{0}》.zip', '简体书名'), '已導出《简体书名》.zip')
  assert.equal(tw.diagnostic('无法创建数据目录: 我的目录'), '無法創建數據目錄: 我的目录')
  assert.equal(tw.displayName('东方玄幻'), '東方玄幻')
  assert.equal(tw.displayName('自定义标签'), '自定义标签')
  assert.equal(tw.chapterLabel(0), '第一章')
  assert.equal(tw.wordSpace, '')
  for (const [key, value] of Object.entries(traditional)) {
    assert.deepEqual(value.match(/\{\d+\}/g), key.match(/\{\d+\}/g), key)
  }
})

test('immersive labels are translated after resolving display wording', () => {
  for (const label of Object.values(readerLabels)) assert.ok(Object.hasOwn(traditional, label), label)
  assert.equal(createI18n('zh-TW', true).t('任务列表'), '站內私信')
  assert.equal(createI18n('zh-CN', true).t('任务列表'), '站内私信')
})

test('immersive collections, follow actions and the last-author notice use reader wording', () => {
  const { t } = createI18n('zh-CN', true)
  assert.equal(t('我的角色'), '收藏角色')
  assert.equal(t('主编与作者管理'), '我的关注')
  assert.equal(t('请至少开启一位主编和一位作者。'), '请至少关注一位作者。')
  assert.equal(t('已添加到我的角色'), '已收藏')
  assert.equal(createI18n('zh-CN').t('我的角色'), '我的角色')
  assert.equal(createI18n('en-US', true).t('我的角色'), 'Saved characters')
  assert.equal(createI18n('en-US', true).t('收藏此角色'), 'Save character')
  for (const { code } of languages.filter(l => !l.code.startsWith('zh-'))) {
    const reader = createI18n(code, true)
    for (const key of ['关注', '取消关注', '作者推荐', '已关注全部作者', '请至少关注一位作者。']) {
      assert.notEqual(reader.t(key), key, code + ' ' + key)
    }
  }
})
