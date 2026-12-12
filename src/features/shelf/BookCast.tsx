// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react'
import { Star } from 'lucide-react'
import { collectCast, extractCard } from '@/lib/characterCards'
import { useApp, useI18n } from '@/state'
import type { BackendBook } from '@/lib/types'

export function BookCast({ book }: { book: BackendBook }) {
  const { t } = useI18n()
  const { aiSettings, setAiSettings, notify } = useApp()
  const [all, showAll] = useState(false)
  const volumes = book.novel_info?.plan?.volumes ?? []
  const cast = collectCast(volumes)
  const visible = all ? cast : cast.filter(c => c.role !== '守望配角')
  if (!cast.length) return null
  return <section className="cast-list mb-5">
    <div className="cast-head">
      <h3 className="font-semibold text-base">{t('角色设计')}</h3>
      <button className="text-action ml-auto" aria-expanded={all} onClick={() => showAll(!all)}>
        {t(all ? '收起详情' : '详细信息')} · {cast.length}
      </button>
    </div>
    {visible.map(person => {
      const { name, role, appearances } = person
      const latest = appearances[appearances.length - 1].member
      const snapshot = extractCard(person)
      const count = snapshot.examples.length
      const saved = aiSettings.character_cards?.some(c => c.source === book.title && c.name === name &&
        c.personality === snapshot.personality && c.examples.length === count && c.examples.every((s, i) => s === snapshot.examples[i]))
      return <article className="cast-card" key={name}>
        <div className="cast-head">
          <strong>{name}</strong><span className="cast-role">{t(role)}</span>
          <button className="text-action ml-auto" disabled={saved} onClick={() => {
            const card = { ...snapshot, id: crypto.randomUUID(), enabled: true, source: book.title }
            setAiSettings(s => ({ ...s, character_cards: [card, ...(s.character_cards ?? [])] }))
            notify(t('已添加到我的角色') + ' · ' + name)
          }}><Star size={15} fill={saved ? 'currentColor' : 'none'} />{t(saved ? '已收藏' : '收藏此角色')}</button>
        </div>
        <p className="whitespace-pre-wrap">{latest.personality}</p>
        <details key={String(all)} open={all}>
          <summary>{t('示例对话')} · {count}</summary>
          {appearances.map(({ member, index }) => <div key={index} className="mt-3">
            <strong>{t('第 {0} 卷', index + 1)} · {t(member.role)}</strong>
            {member !== latest && <p>{member.personality}</p>}
            {member.examples.map((section, i) => <div className="mt-2" key={i}>
              <small className="muted">{t('第 {0} 节', i + 1)} · {volumes[index].sections[i]?.title}</small>
              {section.map(([other, line, reply], j) => <p key={j} className="cast-lines">
                <span className="muted">{other}：{line}</span><br />{name}：{reply}
              </p>)}
            </div>)}
          </div>)}
        </details>
      </article>
    })}
  </section>
}
