// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState, type ReactNode } from 'react'
import { Eye, EyeOff, FileJson, RefreshCw, Trash2 } from 'lucide-react'
import { levelNames, reasoningRule } from '@/lib/reasoning'
import { ReadingSwitch } from '@/components/ui'
import { mergeAccounts, vertexModel, vertexModels } from '@/lib/vertex'
import { backend } from '@/lib/backend'
import { useApp, useI18n } from '@/state'
import type { AppSettingsData, ApiEndpointConfig, ApiProviderKind, MediaConfig, ReasoningLevel } from '@/lib/types'

export function effectiveEndpoint(s: AppSettingsData, key: string) {
  const id = s.roles[key]?.api_id || s.roles.default.api_id
  const vertex = s.vertex_accounts.length ? { name: 'Vertex AI', id: '__vertex__', default_model: vertexModel(s) } : null
  if (id) return id === '__vertex__' ? vertex : s.endpoints.find(e => e.id === id) ?? s.endpoints[0]
  return s.endpoints.find(e => e.api_key.trim()) ?? vertex ?? s.endpoints[0]
}

function clearEndpoint(s: AppSettingsData, id: string) {
  const roles = Object.fromEntries(Object.entries(s.roles).map(([key, r]) =>
    [key, r.api_id === id ? { ...r, api_id: null } : r]))
  const reasoning_levels = { ...s.reasoning_levels }
  delete reasoning_levels[id]
  return { ...s, roles, reasoning_levels, endpoints: s.endpoints.filter(e => e.id !== id) }
}

export function ReasoningSelect({ id, model }: { id: string; model: string }) {
  const { aiSettings, setAiSettings } = useApp()
  const ep = aiSettings.endpoints.find(e => e.id === id)
  return <ReasoningField shared kind={ep?.kind ?? 'vertex_ai'} url={ep?.base_url} model={model}
    value={aiSettings.reasoning_levels[id] ?? 'auto'}
    change={level => setAiSettings(s => ({ ...s, reasoning_levels: { ...s.reasoning_levels, [id]: level } }))} />
}

function ReasoningField({ shared, kind, url, model, value, change }: {
  shared?: boolean; kind: ApiProviderKind; url?: string; model: string
  value: ReasoningLevel; change: (level: ReasoningLevel) => void
}) {
  const { t, number } = useI18n()
  const rule = reasoningRule(kind, url ? endpointUrl(url)?.hostname ?? '' : '', model)
  const label = t(shared ? '思维预算（与当前 API 同步）' : '思维预算')
  const actual = value === 'auto' ? undefined : rule.values?.[value]
  function option(level: ReasoningLevel) {
    const name = t(levelNames[level])
    if (level === 'auto' || rule.field === 'omit' || rule.scale === 'switch') return name
    const mapped = rule.values[level]
    if (typeof mapped === 'number') return name + ' · ' + number(mapped) + ' tokens'
    return name + ' · ' + mapped
  }
  function hint() {
    if (rule.field === 'omit') return t('当前模型不发送思维参数。')
    if (value === 'auto') return t('由服务端决定思维预算。')
    if (rule.scale === 'switch') return t('当前接口仅传开关，低至最高均为开启。')
    if (value === 'off') {
      if (rule.toggle || kind === 'anthropic' && (actual === 'none' || actual === 0)) return t('关闭思考')
      if (actual === 'low' || actual === 'minimal' || actual === 128) return t('此模型无法完全关闭思考，使用最低档。')
    }
    return rule.field + ' · ' + (typeof actual === 'number' ? number(actual) + ' tokens' : actual)
  }
  return <label className="level-control">
    {label}
    <select value={value} aria-label={label} onChange={e => change(e.target.value as ReasoningLevel)}>
      {(Object.keys(levelNames) as ReasoningLevel[]).map(key => <option key={key} value={key}>{option(key)}</option>)}
    </select>
    <small aria-live="polite">{hint()}</small>
  </label>
}

export function endpointUrl(url: string) {
  try {
    const v = new URL(url)
    if (['https:', 'http:'].includes(v.protocol) && !v.username && !v.password && !v.search && !v.hash && !/[{}]/.test(url)) return v
  } catch { return undefined }
}

