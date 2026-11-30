import { useEffect, useMemo, useRef, useState } from 'react'
import { CloseIcon } from '../components/Icons'
import { MemberBadge } from '../components/MemberBadge'
import { StudyMusic } from '../components/StudyMusic'
import { ARENA_BY_ID, type LivingScene } from '../data/scenes/index.ts'
import { useCoupleProfile } from '../lib/coupleProfile'
import { lessonOf } from '../lib/content'
import { recordHsk1SrsBatch } from '../lib/hsk1'
import {
  canRecognizeMandarin,
  createMandarinRecognition,
  type RecognitionSnapshot,
} from '../lib/recognition'
import {
  evaluateSceneResponse,
  recordSceneCompletion,
  sceneMappedWordsForMember,
  sceneWordBadge,
  type SceneEvalResult,
} from '../lib/scenes'
import { speak, speakLines, stopSpeech } from '../lib/speech'
import { useStore } from '../store/store'
import '../styles/scenes.css'

type StepId = 0 | 1 | 2 | 3
const STEP_LABELS = ['Dengar', 'Ucap', 'Bedah', 'Kunci'] as const

function MicSvg({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2.5" width="6" height="11" rx="3" />
      <path d="M5 10.5a7 7 0 0 0 14 0" />
      <path d="M12 17.5v4M8.5 21.5h7" />
    </svg>
  )
}

