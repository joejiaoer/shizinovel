import { useEffect, useRef, useState } from 'react'

export const fontRoles = [
  { key: 'ui', title: 'UI 字体', scope: '界面文字' },
  { key: 'serif', title: '衬线字体', scope: '阅读正文' },
  { key: 'sans', title: '非衬线字体', scope: '阅读正文' },
  { key: 'comment', title: '辅助字体', scope: '评论区' },
] as const

export type FontRole = typeof fontRoles[number]['key']
interface FontFile { key: FontRole; name: string; data: ArrayBuffer }

// Keep large font binaries out of localStorage. One record per independent font slot.
function fontStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const request = indexedDB.open('shizi-fonts', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('fonts', { keyPath: 'key' })
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const transaction = db.transaction('fonts', mode)
      const result = action(transaction.objectStore('fonts'))
      transaction.oncomplete = () => resolve(result.result)
      transaction.onabort = () => reject(transaction.error)
      db.close()
    }
  })
}

const makeFace = (file: FontFile) => new FontFace(`Shizi-${file.key}`, file.data).load()

export function useFonts(notify: (message: string) => void) {
  const [names, setNames] = useState<Partial<Record<FontRole, string>>>({})
  const [busy, setBusy] = useState<FontRole | null>(null)
  const loaded = useRef(new Map<FontRole, FontFace>())

  function activate(key: FontRole, face?: FontFace, name?: string) {
    const old = loaded.current.get(key)
    if (old) document.fonts.delete(old)
    if (face) {
      document.fonts.add(face)
      loaded.current.set(key, face)
    } else {
      loaded.current.delete(key)
    }
    setNames((prev) => ({ ...prev, [key]: name }))
  }

  useEffect(() => {
    let alive = true
    const faces = loaded.current
    fontStore<FontFile[]>('readonly', (store) => store.getAll()).then((files) => {
      return Promise.allSettled(files.map(async (file) => {
        const face = await makeFace(file)
        if (alive && !faces.has(file.key)) activate(file.key, face, file.name)
      }))
    }).catch(() => { /* Built-in fonts remain available in private browsing. */ })
    return () => {
      alive = false
      faces.forEach((face) => document.fonts.delete(face))
      faces.clear()
    }
  }, [])

  async function importFont(key: FontRole, file: File) {
    if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) {
      notify('请选择 TTF、OTF、WOFF 或 WOFF2 字体文件')
      return
    }
    setBusy(key)
    try {
      const record = { key, name: file.name, data: await file.arrayBuffer() }
      const face = await makeFace(record)
      activate(key, face, file.name)
      try {
        await fontStore('readwrite', (store) => store.put(record))
        notify('字体已导入并应用')
      } catch {
        notify('当前浏览器无法保存字体，本次使用有效')
      }
    } catch {
      notify('无法加载这个字体，请检查文件是否有效')
    } finally {
      setBusy(null)
    }
  }

  async function removeFont(key?: FontRole) {
    if (key) activate(key)
    else fontRoles.forEach((role) => activate(role.key))
    try {
      await fontStore('readwrite', (store) => key ? store.delete(key) : store.clear())
    } catch {
      notify('当前浏览器无法保存更改')
    }
  }

  return { names, busy, importFont, removeFont }
}