function Address({ value, change }: { value: string; change: (v: string) => void }) {
  const { t } = useI18n()
  return <label>Base URL
    <input value={value} type="url" spellCheck={false} onChange={e => change(e.target.value.trim())} />
    {!endpointUrl(value) && <small role="alert">{t('请检查接口地址')}</small>}
  </label>
}

function Secret({ value, change }: { value: string; change: (v: string) => void }) {
  const { t } = useI18n()
  const [visible, show] = useState(false)
  return <label>API Key
    <span className="secret-field">
      <input autoComplete="off" spellCheck={false} value={value} type={visible ? 'text' : 'password'}
        onChange={e => change(e.target.value.trim())} />
      <button type="button" className="icon-btn" aria-pressed={visible} aria-label={t('显示密钥')} onClick={() => show(!visible)}>
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </span>
  </label>
}

type EditorActions = { close: () => void; saved: (id: string) => void }

function EditorFields({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <div className="provider-scroll">
    <fieldset className="provider-fields" disabled={busy}>{children}</fieldset>
  </div>
}

function EditorFooter({ submit, save, close, remove, disabled }: {
  submit: string; save: () => void; close: () => void; remove?: () => void; disabled?: boolean
}) {
  const { t } = useI18n()
  const [confirm, setConfirm] = useState(false)
  if (confirm && remove) return <div className="provider-footer">
    <span role="alert">{t('删除后将无法恢复，是否继续？')}</span>
    <button type="button" className="outline-btn" onClick={() => setConfirm(false)}>{t('取消')}</button>
    <button type="button" className="primary-btn provider-remove" onClick={remove}>{t('确认删除')}</button>
  </div>
  return <div className="provider-footer">
    {remove && <button type="button" className="text-action provider-remove" aria-label={t('删除接口')}
      title={t('删除接口')} onClick={() => setConfirm(true)}>
      <Trash2 size={16} /><span>{t('删除接口')}</span>
    </button>}
    <button type="button" className="outline-btn" onClick={close}>{t('取消')}</button>
    <button type="button" className="primary-btn" disabled={disabled} onClick={save}>{submit}</button>
  </div>
}

export function EndpointEditor({ initial, adding, models, record, saved, close }: EditorActions & {
  initial: ApiEndpointConfig; adding: boolean; models?: string[]; record: (list: string[]) => void
}) {
  const { t, endpointName, diagnostic } = useI18n()
  const { aiSettings, setAiSettings } = useApp()
  const [ep, setDraft] = useState(initial)
  const [level, setLevel] = useState(aiSettings.reasoning_levels[ep.id] ?? 'auto')
  const [names, setNames] = useState(models ?? [])
  const [status, report] = useState('')
  const [busy, wait] = useState(false)
  const valid = !!endpointUrl(ep.base_url)

  function edit(patch: Partial<ApiEndpointConfig>) {
    if ('base_url' in patch || 'api_key' in patch || 'kind' in patch) {
      setNames([])
      report('')
    }
    setDraft(prev => ({ ...prev, ...patch }))
  }
  async function load() {
    wait(true)
    try {
      const list = await backend.listModels(ep)
      setNames(list)
      report(t('获取到 {0} 个模型', list.length))
    } catch (e) { report(diagnostic(String(e))) } finally { wait(false) }
  }
  function save() {
    const item = { ...ep, name: ep.name.trim(), default_model: ep.default_model.trim() }
    setAiSettings(s => ({
      ...s, reasoning_levels: { ...s.reasoning_levels, [ep.id]: level },
      endpoints: adding ? [...s.endpoints, item] : s.endpoints.map(e => e.id === ep.id ? item : e),
    }))
    record(names)
    saved(ep.id)
  }
  function remove() {
    setAiSettings(s => clearEndpoint(s, ep.id))
    record([])
    close()
  }

  return <>
    <EditorFields busy={busy}>
      <div className="provider-pair">
        <label>{t('接口名称')}<input value={endpointName(ep.name)} onChange={e => edit({ name: e.target.value })} /></label>
        <label>{t('接口协议')}
          <select value={ep.kind} onChange={e => edit({ kind: e.target.value as ApiProviderKind })}>
            <option value="open_ai_compatible">OpenAI Compatible</option>
            <option value="gemini">Gemini</option>
            <option value="anthropic">Anthropic Messages</option>
          </select>
        </label>
      </div>
      <Address value={ep.base_url} change={base_url => edit({ base_url })} />
      <Secret value={ep.api_key} change={api_key => edit({ api_key })} />
      <div className="provider-model">
        <label>{t('默认模型名')}
          <input value={ep.default_model} list="provider-model-options" spellCheck={false} onChange={e => edit({ default_model: e.target.value })} />
          <datalist id="provider-model-options">{names.map(n => <option key={n} value={n} />)}</datalist>
        </label>
        <button className="outline-btn" disabled={!valid} onClick={() => void load()}>
          <RefreshCw size={15} className={busy ? 'animate-spin' : ''} />{t('获取模型')}
        </button>
      </div>
      {status && <small role="status">{status}</small>}
      {!!names.length && <select value={names.includes(ep.default_model) ? ep.default_model : ''}
        aria-label={t('选择模型')} onChange={e => edit({ default_model: e.target.value })}>
        <option value="">{t('选择模型')}</option>
        {names.map(n => <option key={n}>{n}</option>)}
      </select>}
      <ReasoningField kind={ep.kind} model={ep.default_model} url={ep.base_url} value={level} change={setLevel} />
    </EditorFields>
    <EditorFooter submit={t(adding ? '添加' : '保存')} save={save} close={close}
      disabled={busy || !valid || !ep.name.trim()} remove={!adding && aiSettings.endpoints.length > 1 ? remove : undefined} />
  </>
}

export function VertexEditor({ saved, close }: EditorActions) {
  const { t, diagnostic } = useI18n()
  const { aiSettings, setAiSettings } = useApp()
  const { vertex_accounts, vertex_retry, reasoning_levels } = aiSettings
  const [accounts, setAccounts] = useState(vertex_accounts)
  const [region, setRegion] = useState<string>()
  const [model, setModel] = useState(vertexModel(aiSettings))
  const [level, setLevel] = useState(reasoning_levels.__vertex__ ?? 'auto')
  const [rotate, setRotate] = useState(vertex_retry.rotate)
  const [pvp, setPvp] = useState(vertex_retry.pvp)
  const [seconds, setSeconds] = useState(String(vertex_retry.wait_seconds))
  const [raw, paste] = useState('')
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const editing = vertex_accounts.length > 0
  const validSeconds = Number.isInteger(+seconds) && +seconds > 0 && +seconds <= 4294967295
  const validRegion = (value: string) => /^[a-z0-9-]+$/i.test(value.trim() || 'global')
  const regionOk = accounts.length ? accounts.every(a => validRegion(a.location)) : validRegion(region ?? '')

  async function loadFiles(files: File[]) {
    wait(true)
    report('')
    try {
      const incoming = await Promise.all(files.map(async file => {
        try {
          const account = await backend.parseVertexKey(await file.text())
          return { ...account, location: region?.trim() || account.location }
        } catch (e) { throw new Error(file.name + ' · ' + diagnostic(String(e))) }
      }))
      setAccounts(prev => mergeAccounts(prev, incoming))
      setRegion(undefined)
    } catch (e) { report(e instanceof Error ? e.message : String(e)) } finally { wait(false) }
  }
  async function save() {
    wait(true)
    try {
      const incoming = raw.trim() ? [await backend.parseVertexKey(raw)] : []
      const next = mergeAccounts(accounts, incoming).map(a => ({
        ...a, location: (region?.trim() || a.location.trim() || 'global').toLowerCase(),
      }))
      if (next.some(a => !validRegion(a.location))) throw new Error(t('Vertex 区域无效'))
      setAiSettings(s => ({
        ...s, reasoning_levels: { ...s.reasoning_levels, __vertex__: level },
        vertex_accounts: next, vertex_model: model.trim(),
        vertex_retry: { rotate, pvp, wait_seconds: validSeconds ? +seconds : 60 },
      }))
      saved('__vertex__')
    } catch (e) { report(diagnostic(String(e))) } finally { wait(false) }
  }
  function remove() {
    setAiSettings(s => ({ ...clearEndpoint(s, '__vertex__'), vertex_accounts: [], vertex_model: '',
      vertex_retry: { rotate: true, pvp: false, wait_seconds: 60 } }))
    close()
  }
  return <>
    <EditorFields busy={busy}>
      <div className="provider-pair">
        <label>{t('默认模型名')}
          <select value={vertexModels.includes(model) ? model : ''} onChange={e => setModel(e.target.value)}>
            {vertexModels.map(id => <option key={id}>{id}</option>)}
            <option value="">{t('自定义')}</option>
          </select>
        </label>
        <ReasoningField kind="vertex_ai" model={model} value={level} change={setLevel} />
      </div>
      {!vertexModels.includes(model) && <label>{t('默认模型名')}
        <input value={model} spellCheck={false} onChange={e => setModel(e.target.value)} />
      </label>}
      <div className="vertex-retry">
        <div><span>{t('自动轮询')}</span>
          <ReadingSwitch label={t('自动轮询')} checked={rotate} onChange={setRotate} /></div>
        <small>{t('失败后等 3 秒切换账号。关闭时只使用首个账号。')}</small>
        <div><span>{t('自动 PVP')}</span>
          <ReadingSwitch label={t('自动 PVP')} checked={pvp} onChange={setPvp} /></div>
        {pvp && <label>{t('重试等待时间（秒）')}
          <input type="number" min={1} step={1} value={seconds} aria-invalid={!validSeconds}
            onChange={e => setSeconds(e.target.value)} />
        </label>}
        {pvp && !validSeconds && <small role="alert">{t('请输入正整数')}</small>}
        <small>{t('遇到 429 时，本轮全部失败后等待重试。可在任务列表停止。')}</small>
      </div>
      <strong>{t('Vertex 服务账号 Key')} · {t('{0} 个账号', accounts.length)}</strong>
      {!accounts.length && <label>{t('区域')}
        <input value={region ?? 'global'} placeholder="global" spellCheck={false} onChange={e => setRegion(e.target.value)} />
      </label>}
      {accounts.map((a, index) => <div className="vertex-account" key={a.client_email}>
        <div><strong>{index + 1} · {a.project_id}</strong><small>{a.client_email}</small></div>
        <label>{t('区域')}
          <input value={a.location} placeholder="global" spellCheck={false} onChange={e =>
            setAccounts(accounts.map(item => item === a ? { ...a, location: e.target.value } : item))} />
        </label>
        <button type="button" className="icon-btn" aria-label={t('移除{0}', a.client_email)}
          onClick={() => setAccounts(accounts.filter(item => item !== a))}><Trash2 size={16} /></button>
      </div>)}
      {!regionOk && <small role="alert">{t('Vertex 区域无效')}</small>}
      <label className="vertex-file">
        <FileJson size={16} />{t('导入 JSON 文件（可多选）')}
        <input type="file" multiple accept=".json,application/json" aria-label={t('导入 JSON 文件（可多选）')} onChange={e => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) void loadFiles(files)
        }} />
      </label>
      {error && <small role="alert">{error}</small>}
      <textarea rows={2} aria-label={t('Vertex 服务账号 Key')} spellCheck={false} autoComplete="off"
        placeholder={t('也可直接粘贴 Vertex Service Account JSON 内容…')} value={raw}
        onChange={e => { paste(e.target.value); report('') }} />
    </EditorFields>
    <EditorFooter submit={t(editing ? '保存' : '添加')} save={() => void save()} close={close}
      disabled={busy || !model.trim() || (!accounts.length && !raw.trim()) || !regionOk || (pvp && !validSeconds)}
      remove={editing ? remove : undefined} />
  </>
}

