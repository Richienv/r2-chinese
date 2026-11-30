import { useEffect, useMemo, useRef, useState } from 'react'
import { StudyMusic } from '../components/StudyMusic'
import { AudioNoticeInline } from '../components/AudioStatus'
import { SceneBridgeCard } from '../components/SceneBridgeCard'
import { findScenesForWords, SCENES_BY_ID } from '../data/scenes/index.ts'
import { buildKnownWordSet, recommendRealWorldInputForWords } from '../lib/comprehensibleInput'
import { frequencyTierOf, frequencyWeightOf } from '../lib/frequencyRank'
import { evaluateRecallAttempt } from '../lib/recallProximity'
import { canRecognizeMandarin, createMandarinRecognition, type RecognitionSnapshot } from '../lib/recognition'
import {
  ALL_HSK1_WORDS,
  HSK1_PINYIN_DRILLS,
  HSK1_PINYIN_GROUPS,
  HSK1_TONE_DRILLS,
  HSK1_TONES,
  HSK1_UNITS,
  type Hsk1Unit,
  type Hsk1Word,
} from '../data/hsk1'
import {
  decomposeHsk1Word,
  HSK1_BASIC_STROKES,
  HSK1_STROKE_QUIZ,
} from '../data/hsk1Strokes'
import { evaluateBeastProgress, getTrainerAssetSrc } from '../lib/beastEngine'
import { getActiveCoupleId, getCoupleNames, useCoupleProfile } from '../lib/coupleProfile'
import { postCoupleEvent } from '../lib/coupleSync'
import {
  nextPlayableHsk1Unit,
  readHsk1Progress,
  recordHsk1NodeDone,
  recordHsk1PinyinScore,
  recordHsk1SrsBatch,
  recordHsk1StrokeScore,
  recordHsk1ToneScore,
  recordHsk1UnitResult,
  subscribeHsk1Progress,
} from '../lib/hsk1'
import {
  buildSentenceTiles,
  buildVocabWaves,
  formatHsk1Interval,
  getHsk1MemorySummary,
  HSK1_NODE_META,
  HSK1_NODE_ORDER,
  maskHsk1Hint,
  reviewHsk1Card,
  selectHsk1RecallQueue,
  type Hsk1NodeId,
} from '../lib/hsk1Srs'
import { recordHistory } from '../lib/history'
import { readHsk1Progress as _readHsk1ForBeast } from '../lib/hsk1'
import { playAdvance, playCombo, playComplete, playCorrect, playHint, playReveal, playStart, playWrong } from '../lib/sfx'
import { getSpeechSnapshot, prefetch, prefetchQueue, speak, speakLines, stopSpeech, subscribeSpeech, unlockSpeech } from '../lib/speech'
import { SLOW_RATE, VOICE, WORD_RATE } from '../lib/voices'
import { graduationStatus, SAFE_STREAK_TARGET, type Rating } from '../lib/srs'
import { dayKey, useStore } from '../store/store'
import {
  AwardIcon,
  BookIcon,
  CheckIcon,
  CompassIcon,
  HeadphonesIcon,
  MessageCircleIcon,
  MicIcon,
  PencilIcon,
  RefreshIcon,
  SparklesIcon,
  TargetIcon,
  VolumeIcon,
} from '../components/Icons'
import { BasicStrokeSvg, HanziTracePad, ToneWaveSvg } from '../components/Hsk1Visuals'
import '../styles/duo.css'
import '../styles/hsk1.css'
import '../styles/scenes.css'

const PHASES: Array<{ phase: 1 | 2 | 3 | 4 | 5; title: string }> = [
  { phase: 1, title: 'Fase 1 · Nada & Sapaan Dasar' },
  { phase: 2, title: 'Fase 2 · Keluarga, Angka & Kepemilikan' },
  { phase: 3, title: 'Fase 3 · Waktu, Lokasi & Belanja' },
  { phase: 4, title: 'Fase 4 · Belajar, Deskripsi & Cuaca' },
  { phase: 5, title: 'Fase 5 · Transportasi & Kalimat Utuh' },
]

const WIND_5 = [0, 32, 46, 26, 0]

/** Pure Mandarin speech triggers — zero UI SFX before, during, or overlapping audio. */
function speakNormal(text: string) {
  unlockSpeech()
  void speak(text, { voice: VOICE.xiaoxiao, rate: WORD_RATE })
}

function speakSlow(text: string) {
  unlockSpeech()
  void speak(text, { voice: VOICE.xiaoxiao, rate: SLOW_RATE })
}

function useHsk1AutoSpeak(text: string, enabled: boolean, rate = WORD_RATE, delayMs = 260) {
  const trimmed = text.trim()
  useEffect(() => {
    if (!enabled || !trimmed) return
    prefetch(trimmed, { voice: VOICE.xiaoxiao, rate })
    const timer = window.setTimeout(() => {
      void speak(trimmed, { voice: VOICE.xiaoxiao, rate })
    }, delayMs)
    return () => {
      window.clearTimeout(timer)
      stopSpeech()
    }
  }, [trimmed, enabled, rate, delayMs])
}

