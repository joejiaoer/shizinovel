// SPDX-License-Identifier: AGPL-3.0-or-later

import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { nameByHex, normalizeHex, palette } from '@/lib/peise'
import { paperInk } from '@/lib/readingPaper'
import { useI18n } from '@/state'
import { ColorLibrary } from './ColorLibrary'

export function ThemeColorDialog({ label, value, apply, close }: {
  label: string; value: string; apply: (color: string) => void; close: () => void
}) {
  const { t, displayName } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const [draft, edit] = useState(value)
  const hex = normalizeHex(draft)
  const active = hex ? nameByHex.get(hex) : undefined
  const preview = hex ?? value

  useLayoutEffect(() => {
    const dialog = ref.current!
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.showModal()
    return () => {
      dialog.close()
      document.body.style.overflow = overflow
    }
  }, [])

  return createPortal(
    <dialog ref={ref} className="theme-color-dialog" aria-label={label}
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); close() }}
      onClick={event => { if (event.target === event.currentTarget) close() }}>
      <div className="theme-color-content">
        <header>
          <h2>{label}</h2>
          <button type="button" className="icon-btn" aria-label={t('关闭窗口')} onClick={close}><X size={19} /></button>
        </header>
        <div className="color-landscape" style={{ backgroundColor: preview, color: paperInk(preview) }}>
          <svg aria-hidden="true" viewBox="0 0 260 100" fill="currentColor">
            <circle cx="187" cy="33" r="19" opacity=".25" />
            <path opacity=".1" d="M0 100Q36 86 60 63T105 44Q123 46 142 33T182 45Q203 61 225 41T260 22V100Z" />
            <path opacity=".15" d="M22 100Q61 90 97 63T159 56Q197 80 230 52L260 35V100Z" />
            <path opacity=".26" d="M87 100Q135 75 171 77T233 65L260 52V100Z" />
            <path opacity=".48" fill="none" stroke="currentColor" d="M46 100Q100 73 130 83T216 78T260 65M106 100Q165 85 190 91T260 80" />
          </svg>
          <strong>{active ? displayName(active) : t('自定义')}</strong>
          <label className="color-code">
            HEX
            <input type="text" value={draft} spellCheck={false} autoComplete="off" aria-invalid={!hex}
              onFocus={e => e.target.select()} onChange={e => edit(e.target.value)}
              onKeyDown={e => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                e.preventDefault()
                if (hex) apply(hex)
              }} />
          </label>
        </div>
        {!hex && <div className="color-error" role="alert">{t('请输入 3 位或 6 位 HEX 色值')}</div>}
        <ColorLibrary active={active} select={name => edit(palette(name).ground)} />
        <footer>
          <button type="button" className="outline-btn" onClick={close}>{t('取消')}</button>
          <button type="button" className="primary-btn" disabled={!hex} onClick={() => hex && apply(hex)}>{t('确认')}</button>
        </footer>
      </div>
    </dialog>, document.body)
}