type Preset = { name: string; url: string; models?: string[]; voice?: string; options?: MediaConfig['options'] }
const aliyun = 'https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api/v1'
const image: Record<string, Preset> = {
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', models: ['gpt-image-2.5-sunburst', 'gpt-image-2.5-flare'], options: { size: '1024x1536', quality: 'auto' } },
  aliyun: { name: '阿里云百炼', url: aliyun, models: ['qwen-image-3.0'], options: { size: '1024x1536', watermark: false, enhance: true } },
  volcengine: { name: '火山引擎', url: 'https://ark.cn-beijing.volces.com/api/v3', models: ['doubao-seedream-5-0-pro-260628'], options: { size: '2K', watermark: false } },
  openrouter: { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', models: ['openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare'], options: { ratio: '3:4' } },
}
const tts: Record<string, Preset> = {
  system: { name: '系统语音', url: '', options: { speed: 1, pitch: 1 } },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', models: ['gpt-4o-mini-tts'], voice: 'alloy' },
  gemini: { name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', models: ['gemini-2.5-flash-preview-tts'], voice: 'Kore' },
  minimax: { name: 'MiniMax', url: 'https://api.minimaxi.com/v1', models: ['speech-2.8-hd'], voice: 'female-shaonv', options: { speed: 1 } },
  qwen: { name: 'Qwen', url: aliyun, models: ['qwen-audio-3.0-tts-flash', 'qwen-audio-3.0-tts-plus'], voice: 'longanhuan_v3.6', options: { format: 'wav', sampleRate: 24000 } },
  groq: { name: 'Groq', url: 'https://api.groq.com/openai/v1', models: ['canopylabs/orpheus-v1-english'], voice: 'austin' },
  xai: { name: 'xAI', url: 'https://api.x.ai/v1', voice: 'eve', options: { language: 'auto' } },
  mimo: { name: 'MiMo', url: 'https://api.xiaomimimo.com/v1', models: ['mimo-v2.5-tts'], voice: 'mimo_default' },
  elevenlabs: { name: 'ElevenLabs', url: 'https://api.elevenlabs.io', models: ['eleven_multilingual_v2'], voice: 'JBFqnCBsd6RMkjVDRZzb', options: { stability: 0.5, similarityBoost: 0.75 } },
  step: { name: '阶跃星辰', url: 'https://api.stepfun.com', models: ['step-tts-mini'], voice: 'elegantgentle-female', options: { format: 'mp3', speed: 1, volume: 1, sampleRate: 24000, instruction: '' } },
  fish: { name: 'Fish Audio', url: 'https://api.fish.audio', models: ['s2.1-pro'], voice: '', options: { temperature: 0.7, speed: 1, format: 'mp3', topP: 0.7, chunkLength: 300, normalize: true, latency: 'normal' } },
  volcengine: { name: '火山引擎', url: 'https://openspeech.bytedance.com', models: ['seed-tts-2.0'], voice: 'zh_female_vv_uranus_bigtts', options: { speechRate: 0 } },
  deepseek: { name: 'DeepSeek', url: 'https://api.deepseek.com', voice: 'stella' },
}
const labels: Record<string, string> = { speed: '语速', pitch: '音调', size: '分辨率', quality: '质量', ratio: '宽高比', watermark: '水印', enhance: '提示词扩写', format: '音频格式', sampleRate: '采样率', language: '语言', volume: '音量', instruction: '朗读指令', speechRate: '语速', stability: '稳定性', similarityBoost: '相似度', normalize: '文本规范化', chunkLength: '分块长度', latency: '延迟' }

export function MediaSettings({ kind }: { kind: 'image' | 'tts' }) {
  const { aiSettings: s, setAiSettings } = useApp()
  const { t, endpointName } = useI18n()
  const audio = kind === 'tts'
  const providers = audio ? tts : image
  const key = s.media[kind]
  const id = kind + ':' + key
  const linked = !key
  const role = s.roles[kind]
  const ep = effectiveEndpoint(s, kind)
  const vertex = linked && ep?.id === '__vertex__'
  const preset = providers[key]
  const fallback = audio ? 'gpt-4o-mini-tts' : vertex ? 'imagen-3.0-generate-002' : 'gpt-image-2.5-sunburst'
  const config: MediaConfig = s.media.profiles[id] ?? { base_url: '', api_key: '', model: '', voice: '', options: {} }
  function select(provider: string) {
    const item = providers[provider]
    setAiSettings(prev => {
      const profiles = { ...prev.media.profiles }
      const name = kind + ':' + provider
      if (item && !profiles[name]) profiles[name] = { base_url: item.url, api_key: '', model: item.models?.[0] ?? '', voice: item.voice ?? '', options: item.options ?? {} }
      return { ...prev, media: { ...prev.media, profiles, [kind]: provider } }
    })
  }
  function edit(patch: Partial<MediaConfig>) {
    setAiSettings(prev => ({ ...prev, media: { ...prev.media, profiles: { ...prev.media.profiles, [id]: { ...config, ...patch } } } }))
  }
  function assign(patch: Partial<typeof role>) {
    setAiSettings(prev => ({ ...prev, roles: { ...prev.roles, [kind]: { ...prev.roles[kind], ...patch } } }))
  }
  return <section>
    <h2>{t(audio ? 'TTS 模型' : '生图模型')}</h2>
    <div className="provider-fields">
      <label>{t('服务商')}
        <select value={key} onChange={e => select(e.target.value)}>
          <option value="">{t('使用已有接口')}</option>
          {Object.entries(providers).map(([k, item]) => <option key={k} value={k}>{t(item.name)}</option>)}
        </select>
      </label>
      {linked ? <label>{t('使用接口')}
        <select value={role.api_id ?? ''} onChange={e => assign({ api_id: e.target.value || null })}>
          <option value="">{t('继承默认模型')} · {ep && endpointName(ep.name)}</option>
          {s.endpoints.filter(e => e.kind === 'open_ai_compatible').map(e => <option key={e.id} value={e.id}>{endpointName(e.name)}</option>)}
          {!!s.vertex_accounts.length && <option value="__vertex__">Vertex AI</option>}
        </select>
        {ep && !vertex && s.endpoints.find(e => e.id === ep.id)?.kind !== 'open_ai_compatible' &&
          <small role="alert">{t('请在模型设置中选择专用服务商')}</small>}
      </label> : key !== 'system' && <>
        <Address value={config.base_url} change={base_url => edit({ base_url })} />
        {preset?.url === aliyun && <small>{t('请将地址中的 {WorkspaceId} 替换为工作空间 ID。')}</small>}
        <Secret key={key} value={config.api_key} change={api_key => edit({ api_key })} />
      </>}
      {((linked && !(audio && vertex)) || preset?.models) && <label>
        {key === 'volcengine' && audio ? 'Resource ID' : t('默认模型名')}
        <input list={id} value={linked ? role.model ?? '' : config.model} placeholder={linked ? fallback : ''}
          onChange={e => linked ? assign({ model: e.target.value || null }) : edit({ model: e.target.value })} />
        <datalist id={id}>{preset?.models?.map(n => <option key={n} value={n} />)}</datalist>
      </label>}
      {audio && key !== 'system' && <label>{key === 'fish' ? 'Reference ID' : t('音色')}
        <input value={config.voice} placeholder={linked && !vertex ? 'alloy' : ''}
          onChange={e => edit({ voice: e.target.value })} />
      </label>}
      {!linked && <div className="grid grid-cols-2 gap-3">
        {Object.entries(config.options).map(([k, value]) => {
          const set = (v: typeof value) => edit({ options: { ...config.options, [k]: v } })
          return <label key={k}>{t(labels[k] ?? k)}
            {typeof value === 'boolean' ? <input type="checkbox" checked={value} onChange={e => set(e.target.checked)} />
              : k === 'format' ? <select value={value} onChange={e => set(e.target.value)}>
                {['mp3', 'wav', 'pcm'].map(v => <option key={v}>{v}</option>)}</select>
              : <input type={typeof value === 'number' ? 'number' : 'text'} step="any" value={value}
                onChange={e => set(typeof value === 'number' ? Number(e.target.value) : e.target.value)} />}
          </label>
        })}
      </div>}
    </div>
  </section>
}
