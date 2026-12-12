// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleStop,
  ListChecks,
  Loader2,
  Mail,
  Search,
  SearchX,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { taskNames, taskStatus, type GenerationTask } from '@/lib/generation'
import { finishedIds, groupTasks, readTaskDetails, statuses, type Status } from '@/lib/taskHistory'
import { TaskTrace } from '@/lib/taskTrace'
import { useApp, useI18n, usePageState } from '@/state'
import { Confirm, Cover, Modal } from '@/components/ui'
import { TaskMessages } from './TaskMessages'
import '@/styles/tasks.css'

const filters = Object.keys(statuses) as Status[]
const clearable = ['done', 'stopped', 'failed', 'all'] as const
const pageSize = 50

function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

function TaskCard({ task, now, remove }: { task: GenerationTask; now: number; remove: () => void }) {
  const { t, diagnostic, chapterLabel, language } = useI18n()
  const { stopTask, shelfBooks, navigate, read, setDetail } = useApp()
  const [show, setShow] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [details, setDetails] = useState<{ trace: TaskTrace; output?: string } | null>()
  const loadDetails = !task.trace && (expanded || (show && task.hasOutput))
  useEffect(() => {
    if (!loadDetails) return
    let alive = true
    readTaskDetails(task.id).then(data => {
      if (alive) setDetails(data ? { trace: new TaskTrace(data.calls), output: data.output } : null)
    }).catch(() => { if (alive) setDetails(null) })
    return () => { alive = false; setDetails(undefined) }
  }, [loadDetails, task.id, task.updated])
  const trace = task.trace ?? details?.trace
  const placeholder = details === null ? t('无法读取记录详情') : t('加载中…')
  const { state, kind, chapter, stage, saved, end, finished } = task
  const book = shelfBooks.find(b => b.id === task.bookId)
  const first = chapter ?? 0
  const total = end ? end - first : 0
  const count = Math.max(0, (saved ?? 0) - first)
  const status = taskStatus(task, t)
  const name = t(taskNames[kind])
  const Icon = !finished ? Loader2 : state === 'stopped' ? CircleStop : state === 'failed' || task.error ? CircleAlert : CheckCircle2
  const comments = stage?.stage === 'comments' ? stage.round : undefined
  const latestSearch = kind === 'search' && state === 'done' && !task.superseded
  const canRead = book && (state === 'done' || saved) && first < book.chapters.length
  const art = kind === 'art' && state === 'done' && !task.superseded && book?.cover_base64
  const action = task.output || task.hasOutput || art ? () => setShow(true)
    : latestSearch ? () => navigate('store?tab=results')
    : book && state === 'done' && kind === 'outline' ? () => setDetail(book)
    : canRead && kind !== 'art' ? () => read(book.id, first, 'top') : undefined
  const savedLabel = total > 1 ? t('已保存 {0}/{1} 章', count, total) : saved ? t('已保存至第 {0} 章', saved) : ''
  const showProgress = !finished && state !== 'stopping'
  const formatTime = (time: number) => new Date(time).toLocaleString(language, { dateStyle: 'short', timeStyle: 'medium' })
  return <li className="task-card" data-state={state}>
    {book ? <Cover book={book} /> : <span className="task-symbol">{kind === 'search' ? <Search /> : <BookOpen />}</span>}
    <div className="task-copy">
      <div className="task-meta">
        <span>{name}</span>
        {chapter != null && !['section', 'outline'].includes(kind) && <span>{chapterLabel(chapter)}</span>}
        <time>{elapsed((finished ?? now) - task.started)}</time>
      </div>
      <h3>{task.title}</h3>
      <div className="task-status" role="status">
        <span><Icon size={15} className={finished ? '' : 'animate-spin'} />{status}</span>
        {savedLabel && savedLabel !== status && <span>{savedLabel}</span>}
      </div>
      {showProgress && <progress aria-label={total > 1 ? savedLabel : status} max={total > 1 ? total : comments ? 3 : 1}
        value={total > 1 ? count : comments ? comments - 1 : undefined} />}
      {task.error && <p className="task-problem">{diagnostic(task.error)}</p>}
    </div>
    <div className="task-actions">
      {!finished ? <button className="outline-btn stop-task" disabled={state === 'stopping'} onClick={() => stopTask(task)}>
        <Square size={12} fill="currentColor" />{t('停止生成')}
      </button> : action && <button className="text-action" onClick={action}>{t(kind === 'outline' ? '详情' : '查看结果')}<ChevronRight size={15} /></button>}
      <button className="icon-btn task-expand" aria-expanded={expanded} aria-label={t('详情') + ' · ' + task.title}
        title={t('详情')} onClick={() => setExpanded(!expanded)}><ChevronDown size={18} /></button>
    </div>
    {expanded && <div className="task-details">
      <dl>
        <div><dt>{t('开始时间')}</dt><dd>{formatTime(task.started)}</dd></div>
        {finished && <div><dt>{t('结束时间')}</dt><dd>{formatTime(finished)}</dd></div>}
        {kind === 'section' && end && <div><dt>{t('章节范围')}</dt><dd>{chapterLabel(first)} – {chapterLabel(end - 1)}</dd></div>}
      </dl>
      {task.superseded && <p className="muted text-sm">{t('结果已被后续记录替换')}</p>}
      {finished && <button className="text-action" onClick={remove}><Trash2 size={15} />{t('移除记录')}</button>}
      {trace ? <TaskMessages trace={trace} finished={finished} /> : <p className="task-wire-empty">{placeholder}</p>}
    </div>}
    {show && <Modal title={name} onClose={() => setShow(false)}>
      <h2 className="modal-title">{name}</h2>
      <p className="mt-2 muted text-sm">{task.title}{chapter != null && ' · ' + chapterLabel(chapter)}</p>
      {art ? <img className="mx-auto mt-5 max-h-[65dvh] rounded-lg" src={art} alt={t('{0}插图', task.title)} />
        : <p className="mt-5 whitespace-pre-wrap leading-8 wrap-anywhere">{task.output ?? details?.output ?? placeholder}</p>}
    </Modal>}
  </li>
}

