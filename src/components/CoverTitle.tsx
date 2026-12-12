// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference lib="es2022.intl" />

import { memo, useLayoutEffect, useRef } from 'react'
import type { TitleStyle } from '@/lib/coverTiles'
import '@/styles/coverTitle.css'

// Measure the actual font and line breaks, including fonts imported by the reader.
// The frame is independent of the text so fitting cannot trigger a resize loop.
function fitTitle(frame: HTMLElement, words: HTMLElement, title: string) {
  if (!frame.clientWidth || !frame.clientHeight) return
  words.textContent = title
  const copy = words.parentElement!
  const fits = () => copy.scrollHeight <= frame.clientHeight && copy.scrollWidth <= frame.clientWidth
  // Prefer one line (or column) for short titles before balancing longer ones.
  words.style.whiteSpace = 'nowrap'
  for (const size of [18.5, 17, 15, 13.5]) {
    words.style.fontSize = size + 'cqw'
    if (fits()) return
  }
  words.style.whiteSpace = ''
  for (const size of [17, 15, 13.5, 12, 10, 8.5]) {
    words.style.fontSize = size + 'cqw'
    if (fits()) return
  }

  // Keep the full title in the cover's accessible name and in the book metadata.
  const letters = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter().segment(title), part => part.segment)
    : Array.from(title)
  let start = 0, end = letters.length
  while (start + 1 < end) {
    const mid = Math.floor((start + end) / 2)
    words.textContent = letters.slice(0, mid).join('') + '…'
    if (fits()) start = mid
    else end = mid
  }
  words.textContent = letters.slice(0, start).join('').trimEnd() + '…'
}

export const CoverTitle = memo(function CoverTitle({ title, author, layout }: {
  title: string; author: string; layout: TitleStyle
}) {
  const frame = useRef<HTMLSpanElement>(null)
  const words = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const area = frame.current!, text = words.current!
    const fit = () => fitTitle(area, text, title)
    const observer = new ResizeObserver(fit)
    observer.observe(area)
    document.fonts.addEventListener('loadingdone', fit)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', fit)
    }
  }, [layout, title, author])

  return <span className="cover-caption" data-layout={layout} aria-hidden="true">
    <span className="cover-title-area" ref={frame}>
      <span className="cover-copy">
        <span className="cover-words" ref={words}>{title}</span>
        {author && <span className="cover-byline">{author}</span>}
      </span>
    </span>
  </span>
})
