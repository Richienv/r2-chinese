import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useCoupleProfile } from '../lib/coupleProfile'
import { t } from '../lib/i18n'
import { isAuthEnabled } from '../lib/supabase'
import { useStore } from '../store/store'
import { CloseIcon } from './Icons'

export const SAVE_PROGRESS_DISMISSED_KEY = 'yulu.save-progress-dismissed.v1'

export function markSaveProgressDismissed(): void {
  try {
    localStorage.setItem(SAVE_PROGRESS_DISMISSED_KEY, '1')
  } catch {
    /* ignore storage quota limits */
  }
}

export function SaveProgressModal({
  open,
  onClose,
  onOpenAccountSwitch,
  onOpenCloudLogin,
}: {
  open: boolean
  onClose: () => void
  onOpenAccountSwitch?: () => void
  onOpenCloudLogin?: () => void
}) {
  const s = useStore()
  const { user } = useAuth()
  const { activeId, member } = useCoupleProfile()
  const [syncing, setSyncing] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setNotice(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        markSaveProgressDismissed()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!open) return null

  function dismissCleanly() {
    markSaveProgressDismissed()
    onClose()
  }

  async function handleSyncNow() {
    if (syncing) return
    setSyncing(true)
    setNotice(null)
    try {
      const res = await s.syncNow()
      if (res === 'saved') {
        setNotice({
          kind: 'ok',
          text: t('Synced across your devices ({xp} XP, {words} words)!', {
            xp: s.xp.toLocaleString(),
            words: s.learningTrail.length,
          }),
        })
      } else if (res === 'offline') {
        setNotice({
          kind: 'err',
          text: t('Could not reach cloud sync right now. Your progress is safe on this device.'),
        })
      } else {
        setNotice({ kind: 'ok', text: t('Saved on this device') })
      }
    } finally {
      setSyncing(false)
    }
  }

  async function handleImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const res = s.importProgress(text)
      if (!res.ok) {
        setNotice({
          kind: 'err',
          text: t('Invalid backup file. Choose a yulu-progress-backup.json file exported from Yulu.'),
        })
        return
      }
      setNotice({
        kind: 'ok',
        text: t('Progress restored ({xp} XP, {words} words)! Reloading…', {
          xp: res.xp.toLocaleString(),
          words: res.words,
        }),
      })
      window.setTimeout(() => window.location.reload(), 650)
    } catch {
      setNotice({
        kind: 'err',
        text: t('Could not read that file. Try choosing the .json backup again.'),
      })
    }
  }

  const statusText =
    s.syncStatus === 'saved'
      ? 'Otomatis tersimpan di perangkat & tersinkron ke cloud.'
      : s.syncStatus === 'pending'
        ? 'Sedang menyinkronkan progres ke cloud…'
        : s.syncStatus === 'offline'
          ? 'Tersimpan aman di perangkat ini. Sinkron cloud akan mencoba lagi otomatis.'
          : 'Otomatis tersimpan diam-diam di perangkat ini setiap selesai kartu.'

  return (
    <div
      className="yulu-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-progress-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissCleanly()
      }}
    >
      <div
        className="yulu-modal-card"
        data-member={activeId}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="yulu-modal-head">
          <div className="yulu-modal-head-copy">
            <span className="yulu-modal-kicker">SIMPAN &amp; SINKRON PROGRES</span>
            <h2 id="save-progress-modal-title" className="yulu-modal-title">
              Progres {member.name} Tersimpan Otomatis
            </h2>
            <p className="yulu-modal-sub">
              {s.xp.toLocaleString()} XP · {s.learningTrail.length} kata di jejak belajar
            </p>
          </div>
          <button
            type="button"
            className="yulu-close-x"
            aria-label="Tutup Simpan Progress"
            onClick={dismissCleanly}
          >
            <CloseIcon size={18} />
          </button>
        </header>

        <div className="yulu-modal-body">
          <div className="sp-status-box" role="status">
            <span className={`sp-status-dot is-${s.syncStatus}`} aria-hidden="true" />
            <div>
              <strong>Auto-save aktif</strong>
              <div>{statusText}</div>
            </div>
          </div>

          <div className="sp-action-grid">
            <button
              type="button"
              className="sp-action-btn"
              disabled={syncing || s.syncStatus === 'pending'}
              onClick={() => void handleSyncNow()}
            >
              <span>
                {syncing || s.syncStatus === 'pending' ? 'Menyinkronkan…' : '☁️ Sinkron Cloud Sekarang'}
                <small>Samakan progres antara laptop &amp; HP</small>
              </span>
              <span aria-hidden="true">›</span>
            </button>

            <button
              type="button"
              className="sp-action-btn"
              onClick={() => {
                s.exportProgress()
                setNotice({ kind: 'ok', text: 'File cadangan yulu-progress-backup.json berhasil diunduh.' })
              }}
            >
              <span>
                ⬇️ {t('Export progress backup')}
                <small>Simpan salinan file .json ke perangkat</small>
              </span>
              <span aria-hidden="true">›</span>
            </button>

            <button
              type="button"
              className="sp-action-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <span>
                ⬆️ {t('Import progress backup')}
                <small>Pulihkan progres dari file .json cadangan</small>
              </span>
              <span aria-hidden="true">›</span>
            </button>

            {onOpenAccountSwitch && (
              <button
                type="button"
                className="sp-action-btn"
                onClick={() => {
                  onClose()
                  onOpenAccountSwitch()
                }}
              >
                <span>
                  👤 Ganti Profil Richie / Renita
                  <small>Pindah jalur HSK 4 atau HSK 1 Dari Nol</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            )}

            {isAuthEnabled && !user && onOpenCloudLogin && (
              <button
                type="button"
                className="sp-action-btn"
                onClick={() => {
                  onClose()
                  onOpenCloudLogin()
                }}
              >
                <span>
                  🔑 Masuk Akun Cloud (Opsional)
                  <small>Sinkron lintas perangkat dengan email</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            aria-label={t('Restore progress from a backup file (.json)')}
            onChange={handleImportFile}
          />

          {notice && (
            <p className={`sp-notice${notice.kind === 'err' ? ' is-error' : ''}`} role="status">
              {notice.text}
            </p>
          )}
        </div>

        <footer className="yulu-modal-foot">
          <button type="button" className="yulu-modal-later-btn" onClick={dismissCleanly}>
            Nanti Saja · Lanjut Belajar
          </button>
        </footer>
      </div>
    </div>
  )
}
