// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from 'react'
import { ChevronDown, Ellipsis, FileUp, PenLine, Upload } from 'lucide-react'
import { useApp, useI18n, usePageState } from '@/state'
import type { BackendBook } from '@/lib/types'
import { Confirm, Cover, Empty } from '@/components/ui'
import { useHold } from '@/lib/useHold'
import { BookDesign } from './BookDesign'

function ShelfItem({ book, select }: { book: BackendBook; select: () => void }) {
  const { t, chapterLabel } = useI18n()
  const { read, progress, generating } = useApp()
  const props = useHold(() => read(book.id), select)
  return <div className="shelf-item">
    <button {...props} className="book-tile hold-button">
      <Cover book={book} />
      <span className="tile-info">
        <span className="tile-line"><strong>{book.title}</strong></span>
        <span className="tile-meta">{generating[book.id] || (progress[book.id] ? chapterLabel(progress[book.id].chapter) : t('共 {0} 章', book.chapters.length))}</span>
      </span>
    </button>
    <button aria-label={t('更多操作')} className="icon-btn" onClick={select}><Ellipsis size={18} /></button>
  </div>
}

export function Shelf() {
  const { t } = useI18n()
  const { shelfBooks, progress, importBookZipFile, importPlainTextFile, deleteBook, exportBookZipFile, notify, setDetail, navigate } = useApp()
  const [importing, setImporting] = useState(false)
  const [tab, setTab] = usePageState('shelfTab', 0)
  const [selected, setSelected] = useState<number>()
  const [confirm, setConfirm] = useState(false)
  const [design, setDesign] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const book = shelfBooks.find(b => b.id === selected)
  const books = shelfBooks.filter(b => tab === 1 ? b.subscribed : tab === 2 ? b.source === 'imported' || b.novel_info?.custom : true)
    .sort((a, b) => (progress[b.id]?.time ?? 0) - (progress[a.id]?.time ?? 0))
  async function importFile(file: File) {
    try {
      if (/\.zip$/i.test(file.name)) await importBookZipFile(file)
      else await importPlainTextFile(file)
      setTab(2)
      setSelected(undefined)
    } catch (e) { notify(String(e)) }
  }
  if (book && design) return <BookDesign book={book} close={() => setDesign(false)} />
  return <main className="wrap sub-page library">
    <div className="flex items-center justify-between mb-6">
      <h1>{t('我的书架')}</h1>
      <input hidden type="file" accept=".txt,.md,.zip" ref={input} onChange={e => {
        if (e.target.files?.[0]) void importFile(e.target.files[0])
        e.target.value = ''
      }} />
      <button className="outline-btn" aria-expanded={importing} onClick={() => setImporting(!importing)}>
        <Upload size={16} />{t('导入书籍')}<ChevronDown size={15} className={importing ? 'rotate-180' : ''} />
      </button>
    </div>
    {importing && <div className="flex flex-wrap justify-end gap-3 mb-6" role="group" aria-label={t('导入书籍')}>
      <button className="outline-btn" onClick={() => { setImporting(false); input.current?.click() }}>
        <FileUp size={17} />{t('从文件导入')}
      </button>
      <button className="primary-btn" onClick={() => navigate('custom')}><PenLine size={17} />{t('定制小说')}</button>
    </div>}
    <nav className="line-tabs">
      {['最近阅读', '已订阅', '导入书籍'].map((s, i) => <button aria-pressed={tab === i} key={s} onClick={() => {
        setTab(i)
        setSelected(undefined)
      }}>{t(s)}</button>)}
    </nav>
    {books.length ? <>
      <p className="muted text-sm my-5">{t('长按书本可导出、查看设计或删除。')}</p>
      <div className="book-grid">{books.map(b => <ShelfItem key={b.id} book={b} select={() => setSelected(b.id)} />)}</div>
    </> : tab === 2 ? <Empty label={t('支持 TXT、Markdown 和书本 ZIP')} action={t('导入书籍')} onClick={() => { setImporting(true); window.scrollTo(0, 0) }} />
      : <Empty label={tab === 1 ? t('暂无订阅') : t('书架空空如也')} />}
    {book && <div className="shelf-actions" role="group" aria-label={book.title}>
      <strong>{book.title}</strong>
      <button onClick={() => setDetail(book)}>{t('详情')}</button>
      <button onClick={() => exportBookZipFile(book).catch(e => notify(String(e)))}>{t('导出')}</button>
      <button onClick={() => { window.scrollTo(0, 0); setDesign(true) }}>{t('查看设计')}</button>
      <button className="danger" onClick={() => setConfirm(true)}>{t('删除')}</button>
      <button onClick={() => setSelected(undefined)}>{t('取消')}</button>
    </div>}
    {book && confirm && <Confirm title={t('删除书籍')} text={t('确定删除《{0}》和相关阅读记录吗？此操作无法撤销。', book.title)}
      label={t('删除')} cancel={() => setConfirm(false)} accept={() => {
        setConfirm(false)
        void deleteBook(book.id).catch(e => notify(String(e)))
      }} />}
  </main>
}
