// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { StartupModal } from '@/components/StartupModal'
import { Home, Store } from '@/features/discover/Discover'
import { Header } from '@/components/Header'
import { Profile } from '@/features/personal/Personal'
import { TaskList } from '@/features/tasks/TaskList'
import { Shelf } from '@/features/shelf/Shelf'
import { CustomNovelPage } from '@/features/shelf/CustomNovelPage'
import { Reader } from '@/features/reader/Reader'
import { SettingsPage } from '@/features/settings/Settings'
import { Details, Empty } from '@/components/ui'
import { StateProvider, useApp, useI18n } from './state'

function Screen() {
  const { t } = useI18n()
  const {
    route,
    hash,
    detail,
    message,
    startupOpen,
    setStartupOpen,
  } = useApp()
  return (
    <>
      {route.page !== 'read' && <Header />}
      {route.page === 'home' && <Home />}
      {route.page === 'store' && <Store key={hash} />}
      {route.page === 'shelf' && <Shelf />}
      {route.page === 'custom' && <CustomNovelPage />}
      {route.page === 'profile' && <Profile key={hash} />}
      {route.page === 'tasks' && <TaskList />}
      {route.page === 'settings' && <SettingsPage />}
      {route.page === 'read' && (route.book.chapters.length ? <Reader key={hash} /> : <Empty label={t('暂无内容')} />)}
      {detail && <Details book={detail} />}
      <StartupModal open={startupOpen} onClose={() => setStartupOpen(false)} />
      <AnimatePresence>
        {message && <motion.div className="toast" role="status" key={message} initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 5 }} transition={{ duration: 0.18 }}>{message}</motion.div>}
      </AnimatePresence>
    </>
  )
}

export default function App() {
  return <MotionConfig reducedMotion="user"><StateProvider><Screen /></StateProvider></MotionConfig>
}
