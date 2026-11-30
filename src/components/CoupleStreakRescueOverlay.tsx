import { useEffect, useMemo, useState } from 'react'
import { Fireworks } from './Fireworks'
import { HearButton } from './Hear'
import { CloseIcon } from './Icons'
import { STREAK_RESCUE_DECK } from '../lib/couplePlayground'
import { useCoupleProfile } from '../lib/coupleProfile'
import { completeStreakRescue } from '../lib/coupleSync'
import { playComplete, playCorrect, playWrong } from '../lib/sfx'
import { stopSpeech, unlockSpeech } from '../lib/speech'
import { useStore } from '../store/store'
import '../styles/couple-sanctuary.css'

export function CoupleStreakRescueOverlay({
  rescueId,
  senderName: _senderName,
  onDone,
  onClose,
}: {
  rescueId?: string | null
  senderName?: string
  onDone?: () => void
  onClose: () => void
}) {
  const s = useStore()
  const { activeId } = useCoupleProfile()
  const cards = useMemo(() => STREAK_RESCUE_DECK[activeId].slice(0, 3), [activeId])
  const [index, setIndex] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const [solved, setSolved] = useState(false)
  const [wrongPicks, setWrongPicks] = useState<number[]>([])
  const [secondsLeft, setSecondsLeft] = useState(60)
  const [finished, setFinished] = useState(false)
  const [fireworksToken, setFireworksToken] = useState(0)

  useEffect(() => () => stopSpeech(), [])

  useEffect(() => {
    if (finished) return
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [finished])

  const card = cards[index]

  function choose(optIdx: number) {
    if (solved || !card) return
    setPicked(optIdx)
    if (optIdx === card.answerIndex) {
      playCorrect()
      setSolved(true)
      s.practiceLog()
      s.awardXp(15)
    } else {
      playWrong()
      setWrongPicks((prev) => (prev.includes(optIdx) ? prev : [...prev, optIdx]))
    }
  }

  async function nextCard() {
    stopSpeech()
    if (index + 1 < cards.length) {
      setIndex((n) => n + 1)
      setPicked(null)
      setSolved(false)
      setWrongPicks([])
      return
    }
    setFinished(true)
    setFireworksToken((n) => n + 1)
    playComplete()
    s.awardXp(30)
    if (rescueId) {
      await completeStreakRescue(activeId, rescueId, cards.length)
    }
    onDone?.()
  }

  return (
    <div
      className="overlay cs-rescue-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Misi Kilat 3 Kartu · Api Penyelamat"
      onPointerDown={() => unlockSpeech()}
    >
      <Fireworks token={fireworksToken} />
      <header className="overlay-head cs-rescue-head">
        <button type="button" className="icon-round tap44" onClick={onClose} aria-label="Tutup misi kilat">
          <CloseIcon size={20} />
        </button>
        <div className="step-bar">
          <i style={{ width: `${finished ? 100 : Math.round(((index + (solved ? 1 : 0)) / cards.length) * 100)}%` }} />
        </div>
        <span className={`cs-rescue-clock${secondsLeft <= 15 && !finished ? ' is-low' : ''}`}>
          ⏱ {secondsLeft}d
        </span>
      </header>

      <div className="overlay-body cs-rescue-body">
        {finished ? (
          <div className="cs-rescue-done">
            <div className="cs-rescue-done-icon" aria-hidden="true">🛡️🔥</div>
            <h2>Streak Selamat!</h2>
            <p>
              3 kartu · {60 - secondsLeft}d · +75 XP
            </p>
            <button type="button" className="btn cs-primary-btn" onClick={onClose}>
              Selesai
            </button>
          </div>
        ) : (
          <div className="cs-rescue-card">
            <div className="cs-rescue-kicker">
              🛡️ RESCUE · {index + 1}/{cards.length}
            </div>
            <div className="cs-rescue-zh" lang="zh-CN">
              {card.zh}
            </div>
            <div className="cs-rescue-pinyin">{card.pinyin}</div>
            <div className="cs-rescue-audio">
              <HearButton text={card.zh} label="Dengar" />
            </div>

            <div className="cs-rescue-options" role="group" aria-label="Pilih arti">
              {card.options.map((opt, optIdx) => {
                const isCorrect = solved && optIdx === card.answerIndex
                const isWrong = wrongPicks.includes(optIdx)
                return (
                  <button
                    key={opt}
                    type="button"
                    className={`cs-rescue-opt${isCorrect ? ' is-right' : isWrong ? ' is-wrong' : picked === optIdx ? ' is-picked' : ''}`}
                    disabled={solved || isWrong}
                    onClick={() => choose(optIdx)}
                  >
                    {opt}
                  </button>
                )
              })}
            </div>

            {solved && (
              <div className="cs-rescue-foot">
                <span>✓ {card.zh} = {card.meaning}</span>
                <button type="button" className="btn cs-primary-btn" onClick={() => void nextCard()}>
                  {index + 1 < cards.length ? 'Lanjut →' : 'Selesai 🔥'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
