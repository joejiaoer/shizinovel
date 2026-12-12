// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import { lazy, Suspense, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Download,
  Minus,
  Moon,
  Plus,
  RotateCcw,
  ScrollText,
  Sun,
  Upload,
  X,
} from 'lucide-react'
import { backend, isTauriRuntime } from '@/lib/backend'
import { fontRoles } from '@/lib/fonts'
import { useReadingPaper } from '@/lib/readingPaper'
import { ThemeOptions } from '@/components/ThemeOptions'
import { languages, normalizeLanguage } from '@/lib/i18n'
import { defaultPrefs, usePageState, useApp, useI18n } from '@/state'
import { vertexModels } from '@/lib/vertex'
import { settingsRoles, type LogEntry, type ModelRoleKey, type RoleAssignment } from '@/lib/types'
import { Avatar, Confirm, ReadingMark, ReadingSwitch } from '@/components/ui'
import { MediaSettings, ReasoningSelect, effectiveEndpoint } from './Providers'

const PromptSettings = lazy(() => import('./PromptSettings').then(m => ({ default: m.PromptSettings })))
const ProviderList = lazy(() => import('./ProviderList').then(m => ({ default: m.ProviderList })))

function FontRow({ role }: { role: typeof fontRoles[number] }) {
  const { t } = useI18n()
  const { fonts } = useApp()
  const file = useRef<HTMLInputElement>(null)
  const uploaded = fonts.names[role.key]
  return (
    <div className="font-row">
      <div className="min-w-0">
        <h3>{t(role.title)}<span>{t(role.scope)}</span></h3>
        <p style={{ fontFamily: `var(--font-${role.key})` }} className="truncate" title={uploaded}>
          {uploaded || t('跟随系统')}
        </p>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {uploaded && <button className="icon-btn muted" disabled={!!fonts.busy} aria-label={t('移除{0}', t(role.title))} title={t('恢复默认字体')} onClick={() => fonts.removeFont(role.key)}><X size={16} /></button>}
        <button className="text-action import-font" aria-label={t('导入{0}', t(role.title))} disabled={!!fonts.busy} onClick={() => file.current?.click()}>
          <Upload size={15} />{fonts.busy === role.key ? t('导入中') : uploaded ? t('更换字体') : t('导入字体')}
        </button>
        <input ref={file} className="hidden" type="file" aria-label={t('{0}文件', t(role.title))} accept=".ttf,.otf,.woff,.woff2" onChange={(e) => {
          const picked = e.target.files?.[0]
          e.target.value = ''
          if (picked) void fonts.importFont(role.key, picked)
        }} />
      </div>
    </div>
  )
}

export function DayNight() {
  const { t } = useI18n()
  const { prefs, updatePrefs } = useApp()
  return (
    <div className="option-row">
      <span>{t('显示模式')}</span>
      <div className="choices">
        <button aria-pressed={!prefs.dark} onClick={() => updatePrefs({ dark: false })}><Sun size={16} />{t('日间')}</button>
        <button aria-pressed={prefs.dark} onClick={() => updatePrefs({ dark: true })}><Moon size={16} />{t('夜间')}</button>
      </div>
    </div>
  )
}

export function ImmersiveMode() {
  const { t } = useI18n()
  const { prefs, updatePrefs } = useApp()
  return <section>
    <div className="option-row">
      <h2>{t('沉浸模式')}</h2>
      <ReadingSwitch label={t('沉浸模式')} checked={!!prefs.immersive} onChange={immersive => updatePrefs({ immersive })} />
    </div>
    <p className="font-hint">{t('开启后，生成下一章、改大纲、改本章分别显示为催更、打赏、投菜。')}</p>
  </section>
}

