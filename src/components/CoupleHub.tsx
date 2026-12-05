import { useCallback, useEffect, useState } from 'react'
import { evaluateBeastProgress, getTrainerAssetSrc, LEGENDARY_BEASTS } from '../lib/beastEngine'
import { lockCoupleGate } from '../lib/coupleAuth'
import { COUPLE_MEMBERS, getPartnerId, switchCoupleWorkspace, useCoupleProfile } from '../lib/coupleProfile'
import {
  countUnreadPartnerEvents,
  fetchCoupleFeed,
  fetchPartnerSnapshot,
  type CoupleEvent,
  type PartnerSnapshot,
} from '../lib/coupleSync'
import { readHsk1Progress } from '../lib/hsk1'
import { readHistory } from '../lib/history'
import { dayKey, useStore } from '../store/store'
import { CoupleComparePanel } from './CoupleComparePanel'
import { CloseIcon, LockIcon } from './Icons'
import '../styles/couple-hub.css'

export function CoupleHub({
  openSheetExternal,
  onCloseExternal,
  onOpenCouple,
  onOpenAccountSwitch,
  unreadOverride,
  partnerOnline = false,
}: {
  openSheetExternal?: boolean
  onCloseExternal?: () => void
  onOpenCouple?: () => void
  onOpenAccountSwitch?: () => void
  unreadOverride?: number
  partnerOnline?: boolean
}) {
  const s = useStore()
  const { activeId, member, partner, names } = useCoupleProfile()
  const [partnerSnap, setPartnerSnap] = useState<PartnerSnapshot | null>(null)
  const [feed, setFeed] = useState<CoupleEvent[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)

  const effectiveOpen = sheetOpen || Boolean(openSheetExternal)
  const closeSheet = useCallback(() => {
    setSheetOpen(false)
    onCloseExternal?.()
  }, [onCloseExternal])

  useEffect(() => {
    if (!effectiveOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        closeSheet()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [effectiveOpen, closeSheet])

  const refresh = useCallback(async () => {
    const [snap, shared] = await Promise.all([
      fetchPartnerSnapshot(getPartnerId(activeId)),
      fetchCoupleFeed(),
    ])
    if (snap) setPartnerSnap(snap)
    setFeed(shared.events)
  }, [activeId])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 180_000)
    return () => window.clearInterval(timer)
  }, [refresh])

  // Ensure current evaluation updates live cleanly
  const myLevel = evaluateBeastProgress({
    track: member.track,
    mastery: s.mastery,
    cards: s.cards,
    lessonsDone: s.lessonsDone,
    pathDone: s.pathDone,
    streak: s.streak,
    xp: s.xp,
    log: s.log,
    history: readHistory(),
    learnerGraph: s.learnerGraph,
    hsk1Progress: readHsk1Progress(),
    todayKey: dayKey(),
    nowMs: Date.now(),
  }).level

  const unread = typeof unreadOverride === 'number' ? unreadOverride : countUnreadPartnerEvents(feed, activeId)
  const partnerBeast = partnerSnap?.beast ?? LEGENDARY_BEASTS[0]
  const partnerSprite = getTrainerAssetSrc(partnerBeast, getPartnerId(activeId))

  return (
    <>
      <div className="ch-bar" aria-label="Akun Berdua & Partner">
        <div className="ch-pills" role="group" aria-label="Pilih Profil">
          {(['richie', 'renita'] as const).map((id) => {
            const active = activeId === id
            return (
              <button
                key={id}
                type="button"
                data-member={id}
                className={`ch-pill${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => switchCoupleWorkspace(id)}
              >
                <span>{names[id]}</span>
                <small>{COUPLE_MEMBERS[id].track === 'hsk4' ? 'HSK4' : 'HSK1'}</small>
              </button>
            )
          })}
        </div>

        <button
          type="button"
          className="ch-partner-chip"
          title={`Anda Lv ${myLevel} · Klik untuk buka Ruang Berdua bersama ${partner.name}`}
          onClick={() => {
            if (onOpenCouple) onOpenCouple()
            else setSheetOpen(true)
          }}
        >
          {partnerOnline && <span className="ch-online-dot" aria-label="Online" />}
          <img
            src={partnerSprite}
            alt=""
            className="ch-mini-sprite"
            onError={(e) => {
              e.currentTarget.src = '/beasts/v1/beast-02-qilin.webp'
            }}
          />
          <span>
            {partner.name} Lv{partnerSnap?.level ?? 1}
          </span>
          {unread > 0 && <span className="ch-unread">{unread}</span>}
        </button>

        <button
          type="button"
          className="ch-lock-btn"
          title="Ganti Akun / Sync"
          aria-label="Ganti Akun dan Sync"
          onClick={() => {
            if (onOpenAccountSwitch) onOpenAccountSwitch()
            else lockCoupleGate()
          }}
        >
          <LockIcon size={15} />
        </button>
      </div>

      {effectiveOpen && (
        <div
          className="beast-picker-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Perbandingan & Chat Berdua"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSheet()
          }}
        >
          <div className="beast-picker-sheet" onClick={(e) => e.stopPropagation()}>
            <header className="beast-picker-head">
              <div>
                <strong>Richie &amp; Renita · Progress &amp; Chat</strong>
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  Bandingkan progres belajar &amp; kirim semangat langsung
                </div>
              </div>
              <button
                type="button"
                className="yulu-close-x"
                aria-label="Tutup perbandingan berdua"
                onClick={closeSheet}
              >
                <CloseIcon size={18} />
              </button>
            </header>
            <div className="beast-picker-body">
              <CoupleComparePanel markReadOnMount />
            </div>
            <footer className="beast-picker-foot">
              <button type="button" className="yulu-modal-later-btn" onClick={closeSheet}>
                Lanjut Belajar
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  )
}
