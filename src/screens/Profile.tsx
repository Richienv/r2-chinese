import { InstallCard } from '../components/InstallCard'
import { MemberBadge } from '../components/MemberBadge'
import { StudyMusic } from '../components/StudyMusic'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { lockCoupleGate } from '../lib/coupleAuth'
import {
  COUPLE_MEMBERS,
  setCoupleMemberName,
  switchCoupleWorkspace,
  useCoupleProfile,
} from '../lib/coupleProfile'
import { postCoupleEvent } from '../lib/coupleSync'
import { LANGUAGES, getLang, setLang, t } from '../lib/i18n'
import { isAuthEnabled } from '../lib/supabase'
import { getLatestRelease } from '../lib/whatsNew'
import { useStore } from '../store/store'
import '../styles/profile.css'

export function Profile({
  onOpenOnboarding,
  onOpenWhatsNew,
  onOpenSaveProgress,
  onOpenAccountSwitch,
}: {
  onOpenOnboarding?: () => void
  onOpenWhatsNew?: () => void
  onOpenSaveProgress?: () => void
  onOpenAccountSwitch?: () => void
} = {}) {
  const s = useStore()
  const { user, signOut } = useAuth()
  const { activeId, member, names } = useCoupleProfile()
  const latestRelease = getLatestRelease()
  const [nameDraft, setNameDraft] = useState(member.name)
  useEffect(() => {
    setNameDraft(member.name)
  }, [member.name])
  const [confirmReset, setConfirmReset] = useState(false)
  const [syncingNow, setSyncingNow] = useState(false)
  const [importStatus, setImportStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  async function handleSyncNow() {
    if (syncingNow) return
    setSyncingNow(true)
    setImportStatus(null)
    try {
      const res = await s.syncNow()
      if (res === 'saved') {
        setImportStatus({
          kind: 'ok',
          text: t('Synced across your devices ({xp} XP, {words} words)!', {
            xp: s.xp.toLocaleString(),
            words: s.learningTrail.length,
          }),
        })
      } else if (res === 'offline') {
        setImportStatus({
          kind: 'err',
          text: t('Could not reach cloud sync right now. Your progress is safe on this device.'),
        })
      } else {
        setImportStatus({
          kind: 'ok',
          text: t('Saved on this device'),
        })
      }
    } finally {
      setSyncingNow(false)
    }
  }

  async function handleBackupFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const res = s.importProgress(text)
      if (!res.ok) {
        setImportStatus({
          kind: 'err',
          text: t('Invalid backup file. Choose a yulu-progress-backup.json file exported from Yulu.'),
        })
        return
      }
      setImportStatus({
        kind: 'ok',
        text: t('Progress restored ({xp} XP, {words} words)! Reloading…', {
          xp: res.xp.toLocaleString(),
          words: res.words,
        }),
      })
      window.setTimeout(() => window.location.reload(), 650)
    } catch {
      setImportStatus({
        kind: 'err',
        text: t('Could not read that file. Try choosing the .json backup again.'),
      })
    }
  }

  const email = user?.email ?? ''
  const name = email ? email.split('@')[0] : member.name
  const language = getLang()

  return (
    <div className="stack-page profile-page">
      <header className="profile-header">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div className="profile-eyebrow">{t('YOUR LEARNING SPACE')}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <StudyMusic compact />
            <MemberBadge compact />
          </div>
        </div>
        <h1 className="h2">{t('Profile')}</h1>
        <p className="sub">{t('Set up the way you like to learn.')}</p>
      </header>

      <section className="profile-settings card" aria-label="Profil Berdua & Kurikulum">
        <div className="profile-section-heading">
          <div>
            <div className="profile-eyebrow">RUANG BERDUA · RICHIE & RENITA</div>
            <h2>Akun & Track Kurikulum</h2>
          </div>
        </div>
        <p className="profile-section-sub">
          Setiap profil menyimpan progres, jalur materi (HSK 4 atau HSK 1 Dari Nol), dan evolusi Legendary Beast masing-masing di cloud.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {(['richie', 'renita'] as const).map((id) => {
            const cfg = COUPLE_MEMBERS[id]
            const active = activeId === id
            return (
              <button
                key={id}
                type="button"
                className={`btn${active ? '' : ' btn-ghost'}`}
                onClick={() => switchCoupleWorkspace(id)}
              >
                {names[id]} · {cfg.badge}
              </button>
            )
          })}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (onOpenAccountSwitch) onOpenAccountSwitch()
              else lockCoupleGate()
            }}
          >
            🔐 Ganti Akun / Masuk
          </button>
          {onOpenSaveProgress && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onOpenSaveProgress}
            >
              ☁️ Simpan &amp; Sinkron Progres
            </button>
          )}
          {onOpenOnboarding && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onOpenOnboarding}
            >
              ❓ Buka Panduan Belajar
            </button>
          )}
          {onOpenWhatsNew && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onOpenWhatsNew}
            >
              ✨ Apa yang Baru · {latestRelease.versionShort}
            </button>
          )}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const next = setCoupleMemberName(activeId, nameDraft)
            void postCoupleEvent({
              from: activeId,
              kind: 'session',
              text: `Memperbarui nama tampilan menjadi ${next[activeId]}`,
              names: next,
            })
          }}
          style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
        >
          <input
            type="text"
            value={nameDraft}
            maxLength={24}
            onChange={(e) => setNameDraft(e.target.value)}
            aria-label="Nama profil aktif"
            style={{
              flex: '1 1 180px',
              minHeight: 40,
              padding: '8px 12px',
              borderRadius: 10,
              border: '1px solid #cbd5e1',
            }}
          />
          <button type="submit" className="btn btn-ghost">
            Simpan Nama
          </button>
        </form>
      </section>

      <section className="profile-identity card" aria-label={t('Learner account')}>
        <div className="profile-avatar" aria-hidden="true">
          语
        </div>
        <div className="profile-identity-copy">
          <h2>{name}</h2>
          <p>{email || t('Your personal learning space')}</p>
          <div className="profile-account-meta">
            <span>
              {s.learningTrail.length === 1
                ? t('{n} word in your trail', { n: s.learningTrail.length })
                : t('{n} words in your trail', { n: s.learningTrail.length })}
            </span>
            <i aria-hidden="true" />
            <span>{s.xp.toLocaleString()} XP</span>
          </div>
        </div>
      </section>

      <section className="profile-language card">
        <div className="profile-section-heading">
          <h2 id="profile-language-title">{t('Language')}</h2>
        </div>
        <p className="profile-section-sub">{t('Menus, meanings and tips follow this language.')}</p>
        {/* Names and hints come straight from LANGUAGES: each is written in its own language, so no t(). */}
        <div className="profile-language-options" role="group" aria-labelledby="profile-language-title">
          {LANGUAGES.map((option) => (
            <button
              key={option.id}
              type="button"
              lang={option.id}
              className="profile-language-option"
              aria-pressed={option.id === language}
              onClick={() => setLang(option.id)}
            >
              <strong>{option.name}</strong>
              <small>{option.hint}</small>
            </button>
          ))}
        </div>
      </section>

      <section className="profile-settings card">
        <div className="profile-section-heading">
          <div>
            <div className="profile-eyebrow">{t('MAKE IT YOURS')}</div>
            <h2>{t('Learning preferences')}</h2>
          </div>
          <span className="profile-settings-ornament" aria-hidden="true">
            文
          </span>
        </div>
        <p className="profile-section-sub">{t('Changes apply right away across lessons and review.')}</p>
        <div className="profile-toggle-list">
          <ToggleRow
            label={t('Show pinyin')}
            sub={
              s.prefs.showPinyin
                ? t('Pronunciation appears under Chinese text')
                : t('Chinese stays on its own for focused recall')
            }
            value={s.prefs.showPinyin}
            onChange={(v) => s.setPref('showPinyin', v)}
          />
          <ToggleRow
            label={t('Show translation')}
            sub={
              s.prefs.showEnglish
                ? t('Translations appear when the lesson provides them')
                : t('Keep the page in Mandarin until you choose a hint')
            }
            value={s.prefs.showEnglish}
            onChange={(v) => s.setPref('showEnglish', v)}
          />
          <ToggleRow
            label={t('Sound and speech')}
            sub={
              s.prefs.soundOn
                ? t('Word audio and learning feedback are on')
                : t('Study quietly; audio and effects are muted')
            }
            value={s.prefs.soundOn}
            onChange={(v) => s.setPref('soundOn', v)}
          />
        </div>
        <div className="profile-settings-note">
          <span aria-hidden="true">i</span>{' '}
          {t('Hide a hint when you want a cleaner view or a stronger recall challenge.')}
        </div>
      </section>

      <InstallCard variant="profile" />

      <section className="profile-data card">
        <div className="profile-section-heading">
          <div>
            <div className="profile-eyebrow">{t('ACCOUNT AND DATA')}</div>
            <h2>{t('Your progress belongs to you')}</h2>
          </div>
        </div>
        <p className="profile-section-sub">
          {t('Progress syncs automatically between Safari, your iPhone Home Screen app, and your laptop. You can also export or import a .json backup anytime.')}
        </p>
        <div className="profile-data-buttons">
          <button
            type="button"
            className="btn"
            disabled={syncingNow || s.syncStatus === 'pending'}
            onClick={handleSyncNow}
          >
            {syncingNow || s.syncStatus === 'pending' ? t('Syncing progress…') : t('Sync now')}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => importInputRef.current?.click()}
          >
            {t('Import progress backup')}
          </button>
          <button type="button" className="btn btn-ghost" onClick={s.exportProgress}>
            {t('Export progress backup')}
          </button>
        </div>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          className="profile-file-input"
          aria-label={t('Restore progress from a backup file (.json)')}
          onChange={handleBackupFile}
        />
        {importStatus && (
          <p
            className={`profile-import-status${importStatus.kind === 'err' ? ' is-error' : ''}`}
            role={importStatus.kind === 'err' ? 'alert' : 'status'}
          >
            {importStatus.text}
          </p>
        )}
        <p className="sub" role="status">
          {s.syncStatus === 'saved'
            ? t('Auto-synced to cloud')
            : s.syncStatus === 'offline'
              ? t('Saved on this device. Cloud sync will retry.')
              : s.syncStatus === 'pending'
                ? t('Syncing progress…')
                : t('Saved on this device')}
        </p>
        <details className="profile-reset-disclosure"><summary>{t('Start over')}</summary>
        <p className="profile-section-sub">
          {t('Reset only when you want to start your learning trail and Legendary Beast (Lv 1) again from zero.')}
        </p>
        {confirmReset ? (
          <div className="profile-reset-confirm" role="alert">
            <div className="profile-reset-alert-mark" aria-hidden="true">
              !
            </div>
            <div className="profile-reset-copy">
              <strong>{t('Erase all learning progress?')}</strong>
              <span>{t('Your streak, XP, saved words, review schedule, and Legendary Beast will reset to Lv 1 across devices.')}</span>
            </div>
            <div className="profile-reset-actions">
              <button className="profile-cancel-button" type="button" onClick={() => setConfirmReset(false)}>
                {t('Keep my progress')}
              </button>
              <button
                className="profile-danger-button"
                type="button"
                onClick={() => {
                  s.reset()
                  setConfirmReset(false)
                }}
              >
                {t('Reset everything')}
              </button>
            </div>
          </div>
        ) : (
          <button className="profile-data-action" type="button" onClick={() => setConfirmReset(true)}>
            <span>
              <strong>{t('Reset progress')}</strong>
              <small>{t('Clear saved learning data on this profile')}</small>
            </span>
            <span aria-hidden="true">→</span>
          </button>
        )}
        </details>
      </section>

      {isAuthEnabled && user && (
        <button className="profile-signout" type="button" onClick={() => signOut()}>
          {t('Sign out')} <span aria-hidden="true">↗</span>
        </button>
      )}

      <p className="profile-source-note">
        {member.track === 'hsk1'
          ? 'Kurikulum pemula HSK 1 (150 kosakata dasar, 4 nada, Pinyin & goresan) disusun khusus untuk belajar pribadi di Yulu.'
          : t(
              'Content and audio recordings from {book} (HSK Standard Course 4A), © Beijing Language and Culture University Press. Used here for personal study only, not for sale.',
              { book: '标准教程 HSK 4上' },
            )}
      </p>
    </div>
  )
}

function ToggleRow({
  label,
  sub,
  value,
  onChange,
}: {
  label: string
  sub: string
  value: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button
      type="button"
      className="toggle-row profile-toggle-row"
      role="switch"
      aria-checked={value}
      aria-label={label}
      onClick={() => onChange(!value)}
    >
      <span className="toggle-copy">
        <strong>{label}</strong>
        <span>{sub}</span>
      </span>
      <span className="switch" data-on={value} aria-hidden>
        <span className="switch-knob" />
      </span>
    </button>
  )
}