export function ReadingControls() {
  const { t } = useI18n()
  const { prefs, updatePrefs } = useApp()
  return (
    <div className="reading-controls">
      <div className="option-row">
        <span>{t('正文字体')}</span>
        <div className="choices">
          <button style={{ fontFamily: 'var(--font-serif)' }} aria-pressed={prefs.face === 'serif'} onClick={() => updatePrefs({ face: 'serif' })}>{t('衬线')}</button>
          <button style={{ fontFamily: 'var(--font-sans)' }} aria-pressed={prefs.face === 'sans'} onClick={() => updatePrefs({ face: 'sans' })}>{t('非衬线')}</button>
        </div>
      </div>
      <div className="option-row">
        <span>{t('字号')}</span>
        <div className="choices stepper">
          <button aria-label={t('减小字号')} disabled={prefs.size <= 14} onClick={() => updatePrefs({ size: prefs.size - 1 })}><Minus size={16} /></button>
          <output>{prefs.size} px</output>
          <button aria-label={t('增大字号')} disabled={prefs.size >= 32} onClick={() => updatePrefs({ size: prefs.size + 1 })}><Plus size={16} /></button>
        </div>
      </div>
      <div className="option-row">
        <span>{t('行间距')}</span>
        <div className="choices">
          {[1.65, 2, 2.35].map((n, i) => <button key={n} aria-pressed={prefs.leading === n} onClick={() => updatePrefs({ leading: n })}>{[t('紧凑'), t('适中'), t('宽松')][i]}</button>)}
        </div>
      </div>
      {window.ShiziSystemBars && <div className="option-row">
        <span>{t('隐藏顶部状态栏')}</span>
        <ReadingSwitch label={t('隐藏顶部状态栏')} checked={prefs.hideStatusBar} onChange={hideStatusBar => updatePrefs({ hideStatusBar })} />
      </div>}
      <div className="option-row">
        <span>{t('自动翻页')}</span>
        <div className="choices">
          <button aria-pressed={!prefs.autoPage} onClick={() => updatePrefs({ autoPage: false })}>{t('关闭')}</button>
          <button aria-pressed={prefs.autoPage} onClick={() => updatePrefs({ autoPage: true })}>{t('开启')}</button>
        </div>
      </div>
      {prefs.autoPage && (
        <div className="option-row">
          <span>{t('翻页速度')}</span>
          <div className="choices stepper">
            <button aria-label={t('减慢速度')} disabled={prefs.autoPageSpeed <= 12} onClick={() => updatePrefs({ autoPageSpeed: prefs.autoPageSpeed - 8 })}><Minus size={16} /></button>
            <output>{prefs.autoPageSpeed} px/s</output>
            <button aria-label={t('加快速度')} disabled={prefs.autoPageSpeed >= 120} onClick={() => updatePrefs({ autoPageSpeed: prefs.autoPageSpeed + 8 })}><Plus size={16} /></button>
          </div>
        </div>
      )}
    </div>
  )
}