function useHsk1AutoSpeakLines(lines: readonly string[], enabled: boolean, rate = WORD_RATE, delayMs = 280) {
  const cleanLines = lines.map((l) => l.trim()).filter(Boolean)
  const joined = cleanLines.join('\u0001')
  useEffect(() => {
    if (!enabled || cleanLines.length === 0) return
    cleanLines.slice(0, 2).forEach((text) => prefetch(text, { voice: VOICE.xiaoxiao, rate }))
    const timer = window.setTimeout(() => {
      void speakLines(cleanLines.map((text) => ({ text, voice: VOICE.xiaoxiao, rate })))
    }, delayMs)
    return () => {
      window.clearTimeout(timer)
      stopSpeech()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, enabled, rate, delayMs])
}

function Hsk1SoundToggle({ soundOn, onToggle }: { soundOn: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="hsk1-sound-btn"
      onClick={onToggle}
      aria-label={soundOn ? 'Bisukan efek suara' : 'Nyalakan efek suara'}
      aria-pressed={soundOn}
      title={soundOn ? 'Suara aktif' : 'Suara bisu'}
    >
      {soundOn ? '🔊' : '🔇'}
    </button>
  )
}

function useChampionArt() {
  const s = useStore()
  const { activeId, member } = useCoupleProfile()
  const [hsk1, setHsk1] = useState(_readHsk1ForBeast)
  useEffect(() => subscribeHsk1Progress(setHsk1), [])
  return useMemo(() => {
    const evalRes = evaluateBeastProgress({
      track: member.track,
      mastery: s.mastery,
      cards: s.cards,
      lessonsDone: s.lessonsDone,
      pathDone: s.pathDone,
      streak: s.streak,
      xp: s.xp,
      log: s.log,
      history: [],
      learnerGraph: s.learnerGraph,
      hsk1Progress: hsk1,
      todayKey: dayKey(),
      nowMs: Date.now(),
    })
    return {
      src: getTrainerAssetSrc(evalRes.beast, activeId),
      beastName: evalRes.beast.name,
      trainerTitle: evalRes.beast.trainerTitle,
      memberName: member.name,
    }
  }, [activeId, member.name, member.track, s.mastery, s.cards, s.lessonsDone, s.pathDone, s.streak, s.xp, s.log, s.learnerGraph, hsk1])
}

/* ============================================================================
 * 1. Hsk1HomePath — Clean Duolingo Winding Map (Zero Cramped Cards)
 * ============================================================================ */

export function Hsk1HomePath({
  onOpenUnit,
  onOpenToneLab,
  onOpenRecall,
}: {
  onOpenUnit: (unit: number, node?: Hsk1NodeId) => void
  onOpenToneLab: (track?: 'tones' | 'pinyin' | 'strokes') => void
  onOpenRecall?: () => void
}) {
  const [progress, setProgress] = useState(readHsk1Progress)
  useEffect(() => subscribeHsk1Progress(setProgress), [])

  const memory = useMemo(
    () => getHsk1MemorySummary(progress.srsCards, progress.provenWords),
    [progress.srsCards, progress.provenWords],
  )
  const nextActive = useMemo(() => nextPlayableHsk1Unit(progress), [progress])
  const activeUnit = useMemo(
    () => HSK1_UNITS.find((u) => u.unit === nextActive.unit) ?? HSK1_UNITS[0],
    [nextActive.unit],
  )
  const doneNodes = progress.nodeDone[String(activeUnit.unit)] ?? []

  const tonesOk = progress.tonesPassed >= 7
  const pinyinOk = progress.pinyinPassed >= 6
  const strokesOk = progress.strokesPassed >= 5
  const foundationDone = tonesOk && pinyinOk && strokesOk

  const renderNodeGlyph = (nodeId: Hsk1NodeId) => {
    switch (nodeId) {
      case 'kenali':
        return <SparklesIcon size={20} />
      case 'goresan':
        return <PencilIcon size={20} />
      case 'dengar':
        return <HeadphonesIcon size={20} />
      case 'kalimat':
        return <CompassIcon size={20} />
      case 'bos':
        return <AwardIcon size={20} />
    }
  }

  const foundationItems = [
    { key: 'tones' as const, icon: <HeadphonesIcon size={20} />, label: '4 Nada', scoreText: `${progress.tonesPassed}/12`, done: tonesOk },
    { key: 'pinyin' as const, icon: <MessageCircleIcon size={20} />, label: 'Bunyi Pinyin', scoreText: `${progress.pinyinPassed}/10`, done: pinyinOk },
    { key: 'strokes' as const, icon: <PencilIcon size={20} />, label: '8 Goresan', scoreText: `${progress.strokesPassed}/8`, done: strokesOk },
  ]
  const currentFoundation = foundationItems.find((f) => !f.done)?.key

  return (
    <div className="hsk1-home-wrap">
      {memory.totalTracked > 0 && (
        <section className="hsk1-srs-banner" aria-label="Jadwal Ulasan Ingatan FSRS-6">
          <div className="hsk1-srs-copy">
            <div className="hsk1-kicker-pink">SPACED REPETITION · FSRS-6</div>
            <strong className="hsk1-srs-title-row">
              {memory.dueCount > 0 ? (
                <>
                  <TargetIcon size={17} className="hsk1-title-icon" />
                  <span>{memory.dueCount} kata siap disegarkan hari ini</span>
                </>
              ) : (
                <>
                  <SparklesIcon size={17} className="hsk1-title-icon" />
                  <span>Semua ingatanmu masih hangat</span>
                </>
              )}
            </strong>
            <div className="hsk1-srs-stats">
              <span>{memory.totalTracked} kata dilacak</span>
              <span>·</span>
              <span>Retensi {memory.avgRetentionPct}%</span>
              <span>·</span>
              <span>{memory.strongCount} kata kuat</span>
            </div>
            <div className="hsk1-retention-bar" aria-hidden="true">
              <i style={{ width: `${memory.avgRetentionPct}%` }} />
            </div>
          </div>
          <button
            type="button"
            className="hsk1-btn-3d-jade"
            onClick={() => {
              playStart()
              onOpenRecall?.()
            }}
          >
            <RefreshIcon size={16} />
            <span>Latihan Ingatan</span>
          </button>
        </section>
      )}

      {!foundationDone ? (
        <section className="hsk1-foundation-card" aria-label="Pondasi Dari Nol">
          <div className="hsk1-foundation-head">
            <div>
              <div className="hsk1-kicker-pink">LANGKAH 0 · PONDASI BAYI DARI NOL</div>
              <strong>Nada, Bunyi Mulut & Arti Goresan</strong>
            </div>
            <span className="hsk1-pill-count">
              {[tonesOk, pinyinOk, strokesOk].filter(Boolean).length}/3 siap
            </span>
          </div>
          <ol className="duo-path hsk1-foundation-path">
            {foundationItems.map((item, idx) => {
              const isCurrent = item.key === currentFoundation
              const state = item.done ? 'done' : isCurrent ? 'current' : 'available'
              return (
                <li
                  key={item.key}
                  className="duo-path-stop"
                  data-state={state}
                  style={{ '--x': `${[-26, 26, -18][idx]}px`, '--i': idx } as React.CSSProperties}
                >
                  {isCurrent && <span className="duo-path-tip">Mulai</span>}
                  <button
                    type="button"
                    className="duo-node"
                    data-state={state}
                    onClick={() => {
                      playStart()
                      onOpenToneLab(item.key)
                    }}
                  >
                    {item.done ? <CheckIcon size={20} /> : item.icon}
                  </button>
                  <span className="duo-node-label">
                    {item.label} · {item.scoreText}
                  </span>
                </li>
              )
            })}
          </ol>
        </section>
      ) : (
        <div className="hsk1-foundation-compact" aria-label="Pondasi Tuntas">
          <span className="hsk1-foundation-badge">✓ Pondasi Lulus</span>
          <div className="hsk1-foundation-pills">
            {foundationItems.map((item) => (
              <button
                key={item.key}
                type="button"
                className="hsk1-mini-pill"
                onClick={() => {
                  playStart()
                  onOpenToneLab(item.key)
                }}
              >
                {item.icon} <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <section className="hsk1-active-unit-card" aria-label={`Unit Aktif ${activeUnit.unit}`}>
        <div className="hsk1-unit-map-top">
          <div>
            <div className="hsk1-kicker-jade">
              SESI AKTIF · UNIT {activeUnit.unit} DARI {HSK1_UNITS.length}
            </div>
            <h2>
              <span lang="zh-CN">{activeUnit.titleZh}</span> · {activeUnit.titleId}
            </h2>
          </div>
          <span className="hsk1-pill-count">
            {doneNodes.length}/{HSK1_NODE_ORDER.length} simpul
          </span>
        </div>

        <div className="hsk1-progress-line" aria-hidden="true">
          <i style={{ width: `${Math.round((doneNodes.length / HSK1_NODE_ORDER.length) * 100)}%` }} />
        </div>

        <ol className="duo-path hsk1-unit-path">
          {HSK1_NODE_ORDER.map((nodeId, idx) => {
            const meta = HSK1_NODE_META[nodeId]
            const isDone = doneNodes.includes(nodeId)
            const isCurrent = nodeId === nextActive.node
            const nodeState = isDone ? 'done' : isCurrent ? 'current' : 'available'
            return (
              <li
                key={nodeId}
                className="duo-path-stop"
                data-state={nodeState}
                style={{ '--x': `${WIND_5[idx % WIND_5.length]}px`, '--i': idx } as React.CSSProperties}
              >
                {isCurrent && <span className="duo-path-tip">Mulai</span>}
                <button
                  type="button"
                  className="duo-node"
                  data-state={nodeState}
                  aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => {
                    playStart()
                    onOpenUnit(activeUnit.unit, nodeId)
                  }}
                >
                  {isDone ? <CheckIcon size={20} /> : renderNodeGlyph(nodeId)}
                </button>
                <span className="duo-node-label">
                  {meta.label} · <span lang="zh-CN">{meta.shortZh}</span>
                </span>
              </li>
            )
          })}
        </ol>

        <button
          type="button"
          className="hsk1-btn-3d-jade hsk1-start-cta"
          onClick={() => {
            playStart()
            onOpenUnit(activeUnit.unit, nextActive.node)
          }}
        >
          <span>Lanjut: {HSK1_NODE_META[nextActive.node].label}</span>
        </button>
      </section>

      <details className="hsk1-all-units">
        <summary>
          <span className="hsk1-summary-title">
            <BookIcon size={16} className="hsk1-title-icon" />
            <span>Lihat Semua 15 Unit HSK 1</span>
          </span>
          <span className="hsk1-pill-count">{progress.unitsDone.length}/15 tuntas</span>
        </summary>
        <div className="hsk1-phases">
          {PHASES.map(({ phase, title }) => {
            const units = HSK1_UNITS.filter((u) => u.phase === phase)
            return (
              <section key={phase} className="hsk1-phase-card">
                <div className="hsk1-phase-head">
                  <span>{title}</span>
                  <span>
                    {units.filter((u) => progress.unitsDone.includes(u.unit)).length}/{units.length}
                  </span>
                </div>
                <div className="hsk1-unit-grid">
                  {units.map((u) => {
                    const done = progress.unitsDone.includes(u.unit)
                    const best = progress.bestUnitScores[String(u.unit)]
                    const ndCount = (progress.nodeDone[String(u.unit)] ?? []).length
                    return (
                      <button
                        key={u.unit}
                        type="button"
                        className={`hsk1-unit-btn${done ? ' is-done' : ''}`}
                        onClick={() => {
                          playStart()
                          const dList = progress.nodeDone[String(u.unit)] ?? []
                          const firstTodo = HSK1_NODE_ORDER.find((n) => !dList.includes(n)) ?? 'kenali'
                          onOpenUnit(u.unit, firstTodo)
                        }}
                      >
                        <span className="hsk1-unit-num">{done ? '✓' : u.unit}</span>
                        <div className="hsk1-unit-body">
                          <div className="hsk1-unit-zh" lang="zh-CN">
                            {u.titleZh}
                          </div>
                          <div className="hsk1-unit-title">
                            {u.titleId} · {ndCount}/5 simpul
                          </div>
                        </div>
                        <span className="hsk1-unit-score">{best !== undefined ? `${best}%` : 'Buka ›'}</span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      </details>
    </div>
  )
}

/* ============================================================================
 * 2. Hsk1ToneLabOverlay — One-Card-At-A-Time Animated Foundation Quests
 * ============================================================================ */

type ToneLabCard =
  | { kind: 'tone-teach'; id: string; toneIdx: number }
  | { kind: 'tone-quiz'; id: string; drillIdx: number; retry?: boolean }
  | { kind: 'pinyin-teach'; id: string; grpIdx: number }
  | { kind: 'pinyin-quiz'; id: string; drillIdx: number; retry?: boolean }
  | { kind: 'stroke-teach'; id: string; strokeIdx: number }
  | { kind: 'stroke-quiz'; id: string; quizIdx: number; retry?: boolean }

function buildFoundationDeck(track: 'tones' | 'pinyin' | 'strokes'): ToneLabCard[] {
  if (track === 'tones') {
    // Teach Nada 1 & 2 -> mixed discrimination wave (NOT 1-then-2 predictable),
    // then teach Nada 3, 4 & Netral -> full scrambled tone mix across all 12 drills.
    const cards: ToneLabCard[] = [
      { kind: 'tone-teach', id: 'tt-1', toneIdx: 0 },
      { kind: 'tone-teach', id: 'tt-2', toneIdx: 1 },
    ]
    const firstWaveIndices = [1, 0, 5, 4] // targets: 2, 1, 2, 1 (ma2, ma1, cha2, ba1)
    for (const dIdx of firstWaveIndices) {
      if (HSK1_TONE_DRILLS[dIdx]) {
        cards.push({ kind: 'tone-quiz', id: `tq-${HSK1_TONE_DRILLS[dIdx].id}`, drillIdx: dIdx })
      }
    }
    cards.push(
      { kind: 'tone-teach', id: 'tt-3', toneIdx: 2 },
      { kind: 'tone-teach', id: 'tt-4', toneIdx: 3 },
      { kind: 'tone-teach', id: 'tt-0', toneIdx: 4 },
    )
    const finalWaveIndices = [3, 2, 10, 6, 8, 7, 11, 9] // targets: 4, 3, 0, 3, 1, 4, 0, 2
    for (const dIdx of finalWaveIndices) {
      if (HSK1_TONE_DRILLS[dIdx]) {
        cards.push({ kind: 'tone-quiz', id: `tq-${HSK1_TONE_DRILLS[dIdx].id}`, drillIdx: dIdx })
      }
    }
    return cards
  }

  if (track === 'pinyin') {
    const cards: ToneLabCard[] = []
    HSK1_PINYIN_GROUPS.forEach((grp, gIdx) => {
      cards.push({ kind: 'pinyin-teach', id: `pt-${grp.id}`, grpIdx: gIdx })
      const startDrill = gIdx * 2
      const pair = gIdx % 2 === 1 ? [startDrill + 1, startDrill] : [startDrill, startDrill + 1]
      for (const dIdx of pair) {
        if (HSK1_PINYIN_DRILLS[dIdx]) {
          cards.push({ kind: 'pinyin-quiz', id: `pq-${HSK1_PINYIN_DRILLS[dIdx].id}`, drillIdx: dIdx })
        }
      }
    })
    return cards
  }

  // Strokes: interleave 2 stroke guides + swapped 2 stroke quizzes so quiz order never copies guide order
  const cards: ToneLabCard[] = []
  for (let i = 0; i < HSK1_BASIC_STROKES.length; i += 2) {
    cards.push({ kind: 'stroke-teach', id: `st-${HSK1_BASIC_STROKES[i].id}`, strokeIdx: i })
    if (HSK1_BASIC_STROKES[i + 1]) {
      cards.push({ kind: 'stroke-teach', id: `st-${HSK1_BASIC_STROKES[i + 1].id}`, strokeIdx: i + 1 })
    }
    if (HSK1_STROKE_QUIZ[i + 1]) {
      cards.push({ kind: 'stroke-quiz', id: `sq-${HSK1_STROKE_QUIZ[i + 1].id}`, quizIdx: i + 1 })
    }
    if (HSK1_STROKE_QUIZ[i]) {
      cards.push({ kind: 'stroke-quiz', id: `sq-${HSK1_STROKE_QUIZ[i].id}`, quizIdx: i })
    }
  }
  return cards
}

export function Hsk1ToneLabOverlay({
  initialTrack = 'tones',
  onClose,
}: {
  initialTrack?: 'tones' | 'pinyin' | 'strokes'
  onClose: () => void
}) {
  const s = useStore()
  const champion = useChampionArt()
  const [track, setTrack] = useState<'tones' | 'pinyin' | 'strokes'>(initialTrack)
  const [deck, setDeck] = useState<ToneLabCard[]>(() => buildFoundationDeck(initialTrack))
  const [stepIdx, setStepIdx] = useState(0)
  const [pickedOpt, setPickedOpt] = useState<number | null>(null)
  const [combo, setCombo] = useState(0)
  const [bestCombo, setBestCombo] = useState(0)
  const [xpGain, setXpGain] = useState(0)
  const [firstPassCorrect, setFirstPassCorrect] = useState<Record<string, boolean>>({})
  const [playingWave, setPlayingWave] = useState(false)
  const [strokePlayKey, setStrokePlayKey] = useState(0)
  const [labRevealOpen, setLabRevealOpen] = useState(false)
  const [finished, setFinished] = useState(false)

  useEffect(() => () => stopSpeech(), [])

  function switchTrack(nextTrack: 'tones' | 'pinyin' | 'strokes') {
    stopSpeech()
    setTrack(nextTrack)
    setDeck(buildFoundationDeck(nextTrack))
    setStepIdx(0)
    setPickedOpt(null)
    setCombo(0)
    setBestCombo(0)
    setXpGain(0)
    setFirstPassCorrect({})
    setLabRevealOpen(false)
    setFinished(false)
  }

  const card = deck[stepIdx]
  const progressPct = finished ? 100 : Math.round(((stepIdx + 1) / Math.max(1, deck.length)) * 100)

  const labAutoSpeechText = finished || !card
    ? ''
    : card.kind === 'tone-teach'
      ? HSK1_TONES[card.toneIdx]?.sampleZh ?? ''
      : card.kind === 'tone-quiz'
        ? HSK1_TONE_DRILLS[card.drillIdx]?.promptAudio ?? ''
        : card.kind === 'pinyin-teach'
          ? HSK1_PINYIN_GROUPS[card.grpIdx]?.examples[0]?.zh ?? ''
          : card.kind === 'pinyin-quiz'
            ? HSK1_PINYIN_DRILLS[card.drillIdx]?.promptAudio ?? ''
            : card.kind === 'stroke-teach'
              ? HSK1_BASIC_STROKES[card.strokeIdx]?.examples[0]?.zh ?? ''
              : ''

  useHsk1AutoSpeak(labAutoSpeechText, s.prefs.soundOn)

  useEffect(() => {
    if (!card || card.kind !== 'tone-teach' || finished) return
    return subscribeSpeech(() => {
      setPlayingWave(getSpeechSnapshot().status !== 'idle')
    })
  }, [card, finished])

  function handleQuizPick(optIdx: number, answerIdx: number, cardId: string, retryCard: ToneLabCard) {
    if (pickedOpt !== null) return
    setPickedOpt(optIdx)
    const right = optIdx === answerIdx

    if (!card.kind.endsWith('teach') && !(card as { retry?: boolean }).retry) {
      setFirstPassCorrect((prev) => ({ ...prev, [cardId]: right }))
    }

    if (right) {
      const nextCombo = combo + 1
      setCombo(nextCombo)
      setBestCombo((b) => Math.max(b, nextCombo))
      setXpGain((x) => x + (nextCombo >= 3 ? 12 : 8))
      if (nextCombo >= 2) playCombo(nextCombo)
      else playCorrect()
    } else {
      setCombo(0)
      playWrong()
      setDeck((prev) => [...prev, { ...retryCard, id: `${retryCard.id}-retry-${prev.length}`, retry: true }])
    }
  }

  function advanceDeck() {
    stopSpeech()
    setPickedOpt(null)
    setPlayingWave(false)
    setLabRevealOpen(false)
    if (stepIdx + 1 < deck.length) {
      playAdvance()
      setStepIdx((i) => i + 1)
      return
    }

    // Complete track!
    const passedTotal = Object.values(firstPassCorrect).filter(Boolean).length
    if (track === 'tones') {
      recordHsk1ToneScore(passedTotal)
      s.logDrill(HSK1_TONE_DRILLS.length, 25)
      s.awardXp(Math.max(20, xpGain))
      recordHistory({
        course: 'hsk1',
        kind: 'quiz',
        lesson: 0,
        title: 'HSK 1 Lab 4 Nada',
        correct: passedTotal >= 7,
        xp: Math.round((passedTotal / HSK1_TONE_DRILLS.length) * 100),
      })
    } else if (track === 'pinyin') {
      recordHsk1PinyinScore(passedTotal)
      s.logDrill(HSK1_PINYIN_DRILLS.length, 25)
      s.awardXp(Math.max(20, xpGain))
      recordHistory({
        course: 'hsk1',
        kind: 'quiz',
        lesson: 0,
        title: 'HSK 1 Lab Pinyin',
        correct: passedTotal >= 6,
        xp: Math.round((passedTotal / HSK1_PINYIN_DRILLS.length) * 100),
      })
    } else {
      recordHsk1StrokeScore(passedTotal)
      s.logDrill(HSK1_STROKE_QUIZ.length, 25)
      s.awardXp(Math.max(20, xpGain))
      recordHistory({
        course: 'hsk1',
        kind: 'quiz',
        lesson: 0,
        title: 'HSK 1 Lab 8 Goresan Dasar',
        correct: passedTotal >= 5,
        xp: Math.round((passedTotal / HSK1_STROKE_QUIZ.length) * 100),
      })
    }

    const me = getActiveCoupleId()
    const names = getCoupleNames()
    void postCoupleEvent({
      from: me,
      kind: 'milestone',
      text: `Menuntaskan Pondasi ${track === 'tones' ? '4 Nada' : track === 'pinyin' ? 'Bunyi Pinyin' : '8 Goresan'} (${passedTotal} benar)!`,
      names,
    })

    playComplete()
    setFinished(true)
  }

  const isQuizCard = card && (card.kind === 'tone-quiz' || card.kind === 'pinyin-quiz' || card.kind === 'stroke-quiz')
  const canContinue = finished || !isQuizCard || pickedOpt !== null

  return (
    <div
      className="hsk1-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Pondasi Dari Nol"
      onPointerDown={() => unlockSpeech()}
    >
      <header className="hsk1-session-topbar">
        <button type="button" className="hsk1-icon-close" onClick={onClose} aria-label="Tutup">
          ✕
        </button>
        <Hsk1SoundToggle soundOn={s.prefs.soundOn} onToggle={() => s.setPref('soundOn', !s.prefs.soundOn)} />
        <StudyMusic compact />
        <div className="hsk1-top-progress" aria-label={`Progres ${progressPct}%`}>
          <i style={{ width: `${progressPct}%` }} />
        </div>
        <div className="hsk1-hud-badges">
          {combo >= 2 && <span className="hsk1-combo-pill">{combo}×</span>}
          <span className="hsk1-xp-pill">+{xpGain} XP</span>
        </div>
      </header>
      <AudioNoticeInline />

      <div className="hsk1-track-switcher" role="tablist">
        <button
          type="button"
          className={`hsk1-track-pill${track === 'tones' ? ' is-active' : ''}`}
          onClick={() => switchTrack('tones')}
        >
          🎵 4 Nada
        </button>
        <button
          type="button"
          className={`hsk1-track-pill${track === 'pinyin' ? ' is-active' : ''}`}
          onClick={() => switchTrack('pinyin')}
        >
          🗣️ Pinyin
        </button>
        <button
          type="button"
          className={`hsk1-track-pill${track === 'strokes' ? ' is-active' : ''}`}
          onClick={() => switchTrack('strokes')}
        >
          ✍️ 8 Goresan
        </button>
      </div>

      <main className="hsk1-stage-body">
        {finished ? (
          <div className="hsk1-stage-card hsk1-victory-card">
            <img className="hsk1-victory-art" src={champion.src} alt={champion.trainerTitle} />
            <div className="hsk1-kicker-jade">PONDASI SELESAI!</div>
            <h2>Luar Biasa, {champion.memberName}! 🎉</h2>
            <p className="hsk1-victory-sub">
              Skor bersih: <strong>{Object.values(firstPassCorrect).filter(Boolean).length}</strong> · Kombo
              tertinggi: <strong>{bestCombo}×</strong> · Tambahan <strong>+{Math.max(20, xpGain)} XP</strong>
            </p>
            <div className="hsk1-victory-actions">
              {track !== 'strokes' && (
                <button
                  type="button"
                  className="hsk1-btn-3d-jade"
                  onClick={() => switchTrack(track === 'tones' ? 'pinyin' : 'strokes')}
                >
                  Lanjut Quest Berikutnya ›
                </button>
              )}
              <button type="button" className="hsk1-btn-soft" onClick={onClose}>
                Kembali ke Peta Belajar
              </button>
            </div>
          </div>
        ) : card?.kind === 'tone-teach' ? (
          (() => {
            const tone = HSK1_TONES[card.toneIdx]
            return (
              <div key={card.id} className="hsk1-stage-card hsk1-focus-center">
                <span className="hsk1-step-tag" style={{ color: tone.colorHex }}>
                  PANDUAN NADA · {card.toneIdx + 1}/{HSK1_TONES.length}
                </span>
                <h2 className="hsk1-card-title" style={{ color: tone.colorHex }}>
                  {tone.label}
                </h2>
                <div className="hsk1-guide-subtitle">{tone.contour}</div>
                <ToneWaveSvg tone={tone.tone} colorHex={tone.colorHex} playing={playingWave} size={184} />
                <div className="hsk1-hero-hanzi" lang="zh-CN">
                  {tone.sampleZh}
                </div>
                <div className="hsk1-hero-pinyin" style={{ color: tone.colorHex }}>
                  {tone.sampleSyllable} · {tone.sampleMeaning}
                </div>
                <div className="hsk1-audio-pair">
                  <button
                    type="button"
                    className="hsk1-audio-btn"
                    style={{
                      background: tone.colorHex,
                      ['--hsk1-audio-shadow' as string]: 'rgba(15, 23, 42, 0.28)',
                    }}
                    onClick={() => {
                      setPlayingWave(true)
                      speakNormal(tone.sampleZh)
                    }}
                  >
                    🔊 Dengar Normal
                  </button>
                  <button
                    type="button"
                    className="hsk1-btn-soft"
                    onClick={() => {
                      setPlayingWave(true)
                      speakSlow(tone.sampleZh)
                    }}
                  >
                    🐢 Pelan
                  </button>
                </div>
                <button
                  type="button"
                  className="hsk1-reveal-chip"
                  aria-expanded={labRevealOpen}
                  onClick={() => {
                    playReveal()
                    setLabRevealOpen((v) => !v)
                  }}
                >
                  💡 {labRevealOpen ? 'Tutup cara ucap ▴' : 'Cara ucap & pengingat nada ▾'}
                </button>
                {labRevealOpen && (
                  <div className="hsk1-analogy-box reveal-fade-in">
                    <strong>{tone.label}:</strong> {tone.howTo}
                  </div>
                )}
              </div>
            )
          })()
        ) : card?.kind === 'tone-quiz' ? (
          (() => {
            const drill = HSK1_TONE_DRILLS[card.drillIdx]
            const answered = pickedOpt !== null
            return (
              <div key={card.id} className="hsk1-stage-card">
                <span className="hsk1-step-tag">
                  {card.retry ? '🔁 PERBAIKI NADA INI' : '🎧 TEBAK NADA YANG DIDENGAR'}
                </span>
                <h3 className="hsk1-quiz-prompt">{drill.promptHint}</h3>
                <div className="hsk1-audio-pair">
                  <button type="button" className="hsk1-audio-btn" onClick={() => speakNormal(drill.promptAudio)}>
                    🔊 Putar Audio
                  </button>
                  <button type="button" className="hsk1-btn-soft" onClick={() => speakSlow(drill.promptAudio)}>
                    🐢 Pelan
                  </button>
                </div>
                <div className="hsk1-option-list">
                  {drill.options.map((opt, idx) => {
                    const right = answered && idx === drill.answerIndex
                    const wrong = answered && pickedOpt === idx && idx !== drill.answerIndex
                    return (
                      <button
                        key={`${opt.zh}-${opt.tone}`}
                        type="button"
                        disabled={answered}
                        className={`hsk1-option-btn${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                        onClick={() => handleQuizPick(idx, drill.answerIndex, card.id, card)}
                      >
                        <span className="hsk1-opt-zh">{opt.zh}</span>
                        <span className="hsk1-opt-meta">
                          {opt.pinyin}
                          {answered && opt.meaning ? ` · ${opt.meaning}` : ''}
                        </span>
                      </button>
                    )
                  })}
                </div>
                {answered && (
                  <div className="hsk1-tip-box reveal-fade-in">
                    <div style={{ marginBottom: 4 }}>
                      <strong lang="zh-CN">{drill.promptAudio}</strong> ({drill.targetPinyin}) ={' '}
                      <strong>{drill.targetMeaning}</strong>
                    </div>
                    {drill.explainId}
                  </div>
                )}
              </div>
            )
          })()
        ) : card?.kind === 'pinyin-teach' ? (
          (() => {
            const grp = HSK1_PINYIN_GROUPS[card.grpIdx]
            return (
              <div key={card.id} className="hsk1-stage-card hsk1-focus-center">
                <span className="hsk1-step-tag">
                  BUNYI MULUT · {card.grpIdx + 1}/{HSK1_PINYIN_GROUPS.length}
                </span>
                <h2 className="hsk1-card-title">{grp.title}</h2>
                <div className="hsk1-symbol-hero">{grp.symbols}</div>
                <div className="hsk1-chip-row">
                  {grp.examples.map((ex) => (
                    <button
                      key={ex.pinyin}
                      type="button"
                      className="hsk1-sound-bubble"
                      onClick={() => speakNormal(ex.zh)}
                    >
                      <strong>🔊 {ex.pinyin}</strong>
                      <span>
                        {ex.zh} · {ex.meaning}
                      </span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="hsk1-reveal-chip"
                  aria-expanded={labRevealOpen}
                  onClick={() => {
                    playReveal()
                    setLabRevealOpen((v) => !v)
                  }}
                >
                  💡 {labRevealOpen ? 'Tutup tips posisi lidah ▴' : 'Tips posisi lidah & bibir ▾'}
                </button>
                {labRevealOpen && <div className="hsk1-analogy-box reveal-fade-in">{grp.tipId}</div>}
              </div>
            )
          })()
        ) : card?.kind === 'pinyin-quiz' ? (
          (() => {
            const drill = HSK1_PINYIN_DRILLS[card.drillIdx]
            const answered = pickedOpt !== null
            return (
              <div key={card.id} className="hsk1-stage-card">
                <span className="hsk1-step-tag">
                  {card.retry ? '🔁 LATIH LAGI BUNYI INI' : '🗣️ BEDAKAN BUNYI PINYIN'}
                </span>
                <h3 className="hsk1-quiz-prompt">{drill.questionId}</h3>
                <div className="hsk1-audio-pair">
                  <button type="button" className="hsk1-audio-btn" onClick={() => speakNormal(drill.promptAudio)}>
                    🔊 Putar Audio
                  </button>
                  <button type="button" className="hsk1-btn-soft" onClick={() => speakSlow(drill.promptAudio)}>
                    🐢 Pelan
                  </button>
                </div>
                <div className="hsk1-option-list">
                  {drill.options.map((opt, idx) => {
                    const right = answered && idx === drill.answerIndex
                    const wrong = answered && pickedOpt === idx && idx !== drill.answerIndex
                    return (
                      <button
                        key={opt.pinyin}
                        type="button"
                        disabled={answered}
                        className={`hsk1-option-btn${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                        onClick={() => handleQuizPick(idx, drill.answerIndex, card.id, card)}
                      >
                        <span className="hsk1-opt-zh">{opt.pinyin}</span>
                        {answered && (
                          <span className="hsk1-opt-meta">
                            {opt.zh} · {opt.meaning}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
                {answered && <div className="hsk1-tip-box reveal-fade-in">{drill.explainId}</div>}
              </div>
            )
          })()
        ) : card?.kind === 'stroke-teach' ? (
          (() => {
            const stroke = HSK1_BASIC_STROKES[card.strokeIdx]
            return (
              <div key={card.id} className="hsk1-stage-card hsk1-focus-center">
                <span className="hsk1-step-tag" style={{ color: stroke.colorHex }}>
                  GORESAN DASAR · {card.strokeIdx + 1}/{HSK1_BASIC_STROKES.length}
                </span>
                <h2 className="hsk1-card-title" style={{ color: stroke.colorHex }}>
                  {stroke.zh} — {stroke.nameId}
                </h2>
                <BasicStrokeSvg stroke={stroke} playKey={strokePlayKey} size={146} />
                <div className="hsk1-stroke-title-row">
                  <span lang="zh-CN">{stroke.zh}</span>
                  <strong>({stroke.pinyin})</strong>
                </div>
                <div className="hsk1-hero-pinyin" style={{ color: stroke.colorHex }}>
                  {stroke.nameId} — {stroke.metaphorId}
                </div>
                <div className="hsk1-chip-row">
                  <button
                    type="button"
                    className="hsk1-mini-pill"
                    onClick={() => setStrokePlayKey((n) => n + 1)}
                  >
                    ↻ Putar Goresan
                  </button>
                  <button
                    type="button"
                    className="hsk1-reveal-chip"
                    aria-expanded={labRevealOpen}
                    onClick={() => {
                      playReveal()
                      setLabRevealOpen((v) => !v)
                    }}
                  >
                    💡 {labRevealOpen ? 'Tutup arti & contoh ▴' : 'Lihat arti & contoh huruf ▾'}
                  </button>
                </div>
                {labRevealOpen && (
                  <div className="reveal-fade-in" style={{ width: '100%', display: 'grid', gap: 10 }}>
                    <div className="hsk1-analogy-box">
                      <strong>Makna & Arah:</strong> {stroke.meaningRoleId} {stroke.directionHint}
                    </div>
                    <div className="hsk1-chip-row">
                      {stroke.examples.map((ex) => (
                        <button
                          key={ex.zh}
                          type="button"
                          className="hsk1-sound-bubble"
                          onClick={() => speakNormal(ex.zh)}
                        >
                          <strong lang="zh-CN">🔊 {ex.zh}</strong>
                          <span>
                            {ex.pinyin} · {ex.meaningId}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })()
        ) : card?.kind === 'stroke-quiz' ? (
          (() => {
            const sq = HSK1_STROKE_QUIZ[card.quizIdx]
            const targetGuide = HSK1_BASIC_STROKES.find((s) => s.id === sq.strokeId)
            return (
              <div key={card.id} className="hsk1-stage-card">
                <span className="hsk1-step-tag">
                  {card.retry ? '🔁 ULANG GORESAN' : '✍️ TEBAK ARTI & NAMA GORESAN'}
                </span>
                {targetGuide && (
                  <div className="hsk1-quiz-visual-row">
                    <BasicStrokeSvg stroke={targetGuide} size={96} />
                    <div className="hsk1-quiz-char-badge" lang="zh-CN">
                      {sq.targetZh}
                    </div>
                  </div>
                )}
                <h3 className="hsk1-quiz-prompt">{sq.promptId}</h3>
                <div className="hsk1-option-list">
                  {sq.options.map((opt, idx) => {
                    const answered = pickedOpt !== null
                    const right = answered && idx === sq.answerIndex
                    const wrong = answered && pickedOpt === idx && idx !== sq.answerIndex
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={answered}
                        className={`hsk1-option-btn${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                        onClick={() => handleQuizPick(idx, sq.answerIndex, card.id, card)}
                      >
                        <span className="hsk1-opt-zh" lang="zh-CN">
                          {opt.zh}
                        </span>
                        <span className="hsk1-opt-meta">
                          {opt.nameId}
                          {answered ? ` · ${opt.hintId}` : ''}
                        </span>
                      </button>
                    )
                  })}
                </div>
                {pickedOpt !== null && <div className="hsk1-tip-box">{sq.explainId}</div>}
              </div>
            )
          })()
        ) : null}
      </main>

      {!finished && (
        <footer className="hsk1-stage-foot">
          <button
            type="button"
            className="hsk1-btn-3d-jade"
            disabled={!canContinue}
            onClick={advanceDeck}
          >
            {stepIdx + 1 < deck.length ? 'Lanjut ›' : 'Selesaikan Quest ✓'}
          </button>
        </footer>
      )}
    </div>
  )
}

/* ============================================================================
 * 3. Hsk1SessionOverlay — 5 Bite-Sized Duolingo Quests Inside Every Unit
 * ============================================================================ */

function buildDistractorOptions(unit: Hsk1Unit, target: Hsk1Word, count = 4): Hsk1Word[] {
  const pool = unit.words.filter((w) => w.zh !== target.zh)
  const step = Math.max(1, Math.floor(pool.length / 3))
  const chosen: Hsk1Word[] = [target]
  for (let i = 0; i < pool.length && chosen.length < count; i++) {
    const candidate = pool[(i * step) % pool.length]
    if (candidate && !chosen.some((w) => w.zh === candidate.zh)) chosen.push(candidate)
  }
  const hash = (s: string) => {
    let h = 2166136261
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    return h >>> 0
  }
  return chosen
    .map((item) => ({ item, k: hash(`u${unit.unit}:${target.zh}:${item.zh}`) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.item)
}

function pickTraceTargets(words: readonly Hsk1Word[], limit = 4): Array<{ char: string; sourceWord: Hsk1Word }> {
  const result: Array<{ char: string; sourceWord: Hsk1Word }> = []
  const seen = new Set<string>()
  const pushChar = (ch: string, w: Hsk1Word) => {
    if (seen.has(ch) || !/\p{Script=Han}/u.test(ch)) return
    seen.add(ch)
    result.push({ char: ch, sourceWord: w })
  }
  for (const w of words) {
    if (result.length >= limit) break
    if (Array.from(w.zh).length === 1) pushChar(w.zh, w)
  }
  for (const w of words) {
    if (result.length >= limit) break
    for (const ch of Array.from(w.zh)) {
      if (result.length >= limit) break
      pushChar(ch, w)
    }
  }
  return result
}

type KenaliStep =
  | { kind: 'intro'; id: string; waveIdx: number; totalWaves: number; word: Hsk1Word }
  | { kind: 'check'; id: string; waveIdx: number; checkKind: 'meaning' | 'audio' | 'radical'; promptId: string; target: Hsk1Word; options: Hsk1Word[] }

type KalimatStep =
  | { kind: 'formula'; id: string }
  | { kind: 'tiles'; id: string; sentenceZh: string; sentencePinyin: string; sentenceId: string }
  | { kind: 'quiz'; id: string; qIdx: number }
  | { kind: 'dialogue'; id: string }

interface BossItem {
  id: string
  word: Hsk1Word
  mode: 'meaning' | 'audio'
  retry?: boolean
}

export function Hsk1SessionOverlay({
  unitNumber,
  initialNode = 'kenali',
  onOpenScene,
  onOpenSong,
  onOpenReflex,
  onClose,
}: {
  unitNumber: number
  initialNode?: Hsk1NodeId
  onOpenScene?: (sceneId: string) => void
  onOpenSong?: (songId: string) => void
  onOpenReflex?: () => void
  onClose: () => void
}) {
  const s = useStore()
  const champion = useChampionArt()
  const unit = useMemo(
    () => HSK1_UNITS.find((u) => u.unit === unitNumber) ?? HSK1_UNITS[0],
    [unitNumber],
  )
  const [progressState, setProgressState] = useState(readHsk1Progress)
  useEffect(() => subscribeHsk1Progress(setProgressState), [])

  const [node, setNode] = useState<Hsk1NodeId>(initialNode)
  const [stepIdx, setStepIdx] = useState(0)
  const [nodeDoneView, setNodeDoneView] = useState(false)
  const [combo, setCombo] = useState(0)
  const [bestCombo, setBestCombo] = useState(0)
  const [xpGain, setXpGain] = useState(0)
  const [pickedZh, setPickedZh] = useState<string | null>(null)
  const [selectedRadicalStory, setSelectedRadicalStory] = useState<string | null>(null)
  const [revealRadicals, setRevealRadicals] = useState(false)
  const [revealExample, setRevealExample] = useState(false)
  const [revealFormulaExamples, setRevealFormulaExamples] = useState(false)
  const [bossExampleOpen, setBossExampleOpen] = useState(false)

  // Node 2 (goresan) tracing state
  const traceTargets = useMemo(() => pickTraceTargets(unit.words, 4), [unit.words])
  const [traceDoneMap, setTraceDoneMap] = useState<Record<string, boolean>>({})

  // Node 3 (dengar + pair match) state
  const [matchLeftSel, setMatchLeftSel] = useState<string | null>(null)
  const [matchRightSel, setMatchRightSel] = useState<string | null>(null)
  const [matchedZh, setMatchedZh] = useState<string[]>([])
  const [mismatchPair, setMismatchPair] = useState(false)

  // Node 4 (kalimat) state
  const [tilePlaced, setTilePlaced] = useState<number[]>([])
  const [tileChecked, setTileChecked] = useState<'idle' | 'right' | 'wrong'>('idle')
  const [grammarPick, setGrammarPick] = useState<string | null>(null)

  // Node 5 (bos recall + FSRS-6 + recovery) state
  const [bossDeck, setBossDeck] = useState<BossItem[]>(() =>
    unit.words.map((w, idx) => ({ id: `boss-${w.zh}`, word: w, mode: idx % 2 === 0 ? 'meaning' : 'audio' })),
  )
  const [hintTier, setHintTier] = useState<0 | 1 | 2>(0)
  const [bossRatings, setBossRatings] = useState<Record<string, Rating>>({})
  const [bossForecast, setBossForecast] = useState<Array<{ zh: string; nextLabel: string }>>([])
  const [bossScorePct, setBossScorePct] = useState(0)

  useEffect(() => () => stopSpeech(), [])

  // Proactively warm unit audio clips so every tap in HSK 1 sounds instant and crystal-clear
  useEffect(() => {
    prefetchQueue(
      unit.words.slice(0, 4).map((w) => ({ text: w.zh, voice: VOICE.xiaoxiao, rate: WORD_RATE })),
    )
  }, [unit.words])

  const kenaliDeck = useMemo<KenaliStep[]>(() => {
    const orderedWords = [...unit.words]
      .map((word, index) => ({ word, index, weight: frequencyWeightOf(word.zh) }))
      .sort((a, b) => (b.weight - a.weight) || (a.index - b.index))
      .map((entry) => entry.word)
    const waves = buildVocabWaves(orderedWords, 3)
    const out: KenaliStep[] = []
    for (const wv of waves) {
      for (const word of wv.introWords) {
        out.push({ kind: 'intro', id: `in-${wv.waveIndex}-${word.zh}`, waveIdx: wv.waveIndex, totalWaves: wv.totalWaves, word })
      }
      for (const chk of wv.microChecks) {
        out.push({
          kind: 'check',
          id: chk.id,
          waveIdx: wv.waveIndex,
          checkKind: chk.kind,
          promptId: chk.promptId,
          target: chk.target,
          options: chk.options,
        })
      }
    }
    return out
  }, [unit.words])

  const dengarSteps = useMemo(() => {
    const first4 = unit.words.slice(0, 4)
    const next4 = unit.words.slice(4, 8)
    const audioTargets = [unit.words[0], unit.words[2], unit.words[4], unit.words[6], unit.words[8] ?? unit.words[1], unit.words[9] ?? unit.words[3]].filter(Boolean)
    return [
      { kind: 'match' as const, id: 'm-1', words: first4, shuffledMeanings: [...first4].sort((a, b) => a.meaningId.localeCompare(b.meaningId)) },
      { kind: 'ear' as const, id: 'e-1', target: audioTargets[0], options: buildDistractorOptions(unit, audioTargets[0], 4) },
      { kind: 'ear' as const, id: 'e-2', target: audioTargets[1], options: buildDistractorOptions(unit, audioTargets[1], 4) },
      { kind: 'match' as const, id: 'm-2', words: next4, shuffledMeanings: [...next4].sort((a, b) => a.meaningId.localeCompare(b.meaningId)) },
      { kind: 'ear' as const, id: 'e-3', target: audioTargets[4], options: buildDistractorOptions(unit, audioTargets[4], 4) },
      { kind: 'ear' as const, id: 'e-4', target: audioTargets[5], options: buildDistractorOptions(unit, audioTargets[5], 4) },
    ]
  }, [unit])

  const kalimatDeck = useMemo<KalimatStep[]>(() => {
    const out: KalimatStep[] = [{ kind: 'formula', id: 'kf' }]
    unit.grammar.examples.slice(0, 2).forEach((ex, i) => {
      out.push({ kind: 'tiles', id: `kt-${i}`, sentenceZh: ex.zh, sentencePinyin: ex.pinyin, sentenceId: ex.id })
    })
    unit.grammarQuiz.forEach((_, qi) => {
      out.push({ kind: 'quiz', id: `kq-${qi}`, qIdx: qi })
    })
    out.push({ kind: 'dialogue', id: 'kd' })
    return out
  }, [unit])

  function enterNode(targetNode: Hsk1NodeId) {
    stopSpeech()
    setNode(targetNode)
    setStepIdx(0)
    setNodeDoneView(false)
    setPickedZh(null)
    setSelectedRadicalStory(null)
    setRevealRadicals(false)
    setRevealExample(false)
    setRevealFormulaExamples(false)
    setBossExampleOpen(false)
    setMatchLeftSel(null)
    setMatchRightSel(null)
    setMatchedZh([])
    setMismatchPair(false)
    setTilePlaced([])
    setTileChecked('idle')
    setGrammarPick(null)
    setHintTier(0)
    if (targetNode === 'bos') {
      setBossDeck(
        unit.words.map((w, idx) => ({ id: `boss-${w.zh}`, word: w, mode: idx % 2 === 0 ? 'meaning' : 'audio' })),
      )
      setBossRatings({})
    }
  }

  function rewardRight(baseXp = 8) {
    const nextCombo = combo + 1
    setCombo(nextCombo)
    setBestCombo((b) => Math.max(b, nextCombo))
    setXpGain((x) => x + baseXp + (nextCombo >= 3 ? 4 : 0))
    if (nextCombo >= 2) playCombo(nextCombo)
    else playCorrect()
  }

  function registerWrong() {
    setCombo(0)
    playWrong()
  }

  const totalStepsInNode =
    node === 'kenali'
      ? kenaliDeck.length
      : node === 'goresan'
        ? traceTargets.length
        : node === 'dengar'
          ? dengarSteps.length
          : node === 'kalimat'
            ? kalimatDeck.length
            : bossDeck.length

  const progressPct = nodeDoneView ? 100 : Math.round(((stepIdx + 1) / Math.max(1, totalStepsInNode)) * 100)

  const sessionAutoSpeechText = nodeDoneView
    ? ''
    : node === 'kenali'
      ? kenaliDeck[stepIdx]?.kind === 'intro'
        ? kenaliDeck[stepIdx].word.zh
        : kenaliDeck[stepIdx]?.kind === 'check' && kenaliDeck[stepIdx].checkKind === 'audio'
          ? kenaliDeck[stepIdx].target.zh
          : ''
      : node === 'goresan'
        ? traceTargets[stepIdx]?.sourceWord.zh ?? ''
        : node === 'dengar' && dengarSteps[stepIdx]?.kind === 'ear'
          ? dengarSteps[stepIdx].target.zh
          : node === 'bos' && bossDeck[stepIdx]?.mode === 'audio'
            ? bossDeck[stepIdx].word.zh
            : ''

  const sessionAutoDialogueLines =
    !nodeDoneView && node === 'kalimat' && kalimatDeck[stepIdx]?.kind === 'dialogue'
      ? unit.dialogue.map((l) => l.zh)
      : []

  useHsk1AutoSpeak(sessionAutoSpeechText, s.prefs.soundOn)
  useHsk1AutoSpeakLines(sessionAutoDialogueLines, s.prefs.soundOn)

  function finishCurrentNode() {
    stopSpeech()
    if (node === 'kenali') {
      for (const w of unit.words) s.encounterWord(w.zh, 900 + unit.unit)
      recordHsk1NodeDone(unit.unit, 'kenali')
      s.awardXp(Math.max(15, xpGain))
      playComplete()
      setNodeDoneView(true)
      return
    }
    if (node === 'goresan') {
      recordHsk1NodeDone(unit.unit, 'goresan')
      s.awardXp(Math.max(15, xpGain))
      playComplete()
      setNodeDoneView(true)
      return
    }
    if (node === 'dengar') {
      recordHsk1NodeDone(unit.unit, 'dengar')
      s.logDrill(unit.words.length, 20)
      s.awardXp(Math.max(20, xpGain))
      playComplete()
      setNodeDoneView(true)
      return
    }
    if (node === 'kalimat') {
      recordHsk1NodeDone(unit.unit, 'kalimat')
      s.awardXp(Math.max(20, xpGain))
      playComplete()
      setNodeDoneView(true)
      return
    }

    // Node 5 ('bos') -> finalize FSRS-6 + Unit Result + Couple feed!
    const now = Date.now()
    const reviews = unit.words.map((w) => ({
      zh: w.zh,
      unit: unit.unit,
      rating: bossRatings[w.zh] ?? 'good',
    }))
    const proven = reviews
      .filter((r) => r.rating === 'good' || r.rating === 'easy')
      .map((r) => r.zh)
    const scorePct = Math.round((proven.length / Math.max(1, unit.words.length)) * 100)

    const updated = recordHsk1SrsBatch(reviews, now)
    recordHsk1UnitResult({
      unit: unit.unit,
      provenWords: proven,
      grammarCorrectCount: unit.grammarQuiz.length,
      scorePct,
    })

    s.addCards(
      900 + unit.unit,
      unit.words.map((w) => ({ zh: w.zh })),
    )
    for (const r of reviews) {
      s.recordRecall(r.zh, {
        correct: r.rating !== 'again',
        mode: 'recall',
        assisted: r.rating === 'hard',
      })
    }
    s.logDrill(unit.words.length, 30)
    s.awardXp(Math.max(30, xpGain))
    recordHistory({
      course: 'hsk1',
      kind: 'node',
      lesson: unit.unit,
      title: `HSK 1 Unit ${unit.unit}: ${unit.titleId}`,
      correct: scorePct >= 60,
      xp: scorePct,
    })

    const me = getActiveCoupleId()
    const names = getCoupleNames()
    void postCoupleEvent({
      from: me,
      kind: 'milestone',
      text: `Menuntaskan Unit ${unit.unit} (${unit.titleId}) · ${proven.length}/${unit.words.length} kata diingat murni (${scorePct}%)!`,
      names,
    })

    setBossForecast(
      unit.words.slice(0, 4).map((w) => ({
        zh: w.zh,
        nextLabel: updated.srsCards[w.zh]
          ? formatHsk1Interval(updated.srsCards[w.zh].due, now)
          : 'Besok',
      })),
    )
    setBossScorePct(scorePct)
    playComplete()
    setNodeDoneView(true)
  }

  function advanceStep() {
    stopSpeech()
    setPickedZh(null)
    setSelectedRadicalStory(null)
    setRevealRadicals(false)
    setRevealExample(false)
    setRevealFormulaExamples(false)
    setBossExampleOpen(false)
    setMatchLeftSel(null)
    setMatchRightSel(null)
    setMatchedZh([])
    setMismatchPair(false)
    setTilePlaced([])
    setTileChecked('idle')
    setGrammarPick(null)
    setHintTier(0)
    if (stepIdx + 1 < totalStepsInNode) {
      playAdvance()
      setStepIdx((i) => i + 1)
    } else {
      finishCurrentNode()
    }
  }

  // Pair-match click handler
  function handlePairPick(side: 'left' | 'right', zh: string) {
    if (matchedZh.includes(zh) || mismatchPair) return
    if (side === 'left') {
      speakNormal(zh)
      if (matchRightSel) {
        if (matchRightSel === zh) {
          setMatchedZh((prev) => [...prev, zh])
          setMatchLeftSel(null)
          setMatchRightSel(null)
          rewardRight(6)
        } else {
          setMatchLeftSel(zh)
          setMismatchPair(true)
          registerWrong()
          window.setTimeout(() => {
            setMatchLeftSel(null)
            setMatchRightSel(null)
            setMismatchPair(false)
          }, 420)
        }
      } else {
        setMatchLeftSel(zh)
      }
    } else {
      if (matchLeftSel) {
        if (matchLeftSel === zh) {
          setMatchedZh((prev) => [...prev, zh])
          setMatchLeftSel(null)
          setMatchRightSel(null)
          rewardRight(6)
        } else {
          setMatchRightSel(zh)
          setMismatchPair(true)
          registerWrong()
          window.setTimeout(() => {
            setMatchLeftSel(null)
            setMatchRightSel(null)
            setMismatchPair(false)
          }, 420)
        }
      } else {
        setMatchRightSel(zh)
      }
    }
  }

  const nextNodeIdx = HSK1_NODE_ORDER.indexOf(node) + 1
  const nextNodeId = HSK1_NODE_ORDER[nextNodeIdx]

  // Determine whether current card allows advancing
  let canAdvance = true
  if (nodeDoneView) canAdvance = true
  else if (node === 'kenali') {
    const cur = kenaliDeck[stepIdx]
    if (cur?.kind === 'check') canAdvance = pickedZh !== null
  } else if (node === 'goresan') {
    const tTarget = traceTargets[stepIdx]
    if (tTarget) canAdvance = Boolean(traceDoneMap[tTarget.char])
  } else if (node === 'dengar') {
    const dStep = dengarSteps[stepIdx]
    if (dStep?.kind === 'match') canAdvance = matchedZh.length >= dStep.words.length
    else if (dStep?.kind === 'ear') canAdvance = pickedZh !== null
  } else if (node === 'kalimat') {
    const kStep = kalimatDeck[stepIdx]
    if (kStep?.kind === 'tiles') canAdvance = tileChecked === 'right'
    else if (kStep?.kind === 'quiz') canAdvance = grammarPick !== null
  } else if (node === 'bos') {
    canAdvance = pickedZh !== null
  }

  return (
    <div
      className="hsk1-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`HSK 1 Unit ${unit.unit}`}
      onPointerDown={() => unlockSpeech()}
    >
      <header className="hsk1-session-topbar">
        <button type="button" className="hsk1-icon-close" onClick={onClose} aria-label="Tutup">
          ✕
        </button>
        <Hsk1SoundToggle soundOn={s.prefs.soundOn} onToggle={() => s.setPref('soundOn', !s.prefs.soundOn)} />
        <StudyMusic compact />
        <div className="hsk1-top-progress" aria-label={`Progres ${progressPct}%`}>
          <i style={{ width: `${progressPct}%` }} />
        </div>
        <div className="hsk1-hud-badges">
          {combo >= 2 && <span className="hsk1-combo-pill">{combo}×</span>}
          <span className="hsk1-xp-pill">+{xpGain} XP</span>
        </div>
      </header>
      <AudioNoticeInline />

      <div className="hsk1-node-bar" role="tablist">
        {HSK1_NODE_ORDER.map((nid) => {
          const meta = HSK1_NODE_META[nid]
          const isDone = (progressState.nodeDone[String(unit.unit)] ?? []).includes(nid)
          const isActive = node === nid
          return (
            <button
              key={nid}
              type="button"
              className={`hsk1-track-pill${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
              onClick={() => enterNode(nid)}
            >
              {isDone ? '✓' : meta.emoji} {meta.label}
            </button>
          )
        })}
      </div>

      <main className="hsk1-stage-body">
        {nodeDoneView ? (
          (() => {
            const unitSceneMatch =
              findScenesForWords(
                unit.words.map((w) => w.zh),
                'renita',
              )[0] ?? {
                scene: SCENES_BY_ID[unit.unit % 2 === 1 ? 'harian-kopi' : 'ngobrol-pamit'],
                matchedWords: [],
              }
            return (
              <div className="hsk1-stage-card hsk1-victory-card">
                <img className="hsk1-victory-art" src={champion.src} alt={champion.trainerTitle} />
                <div className="hsk1-kicker-jade">
                  {node === 'bos' ? `Unit ${unit.unit} Selesai` : `${HSK1_NODE_META[node].label} Selesai`}
                </div>
                <h2>{node === 'bos' ? `Skor ${bossScorePct}% · Keren, ${champion.memberName}` : 'Mulus dan lancar'}</h2>
                <p className="hsk1-victory-sub">
                  Kombo terbaik: <strong>{bestCombo}×</strong> · Total <strong>+{xpGain} XP</strong>
                </p>
                {node === 'bos' && bossForecast.length > 0 && (
                  <div className="hsk1-forecast-grid">
                    {bossForecast.map((f) => (
                      <div key={f.zh} className="hsk1-forecast-chip">
                        <strong lang="zh-CN">{f.zh}</strong>
                        <span>{f.nextLabel}</span>
                      </div>
                    ))}
                  </div>
                )}
                {(() => {
                  const knownSet = buildKnownWordSet({ mastery: s.mastery, cards: s.cards, hsk1: progressState }, 'renita')
                  const rec = recommendRealWorldInputForWords(
                    unit.words.map((w) => w.zh),
                    knownSet,
                    'renita',
                  )
                  const canOpen =
                    rec && ((rec.kind === 'scene' && Boolean(onOpenScene)) || (rec.kind === 'song' && Boolean(onOpenSong)))
                  if (canOpen && rec) {
                    return (
                      <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                        <button
                          type="button"
                          className="input-loop-rec"
                          onClick={() => {
                            if (rec.kind === 'scene') onOpenScene?.(rec.id)
                            else onOpenSong?.(rec.id)
                          }}
                        >
                          <span className="input-loop-rec-kicker">Langsung pakai di kehidupan nyata</span>
                          <span className="input-loop-rec-main">
                            <strong>{rec.title}</strong>
                            <span className={`song-comp-label is-zone-${rec.evaluation.zone}`}>
                              {rec.evaluation.zoneLabel} · {rec.subtitle}
                            </span>
                          </span>
                        </button>
                        {onOpenReflex && (
                          <button
                            type="button"
                            className="focus-link"
                            style={{ alignSelf: 'flex-start', paddingLeft: 4 }}
                            onClick={onOpenReflex}
                          >
                            Atau uji refleks spontan 60 detik →
                          </button>
                        )}
                      </div>
                    )
                  }
                  if (unitSceneMatch?.scene && onOpenScene) {
                    return (
                      <div style={{ width: '100%', textAlign: 'left', marginTop: 8 }}>
                        <SceneBridgeCard
                          scene={unitSceneMatch.scene}
                          matchedWords={unitSceneMatch.matchedWords}
                          buttonLabel="Coba di situasi nyata"
                          pinyinFirst
                          onOpenScene={onOpenScene}
                        />
                      </div>
                    )
                  }
                  return null
                })()}
                <div className="hsk1-victory-actions">
                  {nextNodeId ? (
                    <button
                      type="button"
                      className="hsk1-btn-3d-jade"
                      onClick={() => {
                        playStart()
                        enterNode(nextNodeId)
                      }}
                    >
                      Lanjut: {HSK1_NODE_META[nextNodeId].label} ›
                    </button>
                  ) : unit.unit < HSK1_UNITS.length ? (
                    <button type="button" className="hsk1-btn-3d-jade" onClick={onClose}>
                      Buka Unit {unit.unit + 1} di Peta ›
                    </button>
                  ) : null}
                  <button type="button" className="hsk1-btn-soft" onClick={onClose}>
                    Kembali ke Beranda
                  </button>
                </div>
              </div>
            )
          })()
        ) : node === 'kenali' ? (
          (() => {
            const step = kenaliDeck[stepIdx]
            if (!step) return null
            if (step.kind === 'intro') {
              const decomp = decomposeHsk1Word(step.word)
              const freqTier = frequencyTierOf(step.word.zh)
              return (
                <div key={step.id} className="hsk1-stage-card hsk1-focus-center">
                  <span className="hsk1-step-tag">
                    GELOMBANG {step.waveIdx}/{step.totalWaves} · KENALI KATA BARU
                    {freqTier === 'core500' ? ' · Inti harian' : freqTier === 'top1500' ? ' · Sering dipakai' : ''}
                  </span>
                  <div className="hsk1-hero-hanzi" lang="zh-CN">
                    {step.word.zh}
                  </div>
                  <div className="hsk1-hero-pinyin">{step.word.pinyin}</div>
                  <div className="hsk1-hero-meaning">{step.word.meaningId}</div>

                  <div className="hsk1-audio-pair">
                    <button type="button" className="hsk1-audio-btn" onClick={() => speakNormal(step.word.zh)}>
                      🔊 Dengar
                    </button>
                    <button type="button" className="hsk1-btn-soft" onClick={() => speakSlow(step.word.zh)}>
                      🐢 Pelan
                    </button>
                  </div>

                  <div className="hsk1-reveal-row">
                    <button
                      type="button"
                      className="hsk1-reveal-chip"
                      aria-expanded={revealRadicals}
                      onClick={() => {
                        playReveal()
                        setRevealRadicals((v) => !v)
                      }}
                    >
                      🧩 {revealRadicals ? 'Tutup akar aksara ▴' : 'Bongkar akar aksara ▾'}
                    </button>
                    <button
                      type="button"
                      className="hsk1-reveal-chip"
                      aria-expanded={revealExample}
                      onClick={() => {
                        playReveal()
                        setRevealExample((v) => !v)
                      }}
                    >
                      💬 {revealExample ? 'Tutup contoh ▴' : 'Contoh kalimat ▾'}
                    </button>
                  </div>

                  {revealRadicals && (
                    <div className="hsk1-puzzle-box reveal-fade-in">
                      <div className="hsk1-puzzle-title">🧩 Akar Pembentuk Aksara (tap bagian untuk cerita)</div>
                      {decomp.characters.map((ch) => (
                        <div key={ch.char} className="hsk1-puzzle-char-row">
                          <span className="hsk1-puzzle-glyph" lang="zh-CN">
                            {ch.char}
                          </span>
                          <span className="hsk1-puzzle-eq">=</span>
                          <div className="hsk1-puzzle-parts">
                            {ch.parts.map((pt, pi) => (
                              <button
                                key={`${ch.char}-${pt.glyph}-${pi}`}
                                type="button"
                                className="hsk1-part-chip"
                                onClick={() => {
                                  playReveal()
                                  setSelectedRadicalStory(`${pt.emoji} ${pt.glyph}: ${pt.meaningId} — ${ch.storyId}`)
                                }}
                              >
                                {pt.emoji} <b lang="zh-CN">{pt.glyph}</b> ({pt.meaningId})
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                      <p className="hsk1-puzzle-story">
                        {selectedRadicalStory ?? decomp.characters[0]?.storyId ?? step.word.literalTip}
                      </p>
                    </div>
                  )}

                  {revealExample && (
                    <div className="hsk1-analogy-box reveal-fade-in">
                      <div lang="zh-CN" style={{ fontWeight: 800, fontSize: 16 }}>
                        {step.word.exampleZh}
                      </div>
                      <div style={{ color: '#be185d', fontWeight: 700, fontSize: 13 }}>
                        {step.word.examplePinyin}
                      </div>
                      <div style={{ color: '#475569', fontSize: 13, marginBottom: 6 }}>{step.word.exampleId}</div>
                      <button
                        type="button"
                        className="hsk1-mini-pill"
                        onClick={() => speakNormal(step.word.exampleZh)}
                      >
                        🔊 Putar Kalimat
                      </button>
                    </div>
                  )}
                </div>
              )
            }

            // Micro-check card inside wave
            return (
              <div key={step.id} className="hsk1-stage-card">
                <span className="hsk1-step-tag">
                  ⚡ CEK CEPAT GELOMBANG {step.waveIdx} ({step.checkKind === 'audio' ? 'Dengar' : step.checkKind === 'radical' ? 'Akar Kata' : 'Arti'})
                </span>
                <h3 className="hsk1-quiz-prompt">{step.promptId}</h3>
                {step.checkKind === 'audio' && (
                  <div className="hsk1-audio-pair">
                    <button type="button" className="hsk1-audio-btn" onClick={() => speakNormal(step.target.zh)}>
                      🔊 Putar Audio
                    </button>
                    <button type="button" className="hsk1-btn-soft" onClick={() => speakSlow(step.target.zh)}>
                      🐢 Pelan
                    </button>
                  </div>
                )}
                <div className="hsk1-option-list">
                  {step.options.map((opt) => {
                    const answered = pickedZh !== null
                    const right = answered && opt.zh === step.target.zh
                    const wrong = answered && pickedZh === opt.zh && opt.zh !== step.target.zh
                    return (
                      <button
                        key={opt.zh}
                        type="button"
                        disabled={answered}
                        className={`hsk1-option-btn${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                        onClick={() => {
                          setPickedZh(opt.zh)
                          if (opt.zh === step.target.zh) rewardRight(8)
                          else registerWrong()
                        }}
                      >
                        <span className="hsk1-opt-zh" lang="zh-CN">
                          {opt.zh}
                        </span>
                        {answered && (
                          <span className="hsk1-opt-meta">
                            {opt.pinyin} · {opt.meaningId}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
                {pickedZh !== null && (
                  <div className="hsk1-tip-box">
                    <strong lang="zh-CN">{step.target.zh}</strong> ({step.target.pinyin}) = {step.target.meaningId}
                  </div>
                )}
              </div>
            )
          })()
        ) : node === 'goresan' ? (
          (() => {
            const target = traceTargets[stepIdx]
            if (!target) return null
            const decomp = decomposeHsk1Word({
              ...target.sourceWord,
              zh: target.char,
            })
            const chInfo = decomp.characters[0]
            return (
              <div key={`trace-${target.char}-${stepIdx}`} className="hsk1-stage-card hsk1-focus-center">
                <span className="hsk1-step-tag">
                  ✍️ LATIHAN URUTAN & ARTI GORESAN · {stepIdx + 1}/{traceTargets.length}
                </span>
                <div className="hsk1-trace-head-info">
                  <strong style={{ fontSize: 18 }}>
                    {target.sourceWord.zh} ({target.sourceWord.pinyin}) = {target.sourceWord.meaningId}
                  </strong>
                  <button
                    type="button"
                    className="hsk1-mini-pill"
                    onClick={() => speakNormal(target.char)}
                  >
                    🔊
                  </button>
                </div>

                {chInfo && (
                  <div className="hsk1-stroke-meaning-pills">
                    {chInfo.strokeGuides.slice(0, 4).map((sg) => (
                      <span
                        key={sg.id}
                        className="hsk1-stroke-chip"
                        style={{ borderColor: sg.colorHex, color: sg.colorHex }}
                      >
                        <strong lang="zh-CN">{sg.zh.split(' / ')[0]}</strong> {sg.nameId}
                      </span>
                    ))}
                  </div>
                )}

                <HanziTracePad
                  char={target.char}
                  onComplete={() => {
                    setTraceDoneMap((prev) => ({ ...prev, [target.char]: true }))
                    rewardRight(10)
                  }}
                  onMistake={() => setCombo(0)}
                />

                {chInfo && <div className="hsk1-tip-box">{chInfo.storyId}</div>}
              </div>
            )
          })()
        ) : node === 'dengar' ? (
          (() => {
            const dStep = dengarSteps[stepIdx]
            if (!dStep) return null
            if (dStep.kind === 'match') {
              return (
                <div key={dStep.id} className="hsk1-stage-card">
                  <span className="hsk1-step-tag">
                    🔗 PASANGKAN KATA & ARTI ({matchedZh.length}/{dStep.words.length})
                  </span>
                  <h3 className="hsk1-quiz-prompt">
                    Ketuk Hanzi di kiri (otomatis berbunyi), lalu ketuk artinya di kanan:
                  </h3>
                  <div className="hsk1-match-cols">
                    <div className="hsk1-match-col">
                      {dStep.words.map((w) => {
                        const isMatched = matchedZh.includes(w.zh)
                        const isSel = matchLeftSel === w.zh
                        return (
                          <button
                            key={w.zh}
                            type="button"
                            disabled={isMatched}
                            className={`hsk1-match-tile${isMatched ? ' is-matched' : ''}${isSel ? ' is-selected' : ''}${mismatchPair && isSel ? ' is-wrong' : ''}`}
                            onClick={() => handlePairPick('left', w.zh)}
                          >
                            <span lang="zh-CN" className="hsk1-match-zh">
                              {w.zh}
                            </span>
                            <small>🔊</small>
                          </button>
                        )
                      })}
                    </div>
                    <div className="hsk1-match-col">
                      {dStep.shuffledMeanings.map((w) => {
                        const isMatched = matchedZh.includes(w.zh)
                        const isSel = matchRightSel === w.zh
                        return (
                          <button
                            key={`m-${w.zh}`}
                            type="button"
                            disabled={isMatched}
                            className={`hsk1-match-tile${isMatched ? ' is-matched' : ''}${isSel ? ' is-selected' : ''}${mismatchPair && isSel ? ' is-wrong' : ''}`}
                            onClick={() => handlePairPick('right', w.zh)}
                          >
                            <span>{w.meaningId}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )
            }

            return (
              <div key={dStep.id} className="hsk1-stage-card">
                <span className="hsk1-step-tag">🎧 DENGAR TANPA PINYIN</span>
                <h3 className="hsk1-quiz-prompt">Putar suara kata ini lalu pilih karakter & arti yang cocok:</h3>
                <div className="hsk1-audio-pair">
                  <button type="button" className="hsk1-audio-btn" onClick={() => speakNormal(dStep.target.zh)}>
                    🔊 Putar Kata
                  </button>
                  <button type="button" className="hsk1-btn-soft" onClick={() => speakSlow(dStep.target.zh)}>
                    🐢 Pelan
                  </button>
                </div>
                <div className="hsk1-option-list">
                  {dStep.options.map((opt) => {
                    const answered = pickedZh !== null
                    const right = answered && opt.zh === dStep.target.zh
                    const wrong = answered && pickedZh === opt.zh && opt.zh !== dStep.target.zh
                    return (
                      <button
                        key={opt.zh}
                        type="button"
                        disabled={answered}
                        className={`hsk1-option-btn${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                        onClick={() => {
                          setPickedZh(opt.zh)
                          s.recordRecall(dStep.target.zh, { correct: opt.zh === dStep.target.zh, mode: 'listening' })
                          if (opt.zh === dStep.target.zh) rewardRight(8)
                          else registerWrong()
                        }}
                      >
                        <span className="hsk1-opt-zh" lang="zh-CN">
                          {opt.zh}
                        </span>
                        <span className="hsk1-opt-meta">{opt.meaningId}</span>
                      </button>
                    )
                  })}
                </div>
                {pickedZh !== null && (
                  <div className="hsk1-tip-box">
                    <strong lang="zh-CN">{dStep.target.zh}</strong> ({dStep.target.pinyin}) — {dStep.target.meaningId}
                  </div>
                )}
              </div>
            )
          })()
        ) : node === 'kalimat' ? (
          (() => {
            const kStep = kalimatDeck[stepIdx]
            if (!kStep) return null
            if (kStep.kind === 'formula') {
              return (
                <div key={kStep.id} className="hsk1-stage-card">
                  <span className="hsk1-step-tag">🧩 POLA KALIMAT UNIT {unit.unit}</span>
                  <h2 className="hsk1-card-title">{unit.grammar.titleId}</h2>
                  <div className="hsk1-formula-pill">{unit.grammar.pattern}</div>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: '#334155' }}>
                    {unit.grammar.explainId}
                  </p>
                  <button
                    type="button"
                    className="hsk1-reveal-chip"
                    style={{ alignSelf: 'flex-start' }}
                    aria-expanded={revealFormulaExamples}
                    onClick={() => {
                      playReveal()
                      setRevealFormulaExamples((v) => !v)
                    }}
                  >
                    💬 {revealFormulaExamples ? 'Tutup contoh kalimat ▴' : 'Lihat contoh kalimat ▾'}
                  </button>
                  {revealFormulaExamples && (
                    <div className="hsk1-option-list reveal-fade-in">
                      {unit.grammar.examples.slice(0, 2).map((ex, i) => (
                        <button
                          key={i}
                          type="button"
                          className="hsk1-sound-bubble"
                          onClick={() => speakNormal(ex.zh)}
                        >
                          <strong lang="zh-CN">🔊 {ex.zh}</strong>
                          <span>
                            {ex.pinyin} — {ex.id}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            }

            if (kStep.kind === 'tiles') {
              const built = buildSentenceTiles(kStep.sentenceZh, unit.words)
              const currentSentence = tilePlaced.map((idx) => built.bankTokens[idx]).join('')
              return (
                <div key={kStep.id} className="hsk1-stage-card">
                  <span className="hsk1-step-tag">🧩 SUSUN KATA JADI KALIMAT</span>
                  <div className="hsk1-hero-meaning" style={{ textAlign: 'left' }}>
                    "{kStep.sentenceId}"
                  </div>
                  <button
                    type="button"
                    className="hsk1-mini-pill"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => speakSlow(kStep.sentenceZh)}
                  >
                    🐢 Dengar Petunjuk Audio
                  </button>

                  <div className={`hsk1-tile-tray${tileChecked === 'wrong' ? ' is-wrong' : ''}`}>
                    {tilePlaced.length === 0 ? (
                      <span className="hsk1-tile-placeholder">Ketuk balok kata di bawah untuk menyusun…</span>
                    ) : (
                      tilePlaced.map((bankIdx, pos) => (
                        <button
                          key={`placed-${bankIdx}-${pos}`}
                          type="button"
                          className="hsk1-word-chip is-placed"
                          onClick={() => {
                            if (tileChecked === 'right') return
                            setTileChecked('idle')
                            setTilePlaced((prev) => prev.filter((_, p) => p !== pos))
                          }}
                        >
                          <span lang="zh-CN">{built.bankTokens[bankIdx]}</span>
                        </button>
                      ))
                    )}
                  </div>

                  <div className="hsk1-tile-bank">
                    {built.bankTokens.map((tok, bIdx) => {
                      const used = tilePlaced.includes(bIdx)
                      return (
                        <button
                          key={`bank-${tok}-${bIdx}`}
                          type="button"
                          disabled={used || tileChecked === 'right'}
                          className={`hsk1-word-chip${used ? ' is-used' : ''}`}
                          onClick={() => {
                            speakNormal(tok)
                            setTileChecked('idle')
                            setTilePlaced((prev) => [...prev, bIdx])
                          }}
                        >
                          <span lang="zh-CN">{tok}</span>
                        </button>
                      )
                    })}
                  </div>

                  {tileChecked !== 'right' && tilePlaced.length > 0 && (
                    <button
                      type="button"
                      className="hsk1-btn-soft"
                      onClick={() => {
                        if (currentSentence === built.cleanSentence) {
                          setTileChecked('right')
                          rewardRight(10)
                          void speak(kStep.sentenceZh)
                        } else {
                          setTileChecked('wrong')
                          registerWrong()
                        }
                      }}
                    >
                      Periksa Susunan ✓
                    </button>
                  )}

                  {tileChecked === 'right' && (
                    <div className="hsk1-tip-box">
                      ✓ Benar! <strong lang="zh-CN">{kStep.sentenceZh}</strong> ({kStep.sentencePinyin})
                    </div>
                  )}
                  {tileChecked === 'wrong' && (
                    <div className="hsk1-tip-box">
                      Hampir tepat! Urutan Mandarin menempatkan Subjek → Keterangan/Negasi → Kata Kerja. Ketuk balok untuk menyusun ulang.
                    </div>
                  )}
                </div>
              )
            }

            if (kStep.kind === 'quiz') {
              const q = unit.grammarQuiz[kStep.qIdx]
              return (
                <div key={kStep.id} className="hsk1-stage-card">
                  <span className="hsk1-step-tag">🎯 LENGKAPI GRAMMAR</span>
                  <h3 className="hsk1-quiz-prompt">{q.promptId}</h3>
                  <div className="hsk1-sentence-box" lang="zh-CN">
                    {q.sentence}
                  </div>
                  <div className="hsk1-option-list">
                    {q.options.map((opt) => {
                      const answered = grammarPick !== null
                      const right = answered && opt === q.answer
                      const wrong = answered && grammarPick === opt && opt !== q.answer
                      return (
                        <button
                          key={opt}
                          type="button"
                          disabled={answered}
                          className={`hsk1-option-btn${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                          onClick={() => {
                            setGrammarPick(opt)
                            if (opt === q.answer) rewardRight(8)
                            else registerWrong()
                          }}
                        >
                          {opt}
                        </button>
                      )
                    })}
                  </div>
                  {grammarPick !== null && <div className="hsk1-tip-box">{q.explainId}</div>}
                </div>
              )
            }

            return (
              <div key={kStep.id} className="hsk1-stage-card">
                <span className="hsk1-step-tag">💬 DIALOG MINI DUNIA NYATA</span>
                <div className="hsk1-dialogue-list">
                  {unit.dialogue.map((line, i) => (
                    <button
                      key={i}
                      type="button"
                      className="hsk1-dialogue-bubble"
                      onClick={() => speakNormal(line.zh)}
                    >
                      <strong className="hsk1-speaker-lbl">🔊 {line.speaker}</strong>
                      <span lang="zh-CN" className="hsk1-dialogue-zh">
                        {line.zh}
                      </span>
                      <span className="hsk1-dialogue-py">{line.pinyin}</span>
                      <span className="hsk1-dialogue-id">{line.id}</span>
                    </button>
                  ))}
                </div>
              </div>
            )
          })()
        ) : (
          // Node 5: Boss Active Recall + Graduated Hint Ladder + Mistake Loop + FSRS
          (() => {
            const bItem = bossDeck[stepIdx]
            if (!bItem) return null
            const options = buildDistractorOptions(unit, bItem.word, 4)
            const decomp = decomposeHsk1Word(bItem.word)
            const radicalClue =
              decomp.characters[0]?.parts.map((p) => `${p.emoji} ${p.meaningId}`).join(' + ') || bItem.word.literalTip
            return (
              <div key={`${bItem.id}-${stepIdx}`} className="hsk1-stage-card">
                <span className="hsk1-step-tag">
                  {bItem.retry
                    ? '🔁 RONDE PERBAIKAN · KUNCI INGATANMU'
                    : bItem.mode === 'audio'
                      ? `🏆 BOS RECALL · DENGAR (${stepIdx + 1}/${bossDeck.length})`
                      : `🏆 BOS RECALL · TANPA HINT (${stepIdx + 1}/${bossDeck.length})`}
                </span>

                {bItem.mode === 'audio' ? (
                  <>
                    <h3 className="hsk1-quiz-prompt">Dengar kata Mandarinnya, lalu pilih aksara yang tepat:</h3>
                    <div className="hsk1-audio-pair">
                      <button type="button" className="hsk1-audio-btn" onClick={() => speakNormal(bItem.word.zh)}>
                        🔊 Putar Kata
                      </button>
                      <button type="button" className="hsk1-btn-soft" onClick={() => speakSlow(bItem.word.zh)}>
                        🐢 Pelan
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p style={{ margin: 0, fontSize: 13.5, color: '#475569' }}>
                      Pilih karakter Mandarin untuk arti berikut tanpa bantuan hint agar FSRS menjadwalkannya sebagai kuat:
                    </p>
                    <div className="hsk1-hero-meaning" style={{ textAlign: 'left' }}>
                      "{bItem.word.meaningId}"
                    </div>
                  </>
                )}

                {hintTier === 0 && pickedZh === null && (
                  <button
                    type="button"
                    className="hsk1-mini-pill"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => {
                      playHint()
                      setHintTier(1)
                    }}
                  >
                    💡 Petunjuk 1: Cerita Akar Kata
                  </button>
                )}
                {hintTier >= 1 && (
                  <div className="hsk1-tip-box">
                    <strong>Akar Kata:</strong>{' '}
                    {maskHsk1Hint(`${radicalClue} — ${bItem.word.literalTip}`, bItem.word)}
                    {hintTier === 1 && pickedZh === null && (
                      <div style={{ marginTop: 6 }}>
                        <button
                          type="button"
                          className="hsk1-mini-pill"
                          onClick={() => {
                            playHint()
                            setHintTier(2)
                            void speak(bItem.word.zh)
                          }}
                        >
                          🔊 Petunjuk 2: Dengar & Pinyin
                        </button>
                      </div>
                    )}
                    {hintTier >= 2 && (
                      <div style={{ marginTop: 4, fontWeight: 800, color: '#be185d' }}>
                        Pinyin: {bItem.word.pinyin}
                      </div>
                    )}
                  </div>
                )}

                <div className="hsk1-option-list">
                  {options.map((opt) => {
                    const answered = pickedZh !== null
                    const right = answered && opt.zh === bItem.word.zh
                    const wrong = answered && pickedZh === opt.zh && opt.zh !== bItem.word.zh
                    return (
                      <button
                        key={opt.zh}
                        type="button"
                        disabled={answered}
                        className={`hsk1-option-btn${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                        onClick={() => {
                          setPickedZh(opt.zh)
                          const isRight = opt.zh === bItem.word.zh
                          if (isRight) {
                            const rating: Rating = hintTier > 0 ? 'hard' : combo >= 3 ? 'easy' : 'good'
                            if (!bItem.retry) {
                              setBossRatings((prev) => ({ ...prev, [bItem.word.zh]: rating }))
                            }
                            rewardRight(hintTier > 0 ? 5 : 10)
                          } else {
                            if (!bItem.retry) {
                              setBossRatings((prev) => ({ ...prev, [bItem.word.zh]: 'again' }))
                            }
                            registerWrong()
                            setBossDeck((prev) => [
                              ...prev,
                              { id: `${bItem.id}-rec-${prev.length}`, word: bItem.word, mode: 'meaning', retry: true },
                            ])
                          }
                        }}
                      >
                        <span className="hsk1-opt-zh" lang="zh-CN">
                          {opt.zh}
                        </span>
                        {answered && (
                          <span className="hsk1-opt-meta">
                            {opt.pinyin} · {opt.meaningId}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>

                {pickedZh !== null && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <div className="hsk1-tip-box reveal-fade-in">
                      <strong lang="zh-CN">{bItem.word.zh}</strong> ({bItem.word.pinyin}) = {bItem.word.meaningId}
                    </div>
                    <button
                      type="button"
                      className="hsk1-reveal-chip"
                      style={{ alignSelf: 'flex-start' }}
                      aria-expanded={bossExampleOpen}
                      onClick={() => {
                        playReveal()
                        setBossExampleOpen((v) => !v)
                      }}
                    >
                      📖 {bossExampleOpen ? 'Tutup contoh ▴' : 'Contoh & arti kalimat ▾'}
                    </button>
                    {bossExampleOpen && (
                      <div className="hsk1-analogy-box reveal-fade-in">
                        <div lang="zh-CN" style={{ fontWeight: 700 }}>{bItem.word.exampleZh}</div>
                        <div style={{ fontSize: 12.5, color: '#be185d', fontWeight: 700 }}>{bItem.word.examplePinyin}</div>
                        <div style={{ fontSize: 12.5, color: '#475569' }}>{bItem.word.exampleId}</div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })()
        )}
      </main>

      {!nodeDoneView && (
        <footer className="hsk1-stage-foot">
          <button
            type="button"
            className="hsk1-btn-3d-jade"
            disabled={!canAdvance}
            onClick={advanceStep}
          >
            {stepIdx + 1 < totalStepsInNode ? 'Lanjut ›' : `Selesaikan ${HSK1_NODE_META[node].label} ✓`}
          </button>
        </footer>
      )}
    </div>
  )
}

/* ============================================================================
 * 4. Hsk1RecallOverlay — FSRS-6 Spaced Repetition Due-Word Active Recall
 * ============================================================================ */

export function Hsk1RecallOverlay({
  onOpenScene,
  onOpenSong,
  onOpenReflex,
  onClose,
}: {
  onOpenScene?: (sceneId: string) => void
  onOpenSong?: (songId: string) => void
  onOpenReflex?: () => void
  onClose: () => void
}) {
  const s = useStore()
  const champion = useChampionArt()
  const [progress] = useState(readHsk1Progress)
  const initialQueue = useMemo(
    () => selectHsk1RecallQueue(progress.srsCards, progress.provenWords, ALL_HSK1_WORDS, Date.now(), 10),
    [progress.srsCards, progress.provenWords],
  )

  const [deck, setDeck] = useState<Array<{ id: string; word: Hsk1Word; kind: 'meaning' | 'cloze'; retry?: boolean }>>(
    () =>
      initialQueue.map((word, idx) => ({
        id: `rec-${word.zh}`,
        word,
        kind: idx % 2 === 1 && word.exampleZh.includes(word.zh) ? 'cloze' : 'meaning',
      })),
  )
  const [idx, setIdx] = useState(0)
  const [pickedZh, setPickedZh] = useState<string | null>(null)
  const [typedInput, setTypedInput] = useState('')
  const [activeFeedback, setActiveFeedback] = useState<{ status: 'exact' | 'almost' | 'far'; text: string } | null>(null)
  const [hintTier, setHintTier] = useState<0 | 1 | 2>(0)
  const [combo, setCombo] = useState(0)
  const [xpGain, setXpGain] = useState(0)
  const [srsCardsDraft, setSrsCardsDraft] = useState(progress.srsCards)
  const [reviews, setReviews] = useState<Record<string, Rating>>({})
  const [lastIntervalBadge, setLastIntervalBadge] = useState<string | null>(null)
  const [postExampleOpen, setPostExampleOpen] = useState(false)
  const [postMemoryOpen, setPostMemoryOpen] = useState(false)
  const [done, setDone] = useState(false)
  const speechSupported = useMemo(() => canRecognizeMandarin(), [])
  const [recSnap, setRecSnap] = useState<RecognitionSnapshot>({ status: 'idle', interim: '', error: '' })
  const recRef = useRef<ReturnType<typeof createMandarinRecognition> | null>(null)

  useEffect(
    () => () => {
      stopSpeech()
      recRef.current?.dispose()
    },
    [],
  )

  const cur = deck[idx]
  // Delay post-answer pronunciation slightly so correct/wrong chimes never overlap speech onset.
  useHsk1AutoSpeak(pickedZh !== null && !done && cur ? cur.word.zh : '', s.prefs.soundOn, WORD_RATE, 440)
  const options = useMemo(() => {
    if (!cur) return []
    const others = ALL_HSK1_WORDS.filter((w) => w.zh !== cur.word.zh)
    const start = Math.max(0, ALL_HSK1_WORDS.findIndex((w) => w.zh === cur.word.zh))
    const picks = [others[(start + 3) % others.length], others[(start + 17) % others.length], others[(start + 37) % others.length]]
    return [cur.word, ...picks].sort((a, b) => a.zh.localeCompare(b.zh))
  }, [cur])

  function commitRecallOutcome(
    selectedZh: string,
    right: boolean,
    ratingOverride?: Rating,
    feedbackNote?: { status: 'exact' | 'almost' | 'far'; text: string } | null,
  ) {
    if (!cur || pickedZh !== null) return
    setPickedZh(selectedZh)
    setActiveFeedback(feedbackNote ?? null)
    const rating: Rating = ratingOverride ?? (right ? (hintTier > 0 ? 'hard' : combo >= 3 ? 'easy' : 'good') : 'again')

    const unitOwner = HSK1_UNITS.find((u) => u.words.some((w) => w.zh === cur.word.zh))?.unit ?? 1
    const res = reviewHsk1Card(srsCardsDraft, cur.word.zh, unitOwner, rating, Date.now())
    setSrsCardsDraft(res.nextCards)
    setLastIntervalBadge(res.nextLabel)

    if (!cur.retry) {
      setReviews((prev) => ({ ...prev, [cur.word.zh]: rating }))
    }

    s.recordRecall(cur.word.zh, {
      correct: right,
      mode: 'recall',
      assisted: hintTier > 0,
    })

    if (right) {
      const nc = combo + 1
      setCombo(nc)
      setXpGain((x) => x + (hintTier > 0 ? 6 : 12))
      if (nc >= 2) playCombo(nc)
      else playCorrect()
    } else {
      setCombo(0)
      playWrong()
      setDeck((prev) => [...prev, { id: `${cur.id}-loop-${prev.length}`, word: cur.word, kind: 'meaning', retry: true }])
    }
  }

  function handleAnswer(opt: Hsk1Word) {
    if (!cur || pickedZh !== null) return
    commitRecallOutcome(opt.zh, opt.zh === cur.word.zh)
  }

  function submitGentleActive(raw: string, method: 'typed' | 'voice' = 'typed') {
    if (!cur || pickedZh !== null) return
    const clean = raw.trim()
    if (!clean) return
    const evalRes = evaluateRecallAttempt({
      input: clean,
      word: {
        zh: cur.word.zh,
        pinyin: cur.word.pinyin,
        en: cur.word.meaningId,
        id: cur.word.meaningId,
      },
      mode: 'reading',
      hintsUsed: hintTier,
      inputMethod: method,
    })
    // Beginner-friendly: toneless pinyin (score >= 75) counts as passed gently!
    const passed = evalRes.score >= 75
    const status = evalRes.zone === 'exact' ? 'exact' : passed ? 'almost' : 'far'
    const rating: Rating = evalRes.zone === 'exact' ? (hintTier > 0 ? 'hard' : 'good') : passed ? 'good' : 'again'
    commitRecallOutcome(
      passed ? cur.word.zh : clean,
      passed,
      rating,
      {
        status,
        text:
          evalRes.zone === 'exact'
            ? 'Tepat sekali.'
            : passed
              ? `Bagus · nadanya ${cur.word.pinyin}`
              : evalRes.reason,
      },
    )
  }

  function toggleVoiceRecall() {
    if (!cur || pickedZh !== null) return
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
          setTypedInput(transcript)
          submitGentleActive(transcript, 'voice')
        },
      })
    }
    recRef.current.start()
  }

  function advanceRecall() {
    stopSpeech()
    recRef.current?.stop()
    setPickedZh(null)
    setTypedInput('')
    setActiveFeedback(null)
    setHintTier(0)
    setLastIntervalBadge(null)
    setPostExampleOpen(false)
    setPostMemoryOpen(false)
    if (idx + 1 < deck.length) {
      playAdvance()
      setIdx((i) => i + 1)
      return
    }

    const batch = Object.entries(reviews).map(([zh, rating]) => ({
      zh,
      unit: HSK1_UNITS.find((u) => u.words.some((w) => w.zh === zh))?.unit ?? 1,
      rating,
    }))
    recordHsk1SrsBatch(batch, Date.now())
    s.logDrill(batch.length, 25)
    s.awardXp(Math.max(20, xpGain))
    recordHistory({
      course: 'hsk1',
      kind: 'drill',
      lesson: 0,
      title: 'HSK 1 Recall Terjadwal (FSRS-6)',
      correct: true,
      xp: Math.max(20, xpGain),
    })

    playComplete()
    setDone(true)
  }

  const pct = done ? 100 : Math.round(((idx + 1) / Math.max(1, deck.length)) * 100)
  const clozeSentence = cur ? cur.word.exampleZh.replace(cur.word.zh, ' [ ____ ] ') : ''
  const decomp = cur ? decomposeHsk1Word(cur.word) : null
  const curCard = cur ? srsCardsDraft[cur.word.zh] : undefined
  const curGrad = graduationStatus(curCard)
  const filledDots = Math.min(SAFE_STREAK_TARGET, curGrad.streak)
  const recallSceneMatch = useMemo(
    () =>
      findScenesForWords(Object.keys(reviews), 'renita')[0] ?? {
        scene: SCENES_BY_ID['harian-kopi'],
        matchedWords: [],
      },
    [reviews],
  )

  return (
    <div
      className="hsk1-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`HSK 1 Recall · ${champion.memberName}`}
      onPointerDown={() => unlockSpeech()}
    >
      <header className="hsk1-session-topbar">
        <button type="button" className="hsk1-icon-close" onClick={onClose} aria-label="Tutup">
          ✕
        </button>
        <Hsk1SoundToggle soundOn={s.prefs.soundOn} onToggle={() => s.setPref('soundOn', !s.prefs.soundOn)} />
        <StudyMusic compact />
        <div className="hsk1-top-progress">
          <i style={{ width: `${pct}%` }} />
        </div>
        <div className="hsk1-hud-badges">
          {!done && cur && (
            <span className="hsk1-xp-pill">
              {idx + 1}/{deck.length}
            </span>
          )}
        </div>
      </header>
      <AudioNoticeInline />

      <main className="hsk1-stage-body">
        {done ? (
          <div className="hsk1-stage-card hsk1-victory-card">
            <img className="hsk1-victory-art" src={champion.src} alt={champion.trainerTitle} />
            <div className="hsk1-kicker-jade">Ingatan Selesai</div>
            <h2>Ingatanmu makin kuat</h2>
            <p className="hsk1-victory-sub">
              <strong>{Object.keys(reviews).length} kata</strong> sudah dijadwalkan ulang otomatis (+{Math.max(20, xpGain)} XP).
            </p>
            {(() => {
              const knownSet = buildKnownWordSet({ mastery: s.mastery, cards: s.cards, hsk1: progress }, 'renita')
              const rec = recommendRealWorldInputForWords(
                initialQueue.map((w) => w.zh),
                knownSet,
                'renita',
              )
              const canOpen =
                rec && ((rec.kind === 'scene' && Boolean(onOpenScene)) || (rec.kind === 'song' && Boolean(onOpenSong)))
              if (canOpen && rec) {
                return (
                  <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                    <button
                      type="button"
                      className="input-loop-rec"
                      onClick={() => {
                        if (rec.kind === 'scene') onOpenScene?.(rec.id)
                        else onOpenSong?.(rec.id)
                      }}
                    >
                      <span className="input-loop-rec-kicker">Langsung pakai di kehidupan nyata</span>
                      <span className="input-loop-rec-main">
                        <strong>{rec.title}</strong>
                        <span className={`song-comp-label is-zone-${rec.evaluation.zone}`}>
                          {rec.evaluation.zoneLabel} · {rec.subtitle}
                        </span>
                      </span>
                    </button>
                    {onOpenReflex && (
                      <button
                        type="button"
                        className="focus-link"
                        style={{ alignSelf: 'flex-start', paddingLeft: 4 }}
                        onClick={onOpenReflex}
                      >
                        Atau uji refleks spontan 60 detik →
                      </button>
                    )}
                  </div>
                )
              }
              if (recallSceneMatch?.scene && onOpenScene) {
                return (
                  <div style={{ width: '100%', textAlign: 'left', marginTop: 8 }}>
                    <SceneBridgeCard
                      scene={recallSceneMatch.scene}
                      matchedWords={recallSceneMatch.matchedWords}
                      buttonLabel="Coba di situasi nyata"
                      pinyinFirst
                      onOpenScene={onOpenScene}
                    />
                  </div>
                )
              }
              return null
            })()}
            <div className="hsk1-victory-actions">
              <button type="button" className="hsk1-btn-3d-jade" onClick={onClose}>
                Selesai ›
              </button>
            </div>
          </div>
        ) : cur ? (
          <div key={`${cur.id}-${idx}`} className="hsk1-stage-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span className="hsk1-step-tag">
                {cur.retry
                  ? 'Ulangi lagi'
                  : cur.kind === 'cloze'
                    ? 'Lengkapi kalimat'
                    : 'Segarkan ingatan'}
              </span>
              <span className="calm-memory-line" style={{ margin: 0 }}>
                <span className="calm-memory-dots" aria-hidden="true">
                  {[0, 1, 2].map((d) => (
                    <i key={d} className={d < filledDots ? 'is-on' : ''} />
                  ))}
                </span>
                <span>{curGrad.isSafe ? 'Aman' : `${filledDots}/3`}</span>
              </span>
            </div>

            {cur.kind === 'cloze' ? (
              <>
                <div className="hsk1-hero-meaning" style={{ textAlign: 'left' }}>
                  Lengkapi kata yang hilang
                </div>
                <div className="hsk1-sentence-box" lang="zh-CN">
                  {clozeSentence}
                </div>
                <button
                  type="button"
                  className="hsk1-mini-pill"
                  style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  onClick={() => speakSlow(cur.word.exampleZh)}
                >
                  <VolumeIcon size={14} />
                  <span>Dengar kalimat</span>
                </button>
              </>
            ) : (
              <div className="hsk1-hero-meaning" style={{ textAlign: 'left' }}>
                {cur.word.meaningId}
              </div>
            )}

            {pickedZh === null && (
              <form
                className="hsk1-gentle-input-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  submitGentleActive(typedInput, 'typed')
                }}
              >
                <input
                  type="text"
                  value={typedInput}
                  onChange={(e) => setTypedInput(e.target.value)}
                  placeholder="Ketik pinyin (tanpa nada) atau pilih"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
                {speechSupported && (
                  <button
                    type="button"
                    className={`hsk1-gentle-icon-btn${recSnap.status === 'listening' ? ' is-listening' : ''}`}
                    aria-label="Ucapkan Mandarin"
                    onClick={toggleVoiceRecall}
                  >
                    <MicIcon size={17} />
                  </button>
                )}
                <button
                  type="submit"
                  className="hsk1-gentle-check-btn"
                  disabled={!typedInput.trim()}
                  aria-label="Cek jawaban"
                >
                  <CheckIcon size={17} />
                </button>
              </form>
            )}

            {hintTier === 0 && pickedZh === null && (
              <button
                type="button"
                className="scene-text-link"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => {
                  playHint()
                  setHintTier(1)
                }}
              >
                Petunjuk: akar kata
              </button>
            )}
            {hintTier >= 1 && (
              <div className="hsk1-tip-box">
                <strong>Akar kata:</strong>{' '}
                {maskHsk1Hint(
                  `${decomp?.characters[0]?.parts.map((p) => p.meaningId).join(' + ') ?? ''} — ${cur.word.literalTip}`,
                  cur.word,
                )}
                {hintTier === 1 && pickedZh === null && (
                  <div style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="scene-text-link"
                      onClick={() => {
                        playHint()
                        setHintTier(2)
                        void speak(cur.word.zh)
                      }}
                    >
                      Dengar & lihat pinyin
                    </button>
                  </div>
                )}
                {hintTier >= 2 && (
                  <div style={{ marginTop: 4, fontWeight: 700, color: '#be185d' }}>Pinyin: {cur.word.pinyin}</div>
                )}
              </div>
            )}

            <div className="hsk1-option-list">
              {options.map((opt) => {
                const answered = pickedZh !== null
                const right = answered && opt.zh === cur.word.zh
                const wrong = answered && pickedZh === opt.zh && opt.zh !== cur.word.zh
                return (
                  <button
                    key={opt.zh}
                    type="button"
                    disabled={answered}
                    className={`hsk1-option-btn${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                    onClick={() => handleAnswer(opt)}
                  >
                    <span className="hsk1-opt-zh" lang="zh-CN">
                      {opt.zh}
                    </span>
                    {answered && (
                      <span className="hsk1-opt-meta">
                        {opt.pinyin} · {opt.meaningId}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>

            {pickedZh !== null && (
              <div style={{ display: 'grid', gap: 10 }}>
                {activeFeedback && (
                  <p className="calm-prox-note" data-zone={activeFeedback.status} role="status">
                    {activeFeedback.text}
                  </p>
                )}
                <div className="hsk1-tip-box reveal-fade-in" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <span>
                    <strong lang="zh-CN">{cur.word.zh}</strong> · {cur.word.pinyin} — {cur.word.meaningId}
                  </span>
                  <button
                    type="button"
                    className="hsk1-mini-pill"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    onClick={() => speakNormal(cur.word.zh)}
                  >
                    <VolumeIcon size={14} />
                    <span>Dengar</span>
                  </button>
                </div>
                <p className="calm-memory-line" style={{ margin: 0 }}>
                  <span className="calm-memory-dots" aria-hidden="true">
                    {[0, 1, 2].map((d) => (
                      <i key={d} className={d < filledDots ? 'is-on' : ''} />
                    ))}
                  </span>
                  <span>
                    {curGrad.isSafe ? 'Aman di ingatan' : `${filledDots}/${SAFE_STREAK_TARGET} menuju Aman`}
                    {lastIntervalBadge ? ` · ulang ${lastIntervalBadge}` : ''}
                  </span>
                </p>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="scene-text-link"
                    aria-expanded={postExampleOpen}
                    onClick={() => {
                      playReveal()
                      setPostExampleOpen((v) => !v)
                    }}
                  >
                    {postExampleOpen ? 'Tutup contoh' : 'Contoh kalimat'}
                  </button>
                  <button
                    type="button"
                    className="scene-text-link"
                    aria-expanded={postMemoryOpen}
                    onClick={() => {
                      playReveal()
                      setPostMemoryOpen((v) => !v)
                    }}
                  >
                    {postMemoryOpen ? 'Tutup akar kata' : 'Akar kata'}
                  </button>
                </div>
                {postExampleOpen && (
                  <div className="hsk1-analogy-box reveal-fade-in">
                    <div lang="zh-CN" style={{ fontWeight: 700 }}>{cur.word.exampleZh}</div>
                    <div style={{ fontSize: 12.5, color: '#be185d', fontWeight: 700 }}>{cur.word.examplePinyin}</div>
                    <div style={{ fontSize: 12.5, color: '#475569' }}>{cur.word.exampleId}</div>
                  </div>
                )}
                {postMemoryOpen && (
                  <div className="hsk1-analogy-box reveal-fade-in">
                    <div>
                      <strong>Akar aksara:</strong>{' '}
                      {decomp?.characters[0]?.parts.map((p) => p.meaningId).join(' + ') || cur.word.literalTip}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="hsk1-stage-card hsk1-victory-card">
            <img className="hsk1-victory-art" src={champion.src} alt={champion.trainerTitle} />
            <div className="hsk1-kicker-jade">Belum ada kartu jatuh tempo</div>
            <h2>Semua kosakata aman tersimpan</h2>
            <p className="hsk1-victory-sub">
              Selesaikan minimal 1 unit di peta HSK 1 agar jadwal ulasan ingatanmu mulai berjalan.
            </p>
            <div className="hsk1-victory-actions">
              <button type="button" className="hsk1-btn-3d-jade" onClick={onClose}>
                Kembali ke Peta Belajar ›
              </button>
            </div>
          </div>
        )}
      </main>

      {!done && (
        <footer className="hsk1-stage-foot">
          <button
            type="button"
            className="hsk1-btn-3d-jade"
            disabled={pickedZh === null}
            onClick={advanceRecall}
          >
            {idx + 1 < deck.length ? 'Lanjut' : 'Selesai'}
          </button>
        </footer>
      )}
    </div>
  )
}
