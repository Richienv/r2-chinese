import { useEffect, useState } from 'react'
import {
  APP_RELEASES,
  type AppRelease,
  type WhatsNewBadge,
  type WhatsNewIcon,
  type WhatsNewItem,
  type WhatsNewRoute,
} from '../data/whatsNew'
import { useCoupleProfile } from '../lib/coupleProfile'
import { getLang } from '../lib/i18n'
import { playAdvance, playUpdateChime } from '../lib/sfx'
import { getLatestRelease, getReleaseItemsForMember } from '../lib/whatsNew'
import '../styles/whats-new.css'

function badgeClass(badge: WhatsNewBadge): string {
  if (badge === 'Baru') return 'is-baru'
  if (badge === 'Lebih Cepat') return 'is-cepat'
  return 'is-diperbaiki'
}

function FeatureGlyph({ icon }: { icon: WhatsNewIcon }) {
  switch (icon) {
    case 'music':
      return (
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        </svg>
      )
    case 'chart':
      return (
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 3v18h18" />
          <path d="M7 16v-4" />
          <path d="M12 16V9" />
          <path d="M17 16V6" />
        </svg>
      )
    case 'couple':
      return (
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
        </svg>
      )
    case 'sound':
      return (
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
      )
    case 'book':
      return (
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        </svg>
      )
    case 'spark':
    default:
      return (
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z" />
        </svg>
      )
  }
}

function SparkleStar({ className }: { className: string }) {
  return (
    <svg className={`wn-spark ${className}`} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0 9.8 6.2 16 8l-6.2 1.8L8 16l-1.8-6.2L0 8l6.2-1.8Z" />
    </svg>
  )
}

function ReleaseFeatureRow({
  item,
  index,
  isEn,
  onNavigate,
}: {
  item: WhatsNewItem
  index: number
  isEn: boolean
  onNavigate: (route: WhatsNewRoute) => void
}) {
  return (
    <li className="wn-item" style={{ ['--i' as string]: index }}>
      <span className={`wn-item-icon is-${item.accent}`}>
        <FeatureGlyph icon={item.icon} />
      </span>
      <div className="wn-item-body">
        <div className="wn-item-head">
          <strong className="wn-item-title">{isEn ? item.titleEn : item.title}</strong>
          <span className={`wn-item-badge ${badgeClass(item.badge)}`}>
            {isEn ? item.badgeEn : item.badge}
          </span>
        </div>
        <p className="wn-item-desc">{isEn ? item.descriptionEn : item.description}</p>
        <div className="wn-item-foot">
          <span className="wn-item-where">
            📍 {isEn ? item.whereToFindEn : item.whereToFind}
          </span>
          <button
            type="button"
            className="wn-item-cta"
            data-wn-route={item.route}
            onClick={() => {
              playAdvance()
              onNavigate(item.route)
            }}
          >
            <span>{isEn ? item.actionLabelEn : item.actionLabel}</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </li>
  )
}