function RoleAssignmentSection({ models }: { models: Record<string, string[]> }) {
  const { t, endpointName } = useI18n()
  const { aiSettings, setAiSettings, prefs } = useApp()
  const [expanded, setExpanded] = useState<ModelRoleKey | null>('default')

  function updateRole(roleKey: ModelRoleKey, patch: Partial<RoleAssignment>) {
    setAiSettings((prev) => {
      const current = prev.roles[roleKey] ?? { api_id: null, model: null, prompts: [] }
      return {
        ...prev,
        roles: {
          ...prev.roles,
          [roleKey]: { ...current, ...patch },
        },
      }
    })
  }

  return (
    <section>
      {Object.entries(models).map(([id, names]) => <datalist id={'models-' + id} key={id}>{names.map(n => <option value={n} key={n} />)}</datalist>)}
      <h2>{t('模型分工')}</h2>
      <div className="grid gap-2.5">
        {settingsRoles(prefs.immersive).filter(m => m.key !== 'image').map((meta) => {
          const open = expanded === meta.key
          const ep = effectiveEndpoint(aiSettings, meta.key)
          const role = aiSettings.roles[meta.key] ?? { api_id: null, model: null, prompts: [] }
          const model = role.model?.trim() || (!role.api_id && aiSettings.roles.default.model?.trim()) || ep?.default_model || ''
          return (
            <div key={meta.key} className="rounded-2xl overflow-hidden" style={{ background: 'var(--faint)', border: '1px solid var(--line)' }}>
              <button
                type="button"
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
                onClick={() => setExpanded(open ? null : meta.key)}
              >
                <div className="min-w-0">
                  <strong className="text-sm">{t(meta.label)}</strong>
                  <span className="text-xs muted ml-2">{t(meta.desc)}</span>
                  <span className="effective-model">{ep && endpointName(ep.name)} · {model || t('未配置')}</span>
                </div>
                {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {open && (
                <div className="px-4 pb-4 grid grid-cols-1 gap-3">
                  <div className="grid gap-2.5">
                    <label className="grid gap-1 text-xs muted">
                      {t('使用接口')}
                      <select
                        className="px-2.5 py-2 rounded-xl text-xs"
                        style={{ border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)' }}
                        value={role.api_id ?? ''}
                        onChange={(e) => updateRole(meta.key, { api_id: e.target.value || null })}
                      >
                        <option value="">{meta.key === 'default' ? t('自动选择已配置接口') : t('继承默认模型')}</option>
                        {aiSettings.endpoints.map((ep) => (
                          <option key={ep.id} value={ep.id}>{endpointName(ep.name)}</option>
                        ))}
                        {!!aiSettings.vertex_accounts.length && (
                          <option value="__vertex__">Vertex AI ({aiSettings.vertex_accounts.length === 1 ? aiSettings.vertex_accounts[0].project_id : t('{0} 个账号', aiSettings.vertex_accounts.length)})</option>
                        )}
                      </select>
                    </label>
                    <label className="grid gap-1 text-xs muted">
                      {t('指定模型（留空继承）')}
                      <input
                        className="px-2.5 py-2 rounded-xl text-xs"
                        style={{ border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)' }}
                        list={'models-' + ep?.id}
                        value={role.model ?? ''}
                        placeholder={t('留空使用默认')}
                        onChange={(e) => updateRole(meta.key, { model: e.target.value || null })}
                      />
                    </label>
                    {ep && <ReasoningSelect id={ep.id} model={model} />}
                  </div>

                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function BackupAndLogsSection() {
  const { t, diagnostic } = useI18n()
  const { aiSettings, setAiSettings, exportFullBackupFile, importFullBackupFile, notify } = useApp()
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [showLogs, setShowLogs] = useState(false)
  const backupInput = useRef<HTMLInputElement>(null)

  async function refreshLogs() {
    if (!isTauriRuntime()) {
      notify(t('日志查看仅在桌面/安卓 Tauri 运行时可用'))
      return
    }
    const items = await backend.readLogs(80)
    setLogs(items)
    setShowLogs(true)
  }

  return (
    <section>
      <h2>{t('数据备份与日志记录')}</h2>
      <div className="grid gap-4">
        <div className="p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3" style={{ background: 'var(--faint)', border: '1px solid var(--line)' }}>
          <div>
            <strong className="text-sm block">{t('完整数据备份（含所有书本、插图、TTS 与用户设定）')}</strong>
            <span className="text-xs muted">{t('打包为 .zip 文件，支持跨设备恢复')}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="outline-btn" style={{ minHeight: 36, fontSize: 13 }} onClick={() => void exportFullBackupFile().catch((e) => notify(String(e)))}>
              <Download size={15} />{t('导出备份')}
            </button>
            <button type="button" className="primary-btn" style={{ minHeight: 36, fontSize: 13 }} onClick={() => backupInput.current?.click()}>
              <Upload size={15} />{t('导入恢复')}
            </button>
            <input
              ref={backupInput}
              type="file"
              className="hidden"
              accept=".zip,application/zip"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void importFullBackupFile(f).catch((err) => notify(String(err)))
              }}
            />
          </div>
        </div>

        <div className="option-row">
          <span>{t('运行日志记录')}</span>
          <div className="choices">
            <button
              aria-pressed={!aiSettings.logging_enabled}
              onClick={() => setAiSettings((prev) => ({ ...prev, logging_enabled: false }))}
            >
              {t('关闭')}
            </button>
            <button
              aria-pressed={aiSettings.logging_enabled}
              onClick={() => setAiSettings((prev) => ({ ...prev, logging_enabled: true }))}
            >
              {t('开启')}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button type="button" className="outline-btn" style={{ minHeight: 34, fontSize: 13 }} onClick={() => void refreshLogs()}>
            <ScrollText size={14} />{t('查看最近日志')}
          </button>
          {showLogs && isTauriRuntime() && (
            <button
              type="button"
              className="text-action"
              onClick={() => {
                void backend.clearLogs().then(() => {
                  setLogs([])
                  notify(t('日志已清空'))
                })
              }}
            >
              {t('清空日志')}
            </button>
          )}
        </div>

        {showLogs && (
          <div className="p-3 rounded-xl max-h-48 overflow-y-auto text-xs grid gap-1.5" style={{ background: 'var(--faint)', border: '1px solid var(--line)' }}>
            {logs.length ? logs.map((l, i) => (
              <div key={i} className="font-mono">
                [{l.timestamp.slice(11, 19)}] [{l.level}] [{l.category}] {diagnostic(l.message)}
              </div>
            )) : <span className="muted">{t('暂无日志记录')}</span>}
          </div>
        )}
      </div>
    </section>
  )
}

export function SettingsPage() {
  const { t, language, wordSpace } = useI18n()
  const { prefs, updatePrefs, back, notify, fonts, setAiSettings, historyIds, getBook } = useApp()
  const paper = useReadingPaper(prefs)
  const [confirm, setConfirm] = useState(false)
  const [models, setModels] = useState<Record<string, string[]>>({ __vertex__: vertexModels })
  const [tab, setTab] = usePageState('settingsTab', location.hash.endsWith('?tab=model') ? 1 : /\?tab=(world|characters)$/.test(location.hash) ? 2 : 0)
  const tabs = ['阅读设置', '模型设置', '提示词设置']

  return (
    <main className="wrap sub-page settings-page">
      <div className="page-head">
        <div className="flex items-center gap-2">
          <button className="icon-btn back-icon" aria-label={t('返回')} onClick={back}><ChevronLeft size={24} /></button>
          <h1>{t('设置')}</h1>
        </div>
        {tab === 0 && <button className="text-action" disabled={!!fonts.busy} onClick={() => setConfirm(true)}><RotateCcw size={16} />{t('恢复默认')}</button>}
      </div>
      <div className="settings-tabs" role="tablist" aria-label={t('设置')}>
        {tabs.map((label, i) => <button key={label} role="tab" id={'settings-tab-' + i}
          aria-selected={tab === i} aria-controls="settings-panel" tabIndex={tab === i ? 0 : -1}
          onClick={() => setTab(i)}
          onKeyDown={e => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
            e.preventDefault()
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (i + (e.key === 'ArrowLeft' ? 2 : 1)) % 3
            setTab(next)
            document.getElementById('settings-tab-' + next)?.focus()
          }}>{t(label)}</button>)}
      </div>
      <div id="settings-panel" role="tabpanel" aria-labelledby={'settings-tab-' + tab}>
      {tab === 0 && <div className="settings-layout">
        <div className="main-settings">
          <section>
            <h2>{t('外观')}</h2>
            <label className="option-row mb-5">
              <span>{t('语言')}</span>
              <select className="language-select" value={language} onChange={(event) => {
                const language = normalizeLanguage(event.target.value)
                setAiSettings((prev) => ({ ...prev, language }))
              }}>
                {languages.map(({ code, name }) => (
                  <option key={code} value={code} lang={code}>{name}</option>
                ))}
              </select>
            </label>
            <DayNight />
          </section>
          <ImmersiveMode />
          <ThemeOptions />
          <section className="font-settings">
            <h2>{t('字体管理')}</h2>
            <p className="font-hint">{t('支持 TTF、OTF、WOFF、WOFF2，导入的字体仅保存在本机。')}</p>
            {fontRoles.map((role) => <FontRow key={role.key} role={role} />)}
          </section>
        </div>
        <div className="more-settings">
          <section>
            <h2>{t('阅读设置')}</h2>
            <ReadingControls />
          </section>
          <section className="reading-sample">
            <h2>{t('阅读预览')}</h2>
            <div className="sample-lines" style={paper}>
              {prefs.coverMark && <ReadingMark book={getBook(historyIds[0] ?? 1)} />}
              <h3>{t('第一章　青山有信')}</h3>
              <p style={{ fontFamily: `var(--font-${prefs.face})`, fontSize: prefs.size, lineHeight: prefs.leading }}>
                {t('青山落了入秋以来的第一场雨。雨不大，细细密密地铺在山间，远处的峰峦便像')}{wordSpace}<span>{t('一幅洇了水的画。')}</span>
              </p>
              <div className="sample-comment"><Avatar id={7} size={30} />{t('好喜欢这场雨，仿佛听到了风铃声。')}</div>
            </div>
          </section>
          <BackupAndLogsSection />
        </div>
      </div>}
      {tab === 1 && <div className="settings-layout model-layout">
        <div className="main-settings">
          <Suspense fallback={null}>
            <ProviderList models={models} record={(id, list) => setModels(prev => ({ ...prev, [id]: list }))} />
          </Suspense>
        </div>
        <div className="more-settings">
          <RoleAssignmentSection models={models} />
          <MediaSettings kind="image" />
          <MediaSettings kind="tts" />
        </div>
      </div>}
      {tab === 2 && <Suspense fallback={null}><PromptSettings /></Suspense>}
      </div>
      {confirm && <Confirm title={t('恢复默认设置')} text={t('显示模式、主题配色、阅读设置和四类字体将恢复默认，已导入的字体文件将被移除。')} label={t('恢复默认')} cancel={() => setConfirm(false)} accept={() => {
        updatePrefs(defaultPrefs)
        void fonts.removeFont()
        setConfirm(false)
        notify(t('已恢复默认设置'))
      }} />}
    </main>
  )
}
