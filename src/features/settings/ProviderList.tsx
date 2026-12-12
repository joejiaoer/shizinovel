// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from 'react'
import { Cable, ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-react'
import { vertexModel } from '@/lib/vertex'
import { useApp, useI18n } from '@/state'
import type { ApiEndpointConfig, ApiProviderKind } from '@/lib/types'
import { Modal } from '@/components/ui'
import catalog from '@/data/providers.json'
import { EndpointEditor, endpointUrl, VertexEditor } from './Providers'

type Template = typeof catalog[number]
type Dialog = 'picker' | 'vertex' | { ep: ApiEndpointConfig; adding: boolean }
const icons = new Map(catalog.map(p => [new URL(p.base_url).host, p.icon]))
const googleIcon = 'google-color.svg'

function ProviderIcon({ icon }: { icon?: string }) {
  return <span className="provider-icon" aria-hidden="true">
    {icon ? <img src={'/providers/' + icon} width="25" height="25" alt="" /> : <Cable size={22} />}
  </span>
}

function ProviderSearch({ value, change }: { value: string; change: (query: string) => void }) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  return <div className="provider-search">
    <Search size={17} />
    <input ref={input} type="search" aria-label={t('搜索服务商')} placeholder={t('搜索服务商')}
      value={value} onChange={e => change(e.target.value)} />
    {value && <button className="icon-btn" aria-label={t('清空搜索')} onClick={() => {
      change('')
      input.current?.focus()
    }}><X size={16} /></button>}
  </div>
}

function ProviderPicker({ choose, addVertex }: { choose: (preset?: Template) => void; addVertex?: () => void }) {
  const { t } = useI18n()
  const [query, search] = useState('')
  const items = [
    { name: t('自定义接口'), icon: '', host: '', select: () => choose() },
    ...catalog.map(p => ({ name: p.name, icon: p.icon, host: new URL(p.base_url).host, select: () => choose(p) })),
    ...(addVertex ? [{ name: 'Vertex AI', icon: googleIcon, host: 'google', select: addVertex }] : []),
  ].filter(item => (item.name + ' ' + item.host).toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <ProviderSearch value={query} change={search} />
    <div className="provider-templates">
      {items.map(item => <button key={item.name} onClick={item.select}>
        <ProviderIcon icon={item.icon} />
        <span>{item.name}</span>
        <ChevronRight size={16} />
      </button>)}
      {!items.length && <p role="status">{t('没有匹配的服务商')}</p>}
    </div>
  </>
}

export function ProviderList({ models, record }: {
  models: Record<string, string[]>; record: (id: string, names: string[]) => void
}) {
  const { t, endpointName } = useI18n()
  const { aiSettings } = useApp()
  const { endpoints, vertex_accounts: accounts } = aiSettings
  const vertex = accounts[0]
  const [query, search] = useState('')
  const [dialog, open] = useState<Dialog | null>(null)
  const rows = endpoints.map(ep => {
    const host = endpointUrl(ep.base_url)?.host ?? ''
    return {
      id: ep.id, name: endpointName(ep.name) || t('自定义接口'), icon: icons.get(host),
      detail: [ep.default_model, host || t('请检查接口地址')].filter(Boolean).join(' · '),
      ready: !!(host && ep.api_key.trim() && ep.default_model.trim()),
      edit: () => open({ ep, adding: false }),
    }
  })
  if (vertex) rows.push({
    id: '__vertex__', name: 'Vertex AI', icon: googleIcon, ready: true,
    detail: [vertexModel(aiSettings), vertex.location || 'global',
      accounts.length > 1 ? t('{0} 个账号', accounts.length) : vertex.project_id].join(' · '), edit: () => open('vertex'),
  })
  const filtered = rows.filter(r => (r.name + ' ' + r.detail).toLowerCase().includes(query.trim().toLowerCase()))

  function choose(preset?: Template) {
    const base = preset?.name ?? t('自定义接口')
    let name = base
    for (let i = 2; endpoints.some(e => e.name === name); i++) name = base + ' ' + i
    open({ adding: true, ep: {
      id: crypto.randomUUID(), name, base_url: preset?.base_url ?? 'https://api.openai.com/v1',
      kind: (preset?.kind ?? 'open_ai_compatible') as ApiProviderKind, api_key: '', default_model: '',
    } })
  }

  function close() { open(null) }
  function saved(id: string) {
    search('')
    close()
    // 保留后端自动选取接口的顺序，新增后把对应的行滚到可见区域。
    requestAnimationFrame(() => document.getElementById('provider-' + id)?.scrollIntoView({ block: 'nearest' }))
  }

  const adding = dialog === 'vertex' ? !vertex : dialog && dialog !== 'picker' && dialog.adding
  const title = t(adding || dialog === 'picker' ? '添加服务商' : '编辑服务商')
  return <section>
    <div className="provider-heading">
      <h2>{t('服务商')}<span>{rows.length}</span></h2>
      <button className="primary-btn" aria-haspopup="dialog" onClick={() => open('picker')}>
        <Plus size={17} />{t('添加服务商')}
      </button>
    </div>
    <ProviderSearch value={query} change={search} />
    <ul className="provider-list" aria-label={t('服务商')}>
      {filtered.map(row => <li key={row.id}>
        <button id={'provider-' + row.id} aria-haspopup="dialog" onClick={row.edit}>
          <ProviderIcon icon={row.icon} />
          <span className="provider-summary">
            <strong title={row.name}>{row.name}</strong>
            <small title={row.detail}>{row.detail}</small>
          </span>
          <span className="provider-state" data-ready={row.ready}>{t(row.ready ? '已配置' : '待配置')}</span>
          <ChevronRight size={17} />
        </button>
      </li>)}
    </ul>
    {!filtered.length && <p className="provider-empty" role="status">{t(query.trim() ? '没有匹配的服务商' : '暂无服务商')}</p>}
    {dialog && <Modal title={title} className={'provider-modal' + (dialog === 'picker' ? ' provider-picker' : '')}
      key={dialog === 'picker' ? 'picker' : 'editor'} onClose={close}>
      <h2 className="modal-title">
        {adding && <button className="icon-btn" aria-label={t('返回')} onClick={() => open('picker')}><ChevronLeft size={20} /></button>}
        {dialog !== 'picker' && <ProviderIcon icon={dialog === 'vertex' ? googleIcon : icons.get(endpointUrl(dialog.ep.base_url)?.host ?? '')} />}
        {title}
      </h2>
      {dialog === 'picker' ? <ProviderPicker choose={choose} addVertex={vertex ? undefined : () => open('vertex')} />
        : dialog === 'vertex' ? <VertexEditor close={close} saved={saved} />
        : <EndpointEditor initial={dialog.ep} adding={dialog.adding} models={models[dialog.ep.id]} close={close}
            saved={saved} record={names => record(dialog.ep.id, names)} />}
    </Modal>}
  </section>
}
