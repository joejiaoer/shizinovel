// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReactNode } from 'react'
import { useApp } from '@/state'

// 仅用于模型操作说明。按钮、任务状态和报错在两种模式下都可用。
export function InteractionHint({ className, children }: { className: string; children: ReactNode }) {
  const { prefs } = useApp()
  return prefs.immersive ? null : <p className={className}>{children}</p>
}