export function TaskList() {
  const { t } = useI18n()
  const { tasks, activeTasks, clearFinished, historyError, prefs, back } = useApp()
  const [now, setNow] = useState(Date.now)
  const [filter, setFilter] = usePageState<Status>('taskStatus', 'all')
  const [kind, setKind] = usePageState('taskKind', '')
  const [query, setQuery] = usePageState('taskSearch', '')
  const [limit, setLimit] = usePageState('taskLimit', pageSize)
  const [removing, setRemoving] = useState<{ ids: string[]; category?: Status }>()
  const active = activeTasks.length
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  const Icon = tasks.length ? SearchX : prefs.immersive ? Mail : ListChecks
  const term = query.trim().normalize('NFKC').toLowerCase()
  const groups = useMemo(() => groupTasks(tasks.filter(task => (!kind || task.kind === kind) &&
    (!term || [task.title, t(taskNames[task.kind])].some(s => s.normalize('NFKC').toLowerCase().includes(term)))
  )), [tasks, kind, term, t])
  const visible = groups[filter]
  function reset() {
    setFilter('all')
    setQuery('')
    setKind('')
  }
  async function clear() {
    if (!removing) return
    const cleared = await clearFinished(removing.ids)
    if (cleared && removing.ids.length === tasks.length) reset()
    setRemoving(undefined)
  }
  return <main className="wrap sub-page tasks-page">
    <div className="page-head">
      <div className="flex items-center gap-2">
        <button className="icon-btn back-icon" aria-label={t('返回')} onClick={back}><ChevronLeft size={24} /></button>
        <h1>{t('任务列表')}</h1>
      </div>
      {active > 0 && <span className="task-running" role="status">{t('{0} 项进行中', active)}</span>}
      <div className="task-tools">
        <div className="task-search">
          <Search size={17} />
          <input aria-label={t('搜索任务')} placeholder={t('搜索任务')} value={query} onChange={e => setQuery(e.target.value)} />
          {query && <button aria-label={t('清空搜索')} onClick={() => setQuery('')}><X size={16} /></button>}
        </div>
        <label className="task-kind">
          <select aria-label={t('全部类型')} value={kind} onChange={e => setKind(e.target.value)}>
            <option value="">{t('全部类型')}</option>
            {Object.entries(taskNames).map(([key, name]) => <option key={key} value={key}>{t(name)}</option>)}
          </select>
          <ChevronDown size={15} />
        </label>
      </div>
    </div>
    <div className="task-toolbar">
      <nav aria-label={t('按状态筛选')}>
        {filters.map(key => <button key={key} aria-pressed={filter === key}
          onClick={() => setFilter(key)}>{t(statuses[key])}<small>{groups[key].length}</small></button>)}
      </nav>
    </div>
    <div className="task-history">
      <p role={historyError ? 'alert' : undefined}>{t(historyError ? '本地存储异常，部分记录可能无法读取或保存。' : '记录仅保存在本机，不写入备份。')}</p>
      {filter !== 'active' && <div className="task-clear">
        {clearable.map(key => (filter === 'all' || filter === key) && <button className="text-action" key={key}
          disabled={key === 'all' ? groups.all.length === groups.active.length : !groups[key].length}
          onClick={() => setRemoving({ category: key, ids: finishedIds(groups[key]) })}>
          <Trash2 size={14} />{t('清空{0}记录', t(statuses[key]))}
        </button>)}
      </div>}
    </div>
    {visible.length ? <ul className="task-list">{visible.slice(0, limit).map(task =>
      <TaskCard key={task.id} task={task} now={now} remove={() => setRemoving({ ids: [task.id] })} />)}</ul>
      : <div className="tasks-empty">
        <Icon size={38} strokeWidth={1.5} />
        <h2>{t(tasks.length ? '没有匹配的记录' : '暂无任务')}</h2>
        {tasks.length ? <button className="outline-btn" onClick={reset}>{t('重置筛选')}</button>
          : <p>{t('切换页面后，生成会在后台继续。你可以在这里查看进度或停止生成。')}</p>}
      </div>}
    {visible.length > limit && <button className="outline-btn mx-auto mt-5" onClick={() => setLimit(limit + pageSize)}>
      {t('更多')}<ChevronDown size={16} />
    </button>}
    {removing && <Confirm title={removing.category ? t('清空{0}记录', t(statuses[removing.category])) : t('移除记录')}
      text={removing.category
        ? t('清空当前筛选范围内的 {0} 条已结束记录？进行中的任务、书架和章节历史版本不受影响。', removing.ids.length)
        : t('移除选中的 {0} 条任务记录？书架和章节历史版本不受影响。', removing.ids.length)}
      label={removing.category ? t('清空') : t('移除记录')} accept={clear} cancel={() => setRemoving(undefined)} />}
  </main>
}
