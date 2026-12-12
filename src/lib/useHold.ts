// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

export function useHold(click: () => void, hold?: () => void) {
  const timer = useRef<number>(undefined)
  const consumed = useRef(false)
  const pos = useRef([0, 0])
  const cancel = () => window.clearTimeout(timer.current)
  useEffect(() => cancel, [])
  function show() {
    cancel()
    if (!consumed.current) hold?.()
    consumed.current = true
  }
  return {
    onPointerDown(e: PointerEvent) {
      consumed.current = false
      if (!hold || e.button !== 0) return
      pos.current = [e.clientX, e.clientY]
      timer.current = window.setTimeout(show, 520)
    },
    onPointerMove(e: PointerEvent) {
      if (Math.hypot(e.clientX - pos.current[0], e.clientY - pos.current[1]) > 10) cancel()
    },
    onPointerUp: cancel, onPointerLeave: cancel, onPointerCancel: cancel,
    onContextMenu(e: MouseEvent) {
      if (!hold) return
      e.preventDefault()
      show()
    },
    onClick(e: MouseEvent) {
      if (!consumed.current || !e.detail) click()
      consumed.current = false
    },
  }
}
