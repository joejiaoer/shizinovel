import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { Highlighter, MessageCircle, MessageSquarePlus } from 'lucide-react'
import { motion } from 'motion/react'
import { useI18n, type Passage } from '@/state'
import type { Comment } from './Discussion'

interface TextProps {
  paragraphs: string[]
  lines: Comment[]
  showThread: (passage: Passage) => void
  showAll: () => void
  highlight: (passage: Passage) => void
}

interface SelectionTool { passage: Passage; x: number; y: number; below: boolean }

function useSelection(root: RefObject<HTMLDivElement | null>, text: string) {
  const [tool, setTool] = useState<SelectionTool | null>(null)
  useEffect(() => {
    let frame: number
    function measure() {
      const article = root.current
      const selection = window.getSelection()
      if (!article || !selection?.rangeCount || selection.isCollapsed) return setTool(null)
      const range = selection.getRangeAt(0)
      if (!article.contains(range.commonAncestorContainer)) return setTool(null)

      // Store offsets in the original chapter string rather than the changing DOM of marked fragments.
      const prefix = document.createRange()
      prefix.selectNodeContents(article)
      prefix.setEnd(range.startContainer, range.startOffset)
      const start = prefix.toString().length
      const end = start + range.toString().length
      const rect = range.getBoundingClientRect()
      if (end <= start || rect.bottom < 65 || rect.top > innerHeight - 44) return setTool(null)
      const below = rect.top < 128 && rect.bottom < innerHeight - 125
      const x = Math.min(innerWidth - 110, Math.max(110, rect.left + rect.width / 2))
      const y = below ? rect.bottom + 11 : Math.max(68, Math.min(rect.top - 56, innerHeight - 118))
      setTool({ passage: { start, end, quote: text.slice(start, end) }, x, y, below })
    }
    function update() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    document.addEventListener('selectionchange', update)
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', update)
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [text, root])
  return tool
}

export function ChapterText({ paragraphs, lines, showThread, showAll, highlight }: TextProps) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const tool = useSelection(root, paragraphs.join(''))
  const touchStart = useRef(0)

  function onRelease(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'touch' || e.timeStamp - touchStart.current < 480) return
    const node = e.target as Element
    const paragraph = node.closest('p')
    if (!paragraph || node.closest('mark,button')) return
    // Some touch browsers don't start a native range on a long press.
    requestAnimationFrame(() => {
      const selection = window.getSelection()
      if (!selection?.isCollapsed || !root.current?.contains(paragraph)) return
      const range = document.createRange()
      range.selectNodeContents(paragraph)
      selection.removeAllRanges()
      selection.addRange(range)
    })
  }

  function apply(action: (passage: Passage) => void) {
    if (!tool) return
    window.getSelection()?.removeAllRanges()
    action(tool.passage)
  }

  function visit(entries: Comment[]) {
    if (!window.getSelection()?.isCollapsed) return
    const first = entries[0].passage!
    const multiple = entries.some(({ passage }) => passage?.start !== first.start || passage.end !== first.end)
    if (multiple) showAll()
    else showThread(first)
  }

  let offset = 0
  return (
    <>
      <div className="chapter-text" ref={root} onContextMenu={(e) => { if (tool) e.preventDefault() }}
        onPointerDown={(e) => { touchStart.current = e.timeStamp }} onPointerUp={onRelease}>
        {paragraphs.map((paragraph, p) => {
          const first = offset
          const last = offset += paragraph.length
          const nearby = lines.filter(({ passage }) => passage && passage.start < last && passage.end > first)
          if (!nearby.length) return <p key={p}>{paragraph}</p>
          // A sweep through all endpoints keeps overlapping and multi-paragraph notes selectable.
          const edges = new Set([first, last])
          for (const { passage } of nearby) {
            edges.add(Math.max(first, passage!.start))
            edges.add(Math.min(last, passage!.end))
          }
          const points = [...edges].sort((a, b) => a - b)
          const comments = nearby.filter((line) => line.text && line.passage!.end <= last)
          return (
            <p key={p}>
              {points.slice(0, -1).map((a, i) => {
                const segment = paragraph.slice(a - first, points[i + 1] - first)
                const covering = nearby.filter(({ passage }) => passage!.start <= a && passage!.end > a)
                if (!covering.length) return segment
                const hasThread = covering.some((line) => line.text)
                const saved = covering.some((line) => !line.text)
                return (
                  <mark key={a} data-line={covering.map((line) => line.id).join(' ')} role="button" tabIndex={0}
                    className={hasThread ? 'commented' : ''} data-saved={saved} onClick={() => visit(covering)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); visit(covering) }
                    }}>{segment}</mark>
                )
              })}
              {comments.length > 0 && <button className="inline-bubble" aria-label={t('查看划线评论，{0} 条', comments.length)} data-count={comments.length}
                onClick={() => visit(comments)}><MessageCircle size={15} /></button>}
            </p>
          )
        })}
      </div>
      {tool && <motion.div className={`selection-tools ${tool.below ? 'below' : ''}`} style={{ left: tool.x, top: tool.y }}
        initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.13 }}
        onMouseDown={(e) => e.preventDefault()} role="toolbar" aria-label={t('选中文字操作')}>
        <button onClick={() => apply(highlight)}><Highlighter size={16} />{t('划线')}</button>
        <button onClick={() => apply(showThread)}><MessageSquarePlus size={16} />{t('划线评论')}</button>
      </motion.div>}
    </>
  )
}
