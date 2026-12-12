// SPDX-License-Identifier: AGPL-3.0-or-later

import { ShieldCheck } from 'lucide-react'
import { useI18n } from '@/state'
import sections from '@/locales/startup.json' with { type: 'json' }
import { Modal } from './ui'

export function StartupModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  if (!open) return null
  return <Modal title={t('阅读前须知')} onClose={onClose} className="confirm-modal startup">
    <h2 className="modal-title"><ShieldCheck size={23} />{t('阅读前须知')}</h2>
    <div className="notice-body" tabIndex={0}>
      {sections.map(([title, ...paragraphs], i) => <section key={title}>
        <h3><span>0{i + 1}</span>{t(title)}</h3>
        {paragraphs.map(p => <p key={p}>{t(p)}</p>)}
      </section>)}
    </div>
    <div className="flex justify-end"><button className="primary-btn" data-focus onClick={onClose}>{t('我知道了')}</button></div>
  </Modal>
}
