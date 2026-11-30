import { useEffect, useMemo, useRef, useState } from 'react'
import { CloseIcon } from '../components/Icons'
import { MemberBadge } from '../components/MemberBadge'
import { StudyMusic } from '../components/StudyMusic'
import { ARENA_BY_ID, type ReflexRound } from '../data/scenes/index.ts'
import { useCoupleProfile } from '../lib/coupleProfile'
import { lessonOf } from '../lib/content'
import {
  canRecognizeMandarin,
  createMandarinRecognition,
  type RecognitionSnapshot,
} from '../lib/recognition'
import {
  evaluateSceneResponse,
  pickReflexRounds,
  readSceneProgress,
  recordReflexSession,
  sceneMappedWordsForMember,
  type SceneEvalResult,
} from '../lib/scenes'
import { speak, stopSpeech } from '../lib/speech'
import { useStore } from '../store/store'
import '../styles/scenes.css'

const ROUND_TIME_MS = 6500

interface RoundOutcome {
  round: ReflexRound
  evalRes: SceneEvalResult
  responseSec: number
  timedOut: boolean
}

function MicSvg({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2.5" width="6" height="11" rx="3" />
      <path d="M5 10.5a7 7 0 0 0 14 0" />
      <path d="M12 17.5v4M8.5 21.5h7" />
    </svg>
  )
}

