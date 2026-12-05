import { useEffect, useState } from 'react'
import { CloseIcon } from '../components/Icons'
import { t } from '../lib/i18n'
import { useAuth } from './AuthProvider'

export function AuthScreen({ onClose }: { onClose?: () => void } = {}) {
  const { signIn, signUp } = useAuth()
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    setNotice(null)
    if (!email || password.length < 6) {
      setError(t('Enter an email and a password of at least 6 characters.'))
      return
    }
    setBusy(true)
    const res = mode === 'in' ? await signIn(email, password) : await signUp(email, password)
    setBusy(false)
    if (res.error) {
      setError(res.error)
    } else if ('needsConfirm' in res && res.needsConfirm) {
      setNotice(t('Check your email for a confirmation link, then sign in.'))
      setMode('in')
    } else {
      onClose?.()
    }
  }

  return (
    <div
      className="yulu-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose()
      }}
    >
      <div className="yulu-modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="yulu-modal-head">
          <div className="yulu-modal-head-copy">
            <span className="yulu-modal-kicker">语路 YULU · CLOUD SYNC (OPSIONAL)</span>
            <h2 id="auth-modal-title" className="yulu-modal-title">
              {mode === 'in' ? t('Sign in to keep your progress') : t('Create an account to save your progress')}
            </h2>
            <p className="yulu-modal-sub">
              Progres tetap tersimpan otomatis di perangkat ini walaupun kamu belajar tanpa login.
            </p>
          </div>
          {onClose && (
            <button
              type="button"
              className="yulu-close-x"
              aria-label="Tutup jendela akun"
              onClick={onClose}
            >
              <CloseIcon size={18} />
            </button>
          )}
        </header>

        <div className="yulu-modal-body">
          <form id="yulu-auth-form" onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
            <input
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('Email')}
              aria-label={t('Email')}
              style={inputStyle}
            />
            <input
              type="password"
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('Password')}
              aria-label={t('Password')}
              style={inputStyle}
            />

            {error && (
              <div className="sp-notice is-error" role="alert">
                {error}
              </div>
            )}
            {notice && (
              <div className="sp-notice" role="status">
                {notice}
              </div>
            )}
          </form>

          <button
            className="sp-action-btn"
            type="button"
            onClick={() => {
              setMode(mode === 'in' ? 'up' : 'in')
              setError(null)
              setNotice(null)
            }}
          >
            <span>{mode === 'in' ? t('New here? Create an account') : t('Already have an account? Sign in')}</span>
            <span aria-hidden="true">›</span>
          </button>
        </div>

        <footer className="yulu-modal-foot">
          {onClose && (
            <button type="button" className="yulu-modal-later-btn" onClick={onClose}>
              Nanti Saja · Lanjut Belajar
            </button>
          )}
          <button className="yulu-modal-primary-btn" type="submit" form="yulu-auth-form" disabled={busy}>
            {busy ? t('Please wait…') : mode === 'in' ? t('Sign in') : t('Create account')}
          </button>
        </footer>
      </div>
    </div>
  )
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  height: 48,
  borderRadius: 14,
  border: '1.5px solid #cbd5e1',
  background: '#ffffff',
  padding: '0 14px',
  fontSize: 15,
  color: '#0f172a',
  fontFamily: 'var(--ui)',
}
