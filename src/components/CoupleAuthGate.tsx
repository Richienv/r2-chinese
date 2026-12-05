import { useEffect, useState, type FormEvent } from 'react'
import { LEGENDARY_BEASTS, getTrainerAssetSrc } from '../lib/beastEngine'
import { unlockCoupleGate, verifyCouplePasscode } from '../lib/coupleAuth'
import { COUPLE_MEMBERS, getActiveCoupleId, getCoupleNames, type CoupleMemberId } from '../lib/coupleProfile'
import { CloseIcon } from './Icons'
import '../styles/couple-auth.css'

export function CoupleAuthGate({
  onUnlocked,
  onClose,
}: {
  onUnlocked?: () => void
  onClose?: () => void
}) {
  const names = getCoupleNames()
  const [selected, setSelected] = useState<CoupleMemberId>(() => getActiveCoupleId())
  const [passcode, setPasscode] = useState('')
  const [error, setError] = useState<string | null>(null)

  const lv1 = LEGENDARY_BEASTS[0]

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

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!verifyCouplePasscode(passcode)) {
      setError('Password salah — masukkan kode berdua kita.')
      return
    }
    setError(null)
    unlockCoupleGate(selected)
    onUnlocked?.()
    onClose?.()
  }

  function handleSkip() {
    onClose?.()
  }

  return (
    <div
      className="ca-gate"
      data-member={selected}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ca-gate-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) handleSkip()
      }}
    >
      <div
        className="ca-card"
        data-member={selected}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ca-head-bar">
          <div className="ca-head">
            <span className="ca-badge">语路 YULU · COUPLE EDITION</span>
            <h1 id="ca-gate-title">Siapa yang belajar sekarang?</h1>
            <p>Pilih akun trainer dan masukkan password akses berdua.</p>
          </div>
          {onClose && (
            <button
              type="button"
              className="yulu-close-x"
              aria-label="Tutup pilih akun"
              onClick={handleSkip}
            >
              <CloseIcon size={18} />
            </button>
          )}
        </header>

        <div className="ca-scroll-body">
          <div className="ca-accounts" role="radiogroup" aria-label="Akun Richie dan Renita">
            {(['richie', 'renita'] as const).map((id) => {
              const meta = COUPLE_MEMBERS[id]
              const active = selected === id
              return (
                <button
                  key={id}
                  type="button"
                  data-member={id}
                  role="radio"
                  aria-checked={active}
                  className={`ca-account-btn${active ? ' is-selected' : ''}`}
                  onClick={() => {
                    setSelected(id)
                    setError(null)
                  }}
                >
                  <div className="ca-avatar-frame">
                    <img
                      src={getTrainerAssetSrc(lv1, id)}
                      alt={`${names[id]} Trainer`}
                      onError={(e) => {
                        e.currentTarget.src = '/beasts/v1/beast-02-qilin.webp'
                      }}
                    />
                  </div>
                  <span className="ca-account-name">{names[id]}</span>
                  <span className="ca-account-track">{meta.badge}</span>
                </button>
              )
            })}
          </div>

          <form id="ca-auth-form" className="ca-form" onSubmit={handleSubmit}>
            <label className="ca-label">
              Password Akses Berdua
              <input
                type="password"
                className="ca-input"
                placeholder="Masukkan password..."
                autoComplete="current-password"
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value)
                  if (error) setError(null)
                }}
              />
            </label>
            {error && (
              <p className="ca-error" role="alert">
                {error}
              </p>
            )}
          </form>
        </div>

        <footer className="ca-footer">
          {onClose && (
            <button type="button" className="yulu-modal-later-btn" onClick={handleSkip}>
              Nanti Saja · Lanjut Belajar
            </button>
          )}
          <button type="submit" form="ca-auth-form" data-member={selected} className="ca-submit">
            Masuk sebagai {names[selected]} ›
          </button>
        </footer>
      </div>
    </div>
  )
}