export function WhatsNewSheet({
  open,
  onClose,
  onNavigate,
  release: releaseProp,
}: {
  open: boolean
  onClose: () => void
  onNavigate: (route: WhatsNewRoute) => void
  release?: AppRelease
}) {
  const { activeId } = useCoupleProfile()
  const [showHistory, setShowHistory] = useState(false)
  const isEn = getLang() === 'en'
  const latest = releaseProp ?? getLatestRelease()
  const items = getReleaseItemsForMember(latest, activeId)
  const pastReleases = APP_RELEASES.filter((r) => r.id !== latest.id)

  useEffect(() => {
    if (!open) return
    setShowHistory(false)
    try {
      const nav = typeof navigator !== 'undefined' ? navigator : undefined
      const userActive = (nav as (Navigator & { userActivation?: { hasBeenActive?: boolean } }) | undefined)
        ?.userActivation?.hasBeenActive
      if (nav && typeof nav.vibrate === 'function' && userActive !== false) {
        nav.vibrate([10, 24, 14])
      }
    } catch {
      /* ignore browser vibration restrictions */
    }
    playUpdateChime()
  }, [open, latest.id])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="wn-backdrop"
      data-member={activeId}
      role="dialog"
      aria-modal="true"
      aria-labelledby="wn-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="wn-sheet"
        data-member={activeId}
        data-release-id={latest.id}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wn-topbar">
          <span className="wn-version-pill">{latest.versionShort}</span>
          <button
            type="button"
            className="wn-close-btn"
            aria-label={isEn ? "Close What's New" : 'Tutup pembaruan'}
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="wn-scroll">
          <header className="wn-hero">
            <div className="wn-badge-stage" aria-hidden="true">
              <span className="wn-aurora-ring" />
              <span className="wn-app-badge" lang="zh-CN">
                语
              </span>
              <span className="wn-sparkles">
                <SparkleStar className="is-s1" />
                <SparkleStar className="is-s2" />
                <SparkleStar className="is-s3" />
                <SparkleStar className="is-s4" />
                <SparkleStar className="is-s5" />
                <SparkleStar className="is-s6" />
              </span>
            </div>

            <span className="wn-kicker">
              ✨ {isEn ? 'YOUR APP HAS BEEN UPDATED' : 'APLIKASI DIPERBARUI'}
            </span>

            <div className="wn-title-row">
              <h2 id="wn-sheet-title" className="wn-title">
                {showHistory
                  ? isEn
                    ? 'Update History'
                    : 'Riwayat Pembaruan'
                  : isEn
                    ? latest.headlineEn
                    : latest.headline}
              </h2>
              <span className="wn-version-pill">{latest.versionShort}</span>
            </div>

            <p className="wn-sub">
              {showHistory
                ? isEn
                  ? 'Previous improvements shipped to Yulu.'
                  : 'Pembaruan sebelumnya yang sudah hadir di Yulu.'
                : isEn
                  ? latest.subheadlineEn
                  : latest.subheadline}
            </p>
          </header>

          {showHistory ? (
            <div className="wn-history-block">
              {pastReleases.map((rel) => {
                const relItems = getReleaseItemsForMember(rel, activeId)
                if (relItems.length === 0) return null
                return (
                  <section key={rel.id} className="wn-history-release">
                    <div className="wn-history-head">
                      <strong>{isEn ? rel.headlineEn : rel.headline}</strong>
                      <span className="wn-version-pill">{rel.versionLabel}</span>
                    </div>
                    <ul className="wn-list">
                      {relItems.map((item, idx) => (
                        <ReleaseFeatureRow
                          key={item.id}
                          item={item}
                          index={idx}
                          isEn={isEn}
                          onNavigate={onNavigate}
                        />
                      ))}
                    </ul>
                  </section>
                )
              })}
            </div>
          ) : (
            <ul className="wn-list">
              {items.map((item, idx) => (
                <ReleaseFeatureRow
                  key={item.id}
                  item={item}
                  index={idx}
                  isEn={isEn}
                  onNavigate={onNavigate}
                />
              ))}
            </ul>
          )}
        </div>

        <footer className="wn-footer">
          <div className="wn-footer-row">
            <button
              type="button"
              className="yulu-modal-later-btn"
              onClick={onClose}
            >
              {isEn ? 'Later' : 'Nanti Saja'}
            </button>
            <button
              type="button"
              className="wn-primary-btn"
              onClick={() => {
                playAdvance()
                onClose()
              }}
            >
              {isEn ? 'Start using updates' : 'Mulai pakai pembaruan'}
            </button>
          </div>
          {pastReleases.length > 0 && (
            <button
              type="button"
              className="wn-history-link"
              onClick={() => setShowHistory((v) => !v)}
            >
              {showHistory
                ? isEn
                  ? '← Back to latest update'
                  : '← Kembali ke pembaruan terbaru'
                : isEn
                  ? 'See update history'
                  : 'Lihat riwayat pembaruan'}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