export function SceneSession({
  scene,
  onClose,
  onStartReflex,
  onPracticeWords,
}: {
  scene: LivingScene
  onClose: () => void
  onStartReflex?: () => void
  onPracticeWords?: (words: string[], title: string) => void
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const audioSpeakFirst = activeId === 'renita'
  const arena = ARENA_BY_ID[scene.arena]
  const badge = sceneWordBadge(scene, activeId)
  const mappedWords = useMemo(() => sceneMappedWordsForMember(scene, activeId), [scene, activeId])

  const [step, setStep] = useState<StepId>(0)
  const [slowSpeed, setSlowSpeed] = useState(false)
  const [playingDialogue, setPlayingDialogue] = useState(false)
  const [activeLineIdx, setActiveLineIdx] = useState<number | null>(null)
  const [peekText, setPeekText] = useState(false)

  // Step 2 (Live Shadowing & Roleplay)
  const cue = scene.roleplay[0]
  const [showTypeBox, setShowTypeBox] = useState(false)
  const [typedReply, setTypedReply] = useState('')
  const [showHint, setShowHint] = useState(false)
  const [evalRes, setEvalRes] = useState<SceneEvalResult | null>(null)
  const [lastSpoken, setLastSpoken] = useState('')
  const speechSupported = useMemo(() => canRecognizeMandarin(), [])
  const [recSnap, setRecSnap] = useState<RecognitionSnapshot>({ status: 'idle', interim: '', error: '' })
  const recRef = useRef<ReturnType<typeof createMandarinRecognition> | null>(null)

  // Step 3 (Substitution slot)
  const [slotIdx, setSlotIdx] = useState(0)

  // Step 4 (Lock completion once)
  const lockedRef = useRef(false)
  const [lockedCount, setLockedCount] = useState(0)

  const ttsRate = slowSpeed ? -35 : 0

  useEffect(() => {
    return () => {
      stopSpeech()
      recRef.current?.dispose()
    }
  }, [])

  // Auto-play partner prompt when entering Step 2
  useEffect(() => {
    if (step !== 1 || !cue) return
    void speak(cue.partnerZh, { voice: 'zh-CN-YunxiNeural', rate: ttsRate, key: `scene-cue-${cue.id}` })
  }, [step, cue, ttsRate])

  // Lock scene completion & register HSK/Kerja words into FSRS when entering Step 4
  useEffect(() => {
    if (step !== 3 || lockedRef.current) return
    lockedRef.current = true
    const finalScore = evalRes ? evalRes.score : 85
    const weak = finalScore < 75 ? mappedWords.slice(0, 3) : []
    recordSceneCompletion({ sceneId: scene.id, scorePct: finalScore, weakWords: weak })

    let count = 0
    if (activeId === 'renita') {
      if (scene.hsk1Words.length > 0) {
        recordHsk1SrsBatch(
          scene.hsk1Words.map((zh) => ({
            zh,
            unit: 1,
            rating: finalScore >= 80 ? 'good' : 'hard',
          })),
        )
        count = scene.hsk1Words.length
      }
    } else {
      for (const zh of scene.hsk4Words) {
        const lsn = lessonOf(zh) ?? 1
        store.encounterWord(zh, lsn)
        count++
      }
      store.logDrill(scene.chunks.length + 1, 15)
    }
    setLockedCount(count)
  }, [step, evalRes, mappedWords, scene, activeId, store])

  function playWholeDialogue() {
    setPlayingDialogue(true)
    setActiveLineIdx(0)
    void speakLines(
      scene.dialogue.map((l) => ({ text: l.zh, voice: l.voice, rate: ttsRate })),
      {
        group: `scene-dlg-${scene.id}`,
        onLine: (i) => setActiveLineIdx(i),
      },
    ).finally(() => {
      setPlayingDialogue(false)
      setActiveLineIdx(null)
    })
  }

  function playSingleLine(idx: number) {
    const line = scene.dialogue[idx]
    if (!line) return
    setActiveLineIdx(idx)
    void speak(line.zh, { voice: line.voice, rate: ttsRate, key: `scene-line-${scene.id}-${idx}` }).finally(() => {
      setActiveLineIdx((cur) => (cur === idx ? null : cur))
    })
  }

  function evaluateAndPlayModel(answer: string) {
    if (!cue) return
    const res = evaluateSceneResponse(answer, cue)
    setLastSpoken(answer.trim())
    setEvalRes(res)
    void speak(cue.targetZh, { voice: 'zh-CN-XiaoxiaoNeural', rate: ttsRate, key: `scene-model-${cue.id}` })
  }

  function toggleMic() {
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
          setTypedReply(transcript)
          evaluateAndPlayModel(transcript)
        },
      })
    }
    recRef.current.start()
  }

  function handleSelectSlot(i: number) {
    setSlotIdx(i)
    const slot = scene.substitution.slots[i]
    if (slot) {
      void speak(slot.fullZh, { voice: 'zh-CN-XiaoxiaoNeural', rate: ttsRate, key: `scene-slot-${scene.id}-${i}` })
    }
  }

  const activeSlot = scene.substitution.slots[slotIdx] ?? scene.substitution.slots[0]

  return (
    <div className="overlay scene-overlay" role="dialog" aria-modal="true" aria-label={scene.title}>
      <header className="scene-head">
        <div className="scene-head-left">
          <button type="button" className="focus-icon" aria-label="Tutup adegan" onClick={onClose}>
            <CloseIcon size={20} />
          </button>
          <StudyMusic compact />
        </div>
        <span className="scene-head-title">{arena.label}</span>
        <div className="scene-head-right">
          <MemberBadge compact />
        </div>
      </header>

      <nav className="scene-step-bar" aria-label="Tahap belajar adegan">
        {STEP_LABELS.map((label, i) => {
          const sId = i as StepId
          const cls = step === sId ? 'is-now' : step > sId ? 'is-done' : ''
          return (
            <button
              key={label}
              type="button"
              className={`scene-step-pill ${cls}`}
              aria-current={step === sId ? 'step' : undefined}
              onClick={() => {
                stopSpeech()
                setStep(sId)
              }}
            >
              <i aria-hidden="true" />
              <span>{label}</span>
            </button>
          )
        })}
      </nav>

      <main className="scene-body">
        {step === 0 && (
          <section className="scene-card" aria-label="Tahap 1: Dengar adegan">
            <div className="scene-meta-row">
              <span className="scene-arena-chip">
                {arena.icon} {arena.label}
              </span>
              <span className="scene-hsk-chip">{badge}</span>
            </div>
            <h1 className="scene-title">{scene.title}</h1>
            <p className="scene-situation">{scene.situation}</p>

            <div className="scene-audio-hero">
              <button type="button" className="scene-play-btn" onClick={playWholeDialogue}>
                <span>{playingDialogue ? '🔊 Memutar…' : '▶ Putar Dialog'}</span>
              </button>
              <button
                type="button"
                className={`scene-speed-btn${slowSpeed ? ' is-slow' : ''}`}
                aria-pressed={slowSpeed}
                onClick={() => setSlowSpeed((v) => !v)}
              >
                {slowSpeed ? '0.8×' : '1.0×'}
              </button>
            </div>

            <div className="scene-peek-row">
              <span className="scene-ear-badge">
                {peekText ? '👀 Teks terbuka' : '👂 Teks tertutup · tangkap dari suara dulu'}
              </span>
              <button type="button" className="scene-text-link" onClick={() => setPeekText((v) => !v)}>
                {peekText ? 'Tutup teks' : 'Intip teks'}
              </button>
            </div>

            <div className="scene-dialogue-list">
              {scene.dialogue.map((line, i) => (
                <button
                  key={`${scene.id}-l-${i}`}
                  type="button"
                  className={`scene-turn${line.speaker === 'you' ? ' is-you' : ''}${activeLineIdx === i ? ' is-active' : ''}`}
                  onClick={() => playSingleLine(i)}
                >
                  <div className="scene-turn-top">
                    <span className="scene-turn-speaker">{line.speakerLabel}</span>
                    <span aria-hidden="true">🔊</span>
                  </div>
                  {peekText ? (
                    <>
                      {audioSpeakFirst ? (
                        <>
                          <span className="scene-turn-py">{line.pinyin}</span>
                          <span className="scene-chunk-hanzi-soft" lang="zh-CN">{line.zh}</span>
                        </>
                      ) : (
                        <>
                          <span className="scene-turn-zh" lang="zh-CN">{line.zh}</span>
                          <span className="scene-turn-py">{line.pinyin}</span>
                        </>
                      )}
                      <span className="scene-turn-id">{line.id}</span>
                    </>
                  ) : (
                    <span className="scene-turn-masked">
                      <span className="scene-wave-bars" aria-hidden="true">
                        <i style={{ height: 6 }} />
                        <i style={{ height: 12 }} />
                        <i style={{ height: 8 }} />
                        <i style={{ height: 14 }} />
                      </span>
                      <span>{line.id}</span>
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>
        )}

        {step === 1 && cue && (
          <section className="scene-card" aria-label="Tahap 2: Dengar dan ucapkan langsung">
            <div className="scene-meta-row">
              <span className="scene-arena-chip">🗣️ Giliran Kamu</span>
              <button
                type="button"
                className={`scene-mini-audio-btn`}
                onClick={() => setSlowSpeed((v) => !v)}
              >
                {slowSpeed ? '🐢 0.8×' : '⚡ 1.0×'}
              </button>
            </div>

            <div className="scene-partner-cue">
              <div className="scene-partner-top">
                <span className="scene-turn-speaker">Lawan bicara</span>
                <button
                  type="button"
                  className="scene-mini-audio-btn"
                  onClick={() => void speak(cue.partnerZh, { voice: 'zh-CN-YunxiNeural', rate: ttsRate })}
                >
                  🔊 Putar ulang
                </button>
              </div>
              <p className="scene-situation" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                {cue.situationId}
              </p>
              <span className="scene-turn-id">“{cue.partnerId}”</span>
            </div>

            <div className="scene-mic-zone">
              <button
                type="button"
                className={`scene-mic-btn${recSnap.status === 'listening' ? ' is-listening' : ''}`}
                aria-label={recSnap.status === 'listening' ? 'Berhenti rekam' : 'Ucapkan jawaban'}
                onClick={toggleMic}
              >
                <MicSvg size={30} />
              </button>
              <span className="scene-mic-caption">
                {recSnap.status === 'listening'
                  ? recSnap.interim || 'Mendengarkan Mandarinmu…'
                  : speechSupported
                    ? 'Tap mikrofon & langsung jawab'
                    : 'Mikrofon tidak tersedia — ketik di bawah'}
              </span>
              {recSnap.error && <span className="scene-turn-id" style={{ color: '#dc2626' }}>{recSnap.error}</span>}
            </div>

            <div className="scene-peek-row">
              <button
                type="button"
                className="scene-text-link"
                onClick={() => {
                  setShowHint(true)
                  void speak(cue.targetZh, { voice: 'zh-CN-XiaoxiaoNeural', rate: -25 })
                }}
              >
                💡 Dengar contoh
              </button>
              <button type="button" className="scene-text-link" onClick={() => setShowTypeBox((v) => !v)}>
                {showTypeBox ? 'Tutup ketik' : '⌨️ Ketik cepat'}
              </button>
            </div>

            {showHint && (
              <div className="scene-partner-cue">
                <span className="scene-turn-py">{cue.targetPinyin}</span>
                <span className="scene-turn-id">{cue.hintId}</span>
              </div>
            )}

            {(showTypeBox || !speechSupported) && (
              <form
                className="scene-type-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (typedReply.trim()) evaluateAndPlayModel(typedReply)
                }}
              >
                <input
                  type="text"
                  value={typedReply}
                  onChange={(e) => setTypedReply(e.target.value)}
                  placeholder="Ketik Hanzi atau pinyin…"
                  autoComplete="off"
                />
                <button type="submit" disabled={!typedReply.trim()}>
                  Cek
                </button>
              </form>
            )}

            {evalRes && (
              <div className="scene-eval-box" data-zone={evalRes.zone}>
                <div className="scene-eval-top">
                  <span className="scene-eval-score">
                    {evalRes.zone === 'exact' ? '🟢 Natural!' : evalRes.zone === 'almost' ? '🟡 Dikit lagi' : '🟠 Coba lagi'}
                  </span>
                  <span className="scene-eval-score">{evalRes.score}%</span>
                </div>
                <div className="scene-eval-bar">
                  <i style={{ width: `${Math.max(8, evalRes.score)}%` }} />
                </div>
                {lastSpoken && <span className="scene-turn-id">Jawabanmu: {lastSpoken}</span>}
                <span style={{ fontSize: 13, fontWeight: 600 }}>{evalRes.reason}</span>

                <div className="scene-model-answer">
                  <div>
                    <div className="scene-turn-py">{cue.targetPinyin}</div>
                    <div className="scene-turn-zh" lang="zh-CN" style={{ fontSize: 16 }}>{cue.targetZh}</div>
                  </div>
                  <button
                    type="button"
                    className="scene-mini-audio-btn"
                    onClick={() => void speak(cue.targetZh, { voice: 'zh-CN-XiaoxiaoNeural', rate: ttsRate })}
                  >
                    🔊 Model
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {step === 2 && (
          <>
            <section className="scene-card" aria-label="Frasa inti utuh">
              <div className="scene-meta-row">
                <span className="scene-arena-chip">🧩 Frasa Utuh ({scene.chunks.length})</span>
                {audioSpeakFirst && <span className="scene-hsk-chip">Pinyin-First</span>}
              </div>
              <div className="scene-chunk-list">
                {scene.chunks.map((c, idx) => (
                  <button
                    key={`${scene.id}-c-${idx}`}
                    type="button"
                    className="scene-chunk-btn"
                    onClick={() => void speak(c.zh, { voice: 'zh-CN-XiaoxiaoNeural', rate: ttsRate })}
                  >
                    {audioSpeakFirst ? (
                      <>
                        <span className="scene-chunk-py-hero">{c.pinyin}</span>
                        <span className="scene-chunk-hanzi-soft" lang="zh-CN">Hanzi: {c.zh}</span>
                      </>
                    ) : (
                      <>
                        <span className="scene-chunk-main" lang="zh-CN">{c.zh}</span>
                        <span className="scene-turn-py">{c.pinyin}</span>
                      </>
                    )}
                    <span style={{ fontSize: 14, fontWeight: 600 }}>{c.id}</span>
                    <span className="scene-chunk-cue">{c.usageCue}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="scene-card" aria-label="Perbandingan buku teks vs native">
              <span className="scene-arena-chip" style={{ alignSelf: 'flex-start' }}>
                📚 Buku Teks vs 🗣️ Native
              </span>
              <div className="scene-compare-grid">
                <button
                  type="button"
                  className="scene-compare-row"
                  onClick={() => void speak(scene.comparison.textbookZh, { rate: ttsRate })}
                >
                  <span className="scene-compare-tag">📚 Buku Teks (kaku)</span>
                  <span lang="zh-CN" style={{ fontSize: 15, fontWeight: 600 }}>{scene.comparison.textbookZh}</span>
                  <span className="scene-chunk-cue">{scene.comparison.textbookNote}</span>
                </button>
                <button
                  type="button"
                  className="scene-compare-row is-native"
                  onClick={() => void speak(scene.comparison.nativeZh, { rate: ttsRate })}
                >
                  <span className="scene-compare-tag">🗣️ Orang China Asli</span>
                  <span className="scene-turn-py">{scene.comparison.nativePinyin}</span>
                  <span lang="zh-CN" style={{ fontSize: 17, fontWeight: 800 }}>{scene.comparison.nativeZh}</span>
                  <span className="scene-chunk-cue">{scene.comparison.nativeNote}</span>
                </button>
              </div>
            </section>

            <section className="scene-card" aria-label="Pola substitusi 1 pola 3 situasi">
              <div className="scene-meta-row">
                <span className="scene-arena-chip">⚡ 1 Pola → 3 Situasi</span>
              </div>
              <div style={{ fontSize: 15, fontWeight: 700 }} lang="zh-CN">
                {scene.substitution.patternZh}
              </div>
              <div className="scene-sub-slots" role="group" aria-label="Pilih variasi">
                {scene.substitution.slots.map((slot, i) => (
                  <button
                    key={slot.zh}
                    type="button"
                    className={`scene-slot-pill${slotIdx === i ? ' is-on' : ''}`}
                    onClick={() => handleSelectSlot(i)}
                  >
                    <span lang="zh-CN">{slot.zh}</span>
                  </button>
                ))}
              </div>
              <div className="scene-sub-preview">
                <div>
                  <div className="scene-turn-py">{activeSlot.fullPinyin}</div>
                  <div lang="zh-CN" style={{ fontSize: 16, fontWeight: 700 }}>{activeSlot.fullZh}</div>
                  <div className="scene-turn-id">{activeSlot.fullId}</div>
                </div>
                <button
                  type="button"
                  className="scene-mini-audio-btn"
                  onClick={() => void speak(activeSlot.fullZh, { rate: ttsRate })}
                >
                  🔊
                </button>
              </div>

              <div className="scene-hsk-strip" aria-label="Kosakata HSK terkait">
                <span className="scene-hsk-chip">{badge}</span>
                {mappedWords.map((w) => (
                  <span key={w} className="scene-word-tag" lang="zh-CN">
                    {w}
                  </span>
                ))}
              </div>
            </section>
          </>
        )}

        {step === 3 && (
          <section className="scene-card" aria-label="Tahap 4: Terkunci ke Ingatan">
            <div className="scene-meta-row">
              <span className="scene-done-pill">✓ Adegan Selesai</span>
              <span className="scene-hsk-chip">🛡️ Masuk jalur AMAN</span>
            </div>
            <h1 className="scene-title">{scene.title}</h1>
            <p className="scene-situation">
              {lockedCount > 0
                ? `${lockedCount} kata inti otomatis masuk antrean Ingatan & FSRS.`
                : 'Frasa inti adegan ini sudah tersimpan di progresmu.'}
            </p>

            <div className="scene-hsk-strip">
              {mappedWords.map((w) => (
                <span key={w} className="scene-word-tag" lang="zh-CN">
                  {w}
                </span>
              ))}
            </div>

            {onPracticeWords && activeId !== 'renita' && scene.hsk4Words.length > 0 && (
              <button
                type="button"
                className="scene-secondary-btn"
                onClick={() => onPracticeWords(scene.hsk4Words, `Refleks · ${scene.title}`)}
              >
                🎯 Latih {scene.hsk4Words.length} kata ini di Ingatan
              </button>
            )}
          </section>
        )}
      </main>

      <footer className="scene-footer">
        {step === 0 && (
          <button
            type="button"
            className="scene-primary-btn"
            onClick={() => {
              stopSpeech()
              setStep(1)
            }}
          >
            Lanjut Ucapkan →
          </button>
        )}
        {step === 1 && (
          <button
            type="button"
            className="scene-primary-btn"
            onClick={() => {
              stopSpeech()
              recRef.current?.stop()
              setStep(2)
            }}
          >
            {evalRes ? 'Lanjut Bedah Frasa →' : 'Lewati ke Bedah Frasa →'}
          </button>
        )}
        {step === 2 && (
          <button
            type="button"
            className="scene-primary-btn"
            onClick={() => {
              stopSpeech()
              setStep(3)
            }}
          >
            Kunci ke Ingatan →
          </button>
        )}
        {step === 3 && (
          <>
            {onStartReflex && (
              <button type="button" className="scene-primary-btn" onClick={onStartReflex}>
                ⚡ Tes Refleks 60 Detik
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