export function ReflexDrill({
  onClose,
  onPracticeWeakWords,
}: {
  onClose: () => void
  onPracticeWeakWords?: (words: string[], title: string) => void
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const rounds = useMemo(() => pickReflexRounds(activeId, readSceneProgress(), 5), [activeId])

  const [index, setIndex] = useState(0)
  const [outcomes, setOutcomes] = useState<RoundOutcome[]>([])
  const [currentEval, setCurrentEval] = useState<SceneEvalResult | null>(null)
  const [currentSec, setCurrentSec] = useState<number>(0)
  const [timedOut, setTimedOut] = useState(false)
  const [showType, setShowType] = useState(false)
  const [typed, setTyped] = useState('')
  const [remainingMs, setRemainingMs] = useState(ROUND_TIME_MS)
  const [timerActive, setTimerActive] = useState(false)
  const roundStartRef = useRef<number>(Date.now())
  const savedSummaryRef = useRef(false)

  const speechSupported = useMemo(() => canRecognizeMandarin(), [])
  const [recSnap, setRecSnap] = useState<RecognitionSnapshot>({ status: 'idle', interim: '', error: '' })
  const recRef = useRef<ReturnType<typeof createMandarinRecognition> | null>(null)

  const done = index >= rounds.length
  const current = !done ? rounds[index] : null

  useEffect(() => {
    return () => {
      stopSpeech()
      recRef.current?.dispose()
    }
  }, [])

  // Start each round: play partner trigger audio, then kick off 6.5s soft reflex clock
  useEffect(() => {
    if (!current) return
    setCurrentEval(null)
    setCurrentSec(0)
    setTimedOut(false)
    setTyped('')
    setRemainingMs(ROUND_TIME_MS)
    setTimerActive(false)
    let cancelled = false

    void speak(current.cue.partnerZh, {
      voice: 'zh-CN-YunxiNeural',
      rate: 0,
      key: `reflex-partner-${current.cue.id}-${index}`,
    }).finally(() => {
      if (cancelled) return
      roundStartRef.current = Date.now()
      setTimerActive(true)
    })

    return () => {
      cancelled = true
    }
  }, [current, index])

  // Gentle 6.5s countdown tick (pauses while listening or once graded)
  useEffect(() => {
    if (!timerActive || currentEval || done) return
    if (recSnap.status === 'listening') return
    const id = window.setInterval(() => {
      const elapsed = Date.now() - roundStartRef.current
      const left = Math.max(0, ROUND_TIME_MS - elapsed)
      setRemainingMs(left)
      if (left <= 0) {
        setTimedOut(true)
        setTimerActive(false)
      }
    }, 100)
    return () => window.clearInterval(id)
  }, [timerActive, currentEval, done, recSnap.status])

  function submitAnswer(text: string) {
    if (!current || currentEval) return
    const sec = Math.max(0.4, Math.round(((Date.now() - roundStartRef.current) / 1000) * 10) / 10)
    const res = evaluateSceneResponse(text, current.cue)
    setTimerActive(false)
    setCurrentSec(sec)
    setCurrentEval(res)
    setOutcomes((prev) => [...prev, { round: current, evalRes: res, responseSec: sec, timedOut }])
    void speak(current.cue.targetZh, { voice: 'zh-CN-XiaoxiaoNeural', rate: 0 })
  }

  function revealModel() {
    if (!current || currentEval) return
    const sec = Math.max(6.5, Math.round(((Date.now() - roundStartRef.current) / 1000) * 10) / 10)
    const res = evaluateSceneResponse('', current.cue)
    setTimerActive(false)
    setCurrentSec(sec)
    setCurrentEval(res)
    setOutcomes((prev) => [...prev, { round: current, evalRes: res, responseSec: sec, timedOut: true }])
    void speak(current.cue.targetZh, { voice: 'zh-CN-XiaoxiaoNeural', rate: 0 })
  }

  function toggleMic() {
    if (currentEval) return
    if (recSnap.status === 'listening' || recSnap.status === 'starting') {
      recRef.current?.stop()
      return
    }
    stopSpeech()
    if (!recRef.current) {
      recRef.current = createMandarinRecognition({
        language: 'id',
        onState: (snap) => setRecSnap(snap),
        onFinal: (transcript) => {
          setTyped(transcript)
          submitAnswer(transcript)
        },
      })
    }
    recRef.current.start()
  }

  // Save summary + auto-queue hesitant words into Recall when finished
  useEffect(() => {
    if (!done || savedSummaryRef.current || outcomes.length === 0) return
    savedSummaryRef.current = true
    const avgSec = outcomes.reduce((s, o) => s + o.responseSec, 0) / outcomes.length
    const accuracyPct = outcomes.reduce((s, o) => s + o.evalRes.score, 0) / outcomes.length
    const passedCount = outcomes.filter((o) => o.evalRes.passed && !o.timedOut).length
    const weakRounds = outcomes.filter((o) => o.evalRes.score < 80 || o.timedOut)
    const weakSceneIds = [...new Set(weakRounds.map((o) => o.round.scene.id))]
    const weakWords = [
      ...new Set(weakRounds.flatMap((o) => sceneMappedWordsForMember(o.round.scene, activeId))),
    ]
    recordReflexSession({
      avgSec,
      accuracyPct,
      passedCount,
      totalCount: outcomes.length,
      weakSceneIds,
      weakWords,
    })
    if (activeId !== 'renita') {
      for (const w of weakWords) {
        const lsn = lessonOf(w)
        if (lsn) store.encounterWord(w, lsn)
      }
      store.logDrill(outcomes.length, passedCount * 4 + 5)
    }
  }, [done, outcomes, activeId, store])

  const summary = useMemo(() => {
    if (!outcomes.length) return { avgSec: 0, accuracyPct: 0, passedCount: 0, weakOutcomes: [] as RoundOutcome[], weakHsk4: [] as string[] }
    const avgSec = Math.round((outcomes.reduce((s, o) => s + o.responseSec, 0) / outcomes.length) * 10) / 10
    const accuracyPct = Math.round(outcomes.reduce((s, o) => s + o.evalRes.score, 0) / outcomes.length)
    const passedCount = outcomes.filter((o) => o.evalRes.passed && !o.timedOut).length
    const weakOutcomes = outcomes.filter((o) => o.evalRes.score < 80 || o.timedOut)
    const weakHsk4 = [...new Set(weakOutcomes.flatMap((o) => o.round.scene.hsk4Words))]
    return { avgSec, accuracyPct, passedCount, weakOutcomes, weakHsk4 }
  }, [outcomes])

  const pctLeft = Math.round((remainingMs / ROUND_TIME_MS) * 100)

  return (
    <div className="overlay scene-overlay" role="dialog" aria-modal="true" aria-label="Latihan Refleks 60 Detik">
      <header className="scene-head">
        <div className="scene-head-left">
          <button type="button" className="focus-icon" aria-label="Tutup refleks" onClick={onClose}>
            <CloseIcon size={20} />
          </button>
          <StudyMusic compact />
        </div>
        <span className="scene-head-title">⚡ Refleks 60d</span>
        <div className="scene-head-right">
          <MemberBadge compact />
          {!done && (
            <span className="focus-count">
              {index + 1}/{rounds.length}
            </span>
          )}
        </div>
      </header>

      <main className="scene-body">
        {!done && current ? (
          <section className="scene-card">
            <div className="scene-meta-row">
              <span className="scene-arena-chip">
                {ARENA_BY_ID[current.scene.arena].icon} {ARENA_BY_ID[current.scene.arena].label}
              </span>
              <button
                type="button"
                className="scene-mini-audio-btn"
                onClick={() => void speak(current.cue.partnerZh, { voice: 'zh-CN-YunxiNeural', rate: 0 })}
              >
                🔊 Dengar lagi
              </button>
            </div>

            <div>
              <div className="reflex-timer-label">
                <span>{timedOut ? '⏱️ Refleks lewat — tetap jawab!' : '⏱️ Jawab spontan'}</span>
                <span>{(remainingMs / 1000).toFixed(1)} dtk</span>
              </div>
              <div className="reflex-timer-track" style={{ marginTop: 6 }}>
                <div
                  className={`reflex-timer-fill${pctLeft < 35 ? ' is-urgent' : ''}`}
                  style={{ width: `${pctLeft}%` }}
                />
              </div>
            </div>

            <div className="scene-partner-cue">
              <span className="scene-turn-speaker">Situasi</span>
              <p className="scene-situation" style={{ color: 'var(--ink)', fontWeight: 700, fontSize: 15 }}>
                {current.cue.situationId}
              </p>
              <span className="scene-turn-id">“{current.cue.partnerId}”</span>
            </div>

            {!currentEval && (
              <>
                <div className="scene-mic-zone">
                  <button
                    type="button"
                    className={`scene-mic-btn${recSnap.status === 'listening' ? ' is-listening' : ''}`}
                    aria-label="Jawab pakai suara"
                    onClick={toggleMic}
                  >
                    <MicSvg size={30} />
                  </button>
                  <span className="scene-mic-caption">
                    {recSnap.status === 'listening'
                      ? recSnap.interim || 'Mendengarkan…'
                      : speechSupported
                        ? 'Tap & langsung balas pakai Mandarin'
                        : 'Ketik cepat di bawah'}
                  </span>
                </div>

                <div className="scene-peek-row">
                  <button type="button" className="scene-text-link" onClick={revealModel}>
                    Belum sempat → Lihat jawaban
                  </button>
                  <button type="button" className="scene-text-link" onClick={() => setShowType((v) => !v)}>
                    {showType ? 'Tutup ketik' : '⌨️ Ketik cepat'}
                  </button>
                </div>

                {(showType || !speechSupported) && (
                  <form
                    className="scene-type-row"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (typed.trim()) submitAnswer(typed)
                    }}
                  >
                    <input
                      type="text"
                      value={typed}
                      onChange={(e) => setTyped(e.target.value)}
                      placeholder="Hanzi atau pinyin…"
                      autoComplete="off"
                    />
                    <button type="submit" disabled={!typed.trim()}>
                      Cek
                    </button>
                  </form>
                )}
              </>
            )}

            {currentEval && (
              <div className="scene-eval-box" data-zone={currentEval.zone}>
                <div className="scene-eval-top">
                  <span className="scene-eval-score">
                    {currentEval.zone === 'exact'
                      ? '🟢 Spontan & Natural!'
                      : currentEval.zone === 'almost'
                        ? '🟡 Dikit lagi'
                        : '🔴 Perlu dilatih'}
                  </span>
                  <span className="scene-eval-score">
                    {currentEval.score}% · {currentSec.toFixed(1)} dtk
                  </span>
                </div>
                <div className="scene-eval-bar">
                  <i style={{ width: `${Math.max(8, currentEval.score)}%` }} />
                </div>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{currentEval.reason}</span>

                <div className="scene-model-answer">
                  <div>
                    <div className="scene-turn-py">{current.cue.targetPinyin}</div>
                    <div className="scene-turn-zh" lang="zh-CN" style={{ fontSize: 16 }}>
                      {current.cue.targetZh}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="scene-mini-audio-btn"
                    onClick={() => void speak(current.cue.targetZh, { voice: 'zh-CN-XiaoxiaoNeural' })}
                  >
                    🔊
                  </button>
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="scene-card" aria-label="Hasil Refleks 60 Detik">
            <div className="scene-meta-row">
              <span className="scene-done-pill">⚡ 5 Ronde Selesai</span>
            </div>
            <h1 className="scene-title">Rapor Refleks Spontan</h1>

            <div className="reflex-stats-grid">
              <div className="reflex-stat-tile">
                <strong>{summary.avgSec.toFixed(1)}d</strong>
                <span>Kecepatan</span>
              </div>
              <div className="reflex-stat-tile">
                <strong>{summary.accuracyPct}%</strong>
                <span>Akurasi</span>
              </div>
              <div className="reflex-stat-tile">
                <strong>
                  {summary.passedCount}/{outcomes.length}
                </strong>
                <span>Spontan</span>
              </div>
            </div>

            {summary.weakOutcomes.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="scene-turn-speaker">Masih ragu (otomatis masuk Ingatan)</span>
                {summary.weakOutcomes.map((o) => (
                  <button
                    key={o.round.cue.id}
                    type="button"
                    className="scene-chunk-btn"
                    onClick={() => void speak(o.round.cue.targetZh, { voice: 'zh-CN-XiaoxiaoNeural' })}
                  >
                    <span className="scene-turn-py">{o.round.cue.targetPinyin}</span>
                    <span lang="zh-CN" style={{ fontSize: 16, fontWeight: 700 }}>
                      {o.round.cue.targetZh}
                    </span>
                    <span className="scene-turn-id">{o.round.cue.targetId}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="scene-situation">Semua 5 situasi dijawab cepat & natural. Mantap!</p>
            )}
          </section>
        )}
      </main>

      <footer className="scene-footer">
        {!done && currentEval && (
          <button
            type="button"
            className="scene-primary-btn"
            onClick={() => {
              stopSpeech()
              setIndex((i) => i + 1)
            }}
          >
            {index + 1 < rounds.length ? 'Ronde Berikutnya →' : 'Lihat Rapor Refleks →'}
          </button>
        )}
        {done && (
          <>
            {onPracticeWeakWords && activeId !== 'renita' && summary.weakHsk4.length > 0 && (
              <button
                type="button"
                className="scene-primary-btn"
                onClick={() => onPracticeWeakWords(summary.weakHsk4, 'Refleks Ragu')}
              >
                🎯 Latih {summary.weakHsk4.length} kata yang ragu
              </button>
            )}
            <button type="button" className="scene-secondary-btn" onClick={onClose}>
              Selesai
            </button>
          </>
        )}
      </footer>
    </div>
  )
}
