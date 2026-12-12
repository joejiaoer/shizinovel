// SPDX-License-Identifier: AGPL-3.0-or-later

import { useI18n } from '@/state'
import type { CustomContent } from '@/lib/types'

export function CustomContentView({ content }: { content: CustomContent }) {
  const { t } = useI18n()
  return <>
    <h3>{t('标题')}</h3><p>{content.title || '—'}</p>
    <h3>{t('简介')}</h3><p>{content.summary || '—'}</p>
    <h3>{t('主角信息')}</h3><p>{content.protagonist || '—'}</p>
    {content.supporting.map((s, i) => <div key={i}><h3>{t('配角信息')} {i + 1}</h3><p>{s}</p></div>)}
    <h3>{t('自由输入')}</h3><p>{content.free_text || '—'}</p>
  </>
}
