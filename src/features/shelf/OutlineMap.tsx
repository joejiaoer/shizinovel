// SPDX-License-Identifier: AGPL-3.0-or-later

import { EyeOff, Network, NotebookPen, UsersRound } from 'lucide-react'
import { useI18n } from '@/state'
import type { NovelInfo } from '@/lib/types'

export interface OutlineSelection {
  volume: number
  view: 'event' | 'section' | 'story' | 'chapter' | 'opening' | 'cast' | 'secrets'
  section?: number
  story?: number
  chapter?: number
}

export function OutlineMap({ plan, written, focus, choose }: {
  plan: NonNullable<NovelInfo['plan']>
  written: number
  focus: OutlineSelection
  choose: (next: OutlineSelection) => void
}) {
  const { t, chapterLabel } = useI18n()
  const vi = focus.volume
  const volume = plan.volumes[vi]
  const count = plan.outline.length
  const origin = count > 3 ? 150 : (vi + 0.5) * 300 / count
  const selectVolume = (index: number) => choose({ view: 'event', volume: index })
  return <nav className="outline-map" aria-label={t('大纲结构图')}>
    <div className="map-title">
      <strong><Network size={17} />{t('大纲结构图')}</strong>
      <small><i />{t('已写')}<i />{t('待写')}</small>
    </div>
    {count > 3 && <select value={vi} aria-label={t('大事件')} onChange={e => selectVolume(Number(e.target.value))}>
      {plan.outline.map((event, i) => <option value={i} key={i}>{t('第 {0} 卷', i + 1)} · {event.title}</option>)}
    </select>}
    <div className="map-volumes">
      {plan.outline.map((event, i) => {
        if (count > 3 && i !== vi) return null
        const chapters = plan.volumes[i]?.sections.flatMap(s => s.stories.flatMap(story => story.chapters))
        const done = chapters?.filter(ch => ch.chapter <= written).length ?? 0
        return <button key={i} aria-pressed={vi === i} onClick={() => selectVolume(i)}>
          <small>{t('第 {0} 卷', i + 1)}</small>
          <strong>{event.title}</strong>
          <small>{chapters ? t('已写 {0} / {1} 章', done, chapters.length) : t('待细化')}</small>
          {chapters && <span className="map-progress"><i style={{width: (done / chapters.length * 100) + '%'}} /></span>}
        </button>
      })}
    </div>
    {volume && <>
      <svg className="map-links" viewBox="0 0 300 32" preserveAspectRatio="none" aria-hidden="true">
        <path d={`M${origin} 0V15 M50 32V15H250V32 M150 15V32`} />
      </svg>
      <div className="map-sections">
        {volume.sections.map((section, si) => <div className="map-branch" key={si}>
          <button className="map-section" aria-pressed={si === focus.section}
            onClick={() => choose({ view: 'section', volume: vi, section: si })}>
            <small>{t('第 {0} 节', si + 1)}</small>
            <strong>{section.title}</strong>
          </button>
          {section.stories.map((story, gi) => {
            const path = { volume: vi, section: si, story: gi }
            const selected = focus.section === si && focus.story === gi
            return <div className="map-story" key={gi} data-selected={selected}>
              <button aria-pressed={selected && focus.view === 'story'} title={story.summary}
                onClick={() => choose({ ...path, view: 'story' })}>{t('小故事')} {gi + 1}</button>
              <div className="map-chapters">
                {story.chapters.map((ch, ci) => <button key={ch.chapter}
                  title={ch.title} aria-label={chapterLabel(ch.chapter - 1) + ' ' + ch.title}
                  data-written={ch.chapter <= written} aria-pressed={selected && focus.chapter === ci}
                  onClick={() => choose({ ...path, view: 'chapter', chapter: ci })}>{ch.chapter}</button>)}
              </div>
            </div>
          })}
        </div>)}
      </div>
    </>}
    <div className="map-extras">
      <button aria-pressed={focus.view === 'opening'} onClick={() => choose({volume: vi, view: 'opening'})}>
        <NotebookPen size={16} />{t('首章人设')}</button>
      {volume && <button aria-pressed={focus.view === 'cast'} onClick={() => choose({volume: vi, view: 'cast'})}>
        <UsersRound size={16} />{t('角色设计')} · {volume.cast.length}</button>}
      {!!volume?.secrets.length && <button aria-pressed={focus.view === 'secrets'} onClick={() => choose({volume: vi, view: 'secrets'})}>
        <EyeOff size={16} />{t('暗线 · 展开含剧透')}</button>}
    </div>
  </nav>
}
