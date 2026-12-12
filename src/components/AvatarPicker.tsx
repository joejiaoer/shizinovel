// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftRight, ChevronDown, CircleHelp, Dices, Palette, Shuffle } from 'lucide-react'
import {
  avatarPath,
  avatarPresets,
  formulaLimit,
  randomAvatar,
  resolveAvatar,
  type AvatarValue,
  type Pattern,
} from '@/lib/avatar'
import { useI18n } from '@/state'
import { avatarColors, nameByHex, palette, randomColors } from '@/lib/peise'
import { Avatar } from './ui'
import { ColorLibrary } from './ColorLibrary'
import '@/styles/avatar.css'

export function AvatarPicker({ value, onChange }: {
  value: AvatarValue
  onChange: (pattern: Pattern) => void
}) {
  const { t, displayName } = useI18n()
  const avatar = resolveAvatar(value)
  const [invalid, setInvalid] = useState<string | null>(null)
  const [help, setHelp] = useState(false)
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const base = nameByHex.get(avatar.background.toLowerCase())
  const active = base && palette(base).paper === avatar.ink.toLowerCase() ? base : undefined
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const error = invalid === null ? '' : t('公式无效或花样为空，已保留上次有效的预览。')
  useLayoutEffect(() => field.current?.setCustomValidity(error), [error])

  function choose(next: Pattern) {
    setInvalid(null)
    onChange(next)
  }

  function swatch(key: 'ink' | 'background', label: string) {
    return <label className="pattern-color" title={displayName(nameByHex.get(avatar[key].toLowerCase()) ?? avatar[key])}>
      <span style={{ backgroundColor: avatar[key] }} />
      {label}
      <input type="color" value={avatar[key]} aria-label={label}
        onChange={e => onChange({ ...avatar, [key]: e.target.value })} />
    </label>
  }

  return <div className="pattern-picker" role="group" aria-label={t('选择头像')}>
    <div className="pattern-heading">
      <span>{t('选择头像')}</span>
      <button type="button" className="pattern-action" onClick={() => choose(randomAvatar())}>
        <Dices size={17} />{t('随机生成')}
      </button>
    </div>
    <div className="pattern-gallery">
      <Avatar id={avatar} size={104} />
      <div className="pattern-options">
        {avatarPresets.map((p, i) => <button key={i} type="button" aria-label={t('头像 {0}', i + 1)}
          aria-pressed={avatar.formula === p.formula} onClick={() => choose(p)}>
          <Avatar id={p} size={42} />
        </button>)}
      </div>
    </div>
    <div className="pattern-heading peise-heading">
      <button type="button" className="pattern-action" ref={toggle} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Palette size={16} />{active ? t('传统色') + ' · ' + displayName(active) : t('自定配色')}<ChevronDown size={14} />
      </button>
      <button type="button" className="pattern-action" onClick={() => onChange({ ...avatar, ...randomColors() })}>
        <Shuffle size={15} />{t('随机配色')}
      </button>
    </div>
    {open && <ColorLibrary active={active} select={name => {
      onChange({ ...avatar, ...avatarColors(name) })
      setOpen(false)
      toggle.current?.focus({ preventScroll: true })
    }} />}
    <div className="pattern-palette">
      {swatch('ink', t('花色'))}
      <button className="icon-btn" type="button" title={t('交换颜色')} aria-label={t('交换颜色')}
        onClick={() => onChange({ ...avatar, ink: avatar.background, background: avatar.ink })}>
        <ArrowLeftRight size={16} />
      </button>
      {swatch('background', t('底色'))}
    </div>
    <div className="pattern-heading">
      <label htmlFor={id}>{t('花样公式')}</label>
      <button type="button" className="pattern-action" aria-expanded={help} onClick={() => setHelp(!help)}>
        <CircleHelp size={15} />{t('公式说明')}
      </button>
    </div>
    <input ref={field} id={id} className="pattern-formula" spellCheck={false} autoComplete="off" autoCapitalize="off"
      maxLength={formulaLimit} value={invalid ?? avatar.formula} aria-invalid={!!error}
      aria-describedby={id + '-info'} onChange={e => {
        const formula = e.target.value
        if (avatarPath(formula)) choose({ ...avatar, formula })
        else setInvalid(formula)
      }} />
    <div id={id + '-info'}>
      {error && <p role="alert">{error}</p>}
      {help && <div className="pattern-help">
        {t('用 t 表示弧度，半径取绝对值，旋转半圈补全花样。用 | 分隔两条轮廓，重叠处镂空。')}
        <code>cos(4*t) | 0.18</code>
        <code>+ - * / ^ ( ) π sin cos abs sqrt min max</code>
      </div>}
    </div>
  </div>
}
