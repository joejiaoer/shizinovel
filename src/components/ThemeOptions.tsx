// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useId, useState } from 'react'
import { Check, ChevronDown, Plus } from 'lucide-react'
import { useApp, useI18n } from '@/state'
import { paperColors, paperInk, useReadingPaper } from '@/lib/readingPaper'
import { themes, currentTheme, customColors, applyTheme } from '@/lib/themes'
import { normalizeHex } from '@/lib/peise'
import { ReadingSwitch, ReadingMark } from './ui'
import { ThemeColorDialog } from './ThemeColorDialog'
import { ThemeArt } from './ThemeArt'

const palette = [
  { key: 'primary', label: '主色' },
  { key: 'secondary', label: '辅色 1' },
  { key: 'accent', label: '辅色 2' },
] as const

type Slot = typeof palette[number]['key'] | keyof typeof paperColors
type OpenPicker = (slot: Slot, label: string) => void

function ColorPicker({ slot, label, open }: { slot: typeof palette[number]['key']; label: string; open: OpenPicker }) {
  const { t } = useI18n()
  const { prefs, updatePrefs } = useApp()
  const color = prefs[slot]
  const [value, setValue] = useState(color)
  useEffect(() => setValue(color), [color])

  function edit(text: string) {
    setValue(text)
    const hex = normalizeHex(text)
    if (hex && text.replace('#', '').trim().length === 6) updatePrefs({ [slot]: hex })
  }

  return (
    <div className="color-field">
      <label htmlFor={`hex-${slot}`}>{label}</label>
      <div className="hex-input">
        <button type="button" aria-label={t('选择{0}', label)} title={t('传统色') + ' / HEX'}
          aria-haspopup="dialog" style={{ background: color }} onClick={() => open(slot, label)} />
        <input type="text" id={`hex-${slot}`} value={value} spellCheck={false}
          onChange={(e) => edit(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
          onBlur={() => {
            const hex = normalizeHex(value)
            if (hex && hex !== color) updatePrefs({ [slot]: hex })
            setValue(hex ?? color)
          }} />
      </div>
    </div>
  )
}

function PaperColors({ slot, open }: { slot: keyof typeof paperColors; open: OpenPicker }) {
  const { t } = useI18n()
  const { prefs, updatePrefs } = useApp()
  const label = t(slot === 'dayColor' ? '日间底色' : '夜间底色')
  const value = prefs[slot]
  const custom = !paperColors[slot].includes(value)
  return <div className="option-row paper-row">
    <span>{label}</span>
    <div className="paper-swatches" role="group" aria-label={label}>
      {paperColors[slot].map(color =>
        <button key={color} title={color} aria-label={label + ' ' + color} aria-pressed={value === color}
          style={{ backgroundColor: color, color: paperInk(color) }} onClick={() => updatePrefs({ [slot]: color })}>
          {value === color && <Check size={16} strokeWidth={2.5} />}
        </button>)}
      <button type="button" className="paper-custom" aria-pressed={custom} aria-haspopup="dialog"
        aria-label={label + ' · ' + t('自定义底色')} title={t('传统色') + ' / HEX'}
        onClick={() => open(slot, label)}>
        <span style={custom ? { backgroundColor: value, color: paperInk(value) } : undefined}>
          {custom ? <Check size={14} /> : <Plus size={14} />}
        </span>
      </button>
    </div>
  </div>
}

function ThemeDetails() {
  const { t } = useI18n()
  const { prefs, updatePrefs, route } = useApp()
  const preview = useReadingPaper(prefs)
  const [picker, setPicker] = useState<{ slot: Slot; label: string } | null>(null)
  const open: OpenPicker = (slot, label) => setPicker({ slot, label })
  return <div className="paper-options">
    {picker && <ThemeColorDialog label={picker.label} value={prefs[picker.slot]} close={() => setPicker(null)}
      apply={color => { updatePrefs({ [picker.slot]: color }); setPicker(null) }} />}
    <div className="color-fields">
      {palette.map(p => <ColorPicker open={open} key={p.key} slot={p.key} label={t(p.label)} />)}
    </div>
    <PaperColors open={open} slot="dayColor" />
    <PaperColors open={open} slot="nightColor" />
    <div className="option-row">
      <span>{t('纸纹')}</span>
      {prefs.paperEnabled && <div className="choices paper-strength">
        <button aria-pressed={prefs.paper === 'fine'} onClick={() => updatePrefs({ paper: 'fine' })}>{t('细纹纸')}</button>
        <button aria-pressed={prefs.paper === 'matte'} onClick={() => updatePrefs({ paper: 'matte' })}>{t('磨砂纸')}</button>
      </div>}
      <ReadingSwitch label={t('纸纹')} checked={prefs.paperEnabled} onChange={paperEnabled => updatePrefs({ paperEnabled })} />
    </div>
    <div className="option-row">
      <span>{t('封面图案')}</span>
      <ReadingSwitch label={t('封面图案')} checked={prefs.coverMark} onChange={coverMark => updatePrefs({ coverMark })} />
    </div>
    {route.page === 'read' && <div className="paper-preview" style={preview}>
      {prefs.coverMark && <ReadingMark book={route.book} />}
      <span style={{ fontFamily: `var(--font-${prefs.face})` }}>{route.book.title}</span>
    </div>}
  </div>
}

export function ThemeOptions() {
  const { t } = useI18n()
  const { prefs, updatePrefs } = useApp()
  const [open, setOpen] = useState(false)
  const id = useId()
  const active = currentTheme(prefs)
  const custom = active ? prefs.customTheme : customColors(prefs)
  return <section className="theme-options" aria-label={t('主题')}>
    <div className="theme-heading">
      <h2>{t('主题')}</h2>
      {custom && <button type="button" className="custom-theme" aria-pressed={!active}
        onClick={() => active ? updatePrefs(applyTheme(prefs, custom)) : setOpen(true)}>
        <span aria-hidden="true">{[custom.primary, custom.secondary, custom.accent].map((c, i) =>
          <i key={i} style={{ backgroundColor: c }} />)}</span>{t('自定义')}
      </button>}
      <button type="button" className="theme-toggle" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(value => !value)}>{t('详细设置')}<ChevronDown size={16} /></button>
    </div>
    <div className="theme-presets">
      {themes.map(theme => <button type="button" key={theme.name} aria-pressed={active === theme}
        onClick={() => updatePrefs(applyTheme(prefs, theme.colors))}>
        <span className="theme-picture">
          <ThemeArt theme={theme} dark={prefs.dark} />
          <span className="theme-palette" aria-hidden="true">
            {Object.values(theme.colors).map(color => <i key={color} style={{ backgroundColor: color }} />)}
          </span>
          {active === theme && <span className="theme-check"><Check size={12} strokeWidth={3} /></span>}
        </span>
        {t(theme.name)}
      </button>)}
    </div>
    <div id={id} hidden={!open}>{open && <ThemeDetails />}</div>
  </section>
}
