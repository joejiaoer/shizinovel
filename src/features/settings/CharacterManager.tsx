// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from 'react'
import { Download, PencilLine, Plus, Trash2, Upload, X } from 'lucide-react'
import { useApp, useI18n } from '@/state'
import { downloadBlob } from '@/lib/backend'
import { exportCharacter, readCharacterFile, type SavedCharacter } from '@/lib/characterCards'
import '@/styles/cards.css'

export function ImportCharacter({ onImport }: { onImport?: (id: string) => void }) {
  const { setAiSettings, notify } = useApp()
  const { t } = useI18n()
  const file = useRef<HTMLInputElement>(null)
  async function load(input: File) {
    try {
      const card = readCharacterFile(await input.arrayBuffer())
      setAiSettings(s => ({ ...s, character_cards: [card, ...(s.character_cards ?? [])] }))
      onImport?.(card.id)
      notify(t('已添加到我的角色') + ' · ' + card.name)
    } catch {
      notify(t('无法读取角色卡，请选择酒馆 JSON 或 PNG 文件。'))
    }
  }
  return <>
    <input type="file" hidden ref={file} accept=".json,.png,application/json,image/png" onChange={e => {
      const input = e.target.files?.[0]
      e.target.value = ''
      if (input) void load(input)
    }} />
    <button type="button" className="text-action text-sm" onClick={() => file.current?.click()}>
      <Upload size={15} />{t('导入角色卡')}
    </button>
  </>
}

function CardEditor({ card, save, close }: {
  card: SavedCharacter; save: (card: SavedCharacter) => void; close: () => void
}) {
  const { t } = useI18n()
  const [name, rename] = useState(card.name)
  const [personality, describe] = useState(card.personality)
  const [examples, change] = useState(card.examples)
  return <form className="card-editor" onSubmit={e => {
    e.preventDefault()
    const updated = examples.map(s => s.trim()).filter(Boolean).map(s =>
      s.split('\n').map(line => line.startsWith(card.name + '：') || line.startsWith(card.name + ':')
        ? name.trim() + line.slice(card.name.length) : line).join('\n'))
    save({ ...card, name: name.trim(), personality: personality.trim(), examples: updated })
  }}>
    <label>{t('名字')}<input required value={name} onChange={e => rename(e.target.value)} /></label>
    <label>{t('性格')}<textarea required rows={3} value={personality} onChange={e => describe(e.target.value)} /></label>
    {examples.map((value, i) => <div key={i} className="flex items-center gap-2">
      <label className="flex-1">{t('示例对话')} {i + 1}
        <textarea rows={3} value={value} onChange={e => change(examples.map((s, j) => i === j ? e.target.value : s))} />
      </label>
      <button type="button" className="icon-btn" aria-label={t('删除') + ' ' + (i + 1)}
        onClick={() => change(examples.filter((_, j) => j !== i))}><X size={16} /></button>
    </div>)}
    <button type="button" className="text-action justify-self-start" onClick={() => change([...examples, ''])}>
      <Plus size={16} />{t('示例对话')}
    </button>
    <div className="flex gap-2 justify-end">
      <button type="button" className="outline-btn" onClick={close}>{t('取消')}</button>
      <button className="primary-btn" disabled={!name.trim() || !personality.trim()}>{t('保存')}</button>
    </div>
  </form>
}

export function CharacterManager() {
  const { aiSettings, setAiSettings, notify, prefs: { immersive } } = useApp()
  const { t } = useI18n()
  const cards = aiSettings.character_cards ?? []
  const [editing, edit] = useState('')
  const [removing, remove] = useState('')
  function update(card: SavedCharacter) {
    setAiSettings(s => ({ ...s, character_cards: s.character_cards.map(c => c.id === card.id ? card : c) }))
  }
  return <div className="cast-list">
    <div className="flex gap-3 items-center flex-wrap justify-between">
      <h2 className="font-semibold">{t(immersive ? '我的角色' : '角色卡管理')} · {cards.length}</h2>
      {!immersive && <ImportCharacter />}
    </div>
    {!immersive && <p className="muted text-sm leading-6">{t('支持酒馆 JSON、PNG 导入和 JSON 导出。启用后可在书城指定角色。修改不会影响原书。')}</p>}
    {!cards.length && <p className="muted text-sm">{t('可从已订阅的书籍详情收藏角色，或导入角色卡。')}</p>}
    {cards.map(card => <article className="cast-card" key={card.id}>
      <div className="cast-head">
        <strong>{card.name}</strong>
        {card.source && <small className="muted">《{card.source}》</small>}
        {!immersive && <label className="ml-auto flex gap-2 items-center text-sm">
          <input type="checkbox" checked={card.enabled}
            onChange={() => update({ ...card, enabled: !card.enabled })} />{t('启用')}
        </label>}
      </div>
      {!immersive && editing === card.id ? <CardEditor card={card} close={() => edit('')} save={next => {
        update(next)
        edit('')
        notify(t('已保存'))
      }} /> : <>
        <p className="whitespace-pre-wrap">{card.personality}</p>
        <details>
          <summary>{t('示例对话')} · {card.examples.length}</summary>
          {card.examples.map((s, i) => <p className="cast-lines" key={i}>{s}</p>)}
        </details>
        {!immersive && <div className="cast-head">
          <button className="text-action" disabled={!!editing} onClick={() => { remove(''); edit(card.id) }}>
            <PencilLine size={15} />{t('编辑')}
          </button>
          <button className="text-action" onClick={() => downloadBlob(
            new Blob([exportCharacter(card)], { type: 'application/json' }), card.name.replace(/[\\/:*?"<>|]/g, '_') + '.json'
          )}><Download size={15} />{t('导出')}</button>
          {removing === card.id ? <>
            <button className="text-action ml-auto" onClick={() => remove('')}>{t('取消')}</button>
            <button className="danger" onClick={() => {
              setAiSettings(s => ({ ...s, character_cards: s.character_cards.filter(c => c.id !== card.id) }))
              remove('')
            }}>{t('确认删除')}</button>
          </> : <button className="icon-btn ml-auto" aria-label={t('删除') + ' ' + card.name}
            onClick={() => remove(card.id)}><Trash2 size={16} /></button>}
        </div>}
      </>}
    </article>)}
  </div>
}
