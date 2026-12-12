// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { useI18n } from '@/state'
import { colorsByHue, type ColorName } from '@/lib/peise'
import '@/styles/peise.css'

const stops = [0, 18, 38, 65, 115, 155, 182, 204, 237, 282, 323, 360].map(hue => {
  const index = colorsByHue.findIndex(c => !c.saturation || c.hue >= hue)
  return { index, hue, color: hue === 360 ? '#928f8d' : `hsl(${hue} 54% ${hue === 38 ? 59 : 52}%)` }
})

export function ColorLibrary({ active, select }: { active?: ColorName; select: (name: ColorName) => void }) {
  const { t, displayName } = useI18n()
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const colors = term ? colorsByHue.filter(({ name, hex }) =>
    name.includes(term) || displayName(name).includes(term) || hex.includes(term)) : colorsByHue
  const grid = useRef<HTMLDivElement>(null)
  const [focused, focus] = useState(0)
  function jump(index: number, moveFocus = false) {
    const list = grid.current
    const item = list?.children[index]
    if (!list || !(item instanceof HTMLButtonElement)) return
    list.scrollTop = item.offsetTop - 4
    if (moveFocus) item.focus({ preventScroll: true })
    focus(index)
  }

  useEffect(() => {
    if (!term && active) {
      const index = colorsByHue.findIndex(c => c.name === active)
      const list = grid.current
      const item = list?.children[index]
      if (list && item instanceof HTMLElement &&
          (item.offsetTop < list.scrollTop || item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)) {
        jump(index)
      }
    }
  }, [term, active])

  return <div className="peise-library">
    <div className="peise-toolbar">
      <strong>{t('传统色')} <small>{colors.length}</small></strong>
      <div className="peise-search">
        <Search size={15} />
        <input type="search" aria-label={t('色名或 HEX')} placeholder={t('色名或 HEX')} value={query}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (term && colors.length) select(colors[0].name)
          }}
          onChange={e => { search(e.target.value); focus(0) }} />
      </div>
    </div>
    {!term && <div className="peise-spectrum" role="group" aria-label={t('色相')}>
      {stops.map(({ hue, index, color }) => {
        const title = hue === 360 ? t('灰阶') : t('色相') + ' ' + hue + '°'
        return <button key={hue} type="button" title={title} aria-label={title}
          onClick={event => jump(index, event.detail === 0)}><span style={{ backgroundColor: color }} /></button>
      })}
    </div>}
    <div className="peise-grid" key={term} ref={grid} onKeyDown={e => {
      if (!e.key.startsWith('Arrow')) return
      e.preventDefault()
      const columns = getComputedStyle(e.currentTarget).gridTemplateColumns.split(' ').length
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -columns : columns
      const next = e.currentTarget.children[focused + step]
      if (next instanceof HTMLButtonElement) next.focus()
    }}>
      {colors.map(({ name, hex, luminance }, index) =>
        <button key={name} type="button" aria-pressed={active === name}
          tabIndex={index === focused ? 0 : -1} onFocus={() => focus(index)}
          style={{ backgroundColor: hex, color: luminance > 0.179 ? '#14110e' : '#fff' }} title={hex}
          onClick={() => select(name)}>{displayName(name)}</button>)}
      {!colors.length && <small className="col-span-full muted">{t('未找到匹配的颜色')}</small>}
    </div>
  </div>
}
