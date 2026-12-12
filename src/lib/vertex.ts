// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AppSettingsData, VertexServiceAccount } from './types'

export const vertexModels = ['gemini-4-argon', 'gemini-3.8-flash', 'gemini-2.5-flash']

export function vertexModel(settings: AppSettingsData) {
  return settings.vertex_model.trim() || (settings.vertex_accounts.length ? 'gemini-2.5-flash' : vertexModels[0])
}

// 同一项目下的多个服务账号各自保留。重新导入同一账号更新密钥，顺序和区域不变。
export function mergeAccounts(existing: VertexServiceAccount[], incoming: VertexServiceAccount[]) {
  const accounts = new Map(existing.map(a => [a.client_email.toLowerCase(), a]))
  for (const account of incoming) {
    const key = account.client_email.toLowerCase()
    const location = accounts.get(key)?.location || account.location.trim() || 'global'
    accounts.set(key, { ...account, location })
  }
  return [...accounts.values()]
}
