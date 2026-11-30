import { StudyMusic } from '../components/StudyMusic'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { HearButton, useAutoSpeak } from '../components/Hear'
import { ListenCue } from '../components/ListenCue'
import { BoltIcon, CheckIcon, CloseIcon, MicIcon, VolumeIcon } from '../components/Icons'
import { AudioNoticeInline } from '../components/AudioStatus'
import {
  bilingualMeanings,
  blankedExample,
  corpusPeers,
  enrichVocab,
  exampleFor,
  isCoreBookVocab,
  lessonOf,
  lookup,
  vocabIndex,
} from '../lib/content'
import { getLang, t } from '../lib/i18n'
import { isComfortable, wordState } from '../lib/learningEngine'
import { matchesHanzi } from '../lib/mastery'
import { buildRecallPromptContext } from '../lib/recallContext'
import {
  getLearnerGraphSnapshot,
  priorityScore,
  skippedWordsForRecall,
} from '../lib/learnerGraph'
import {
  canRecognizeMandarin,
  createMandarinRecognition,
  type RecognitionSnapshot,
} from '../lib/recognition'
import {
  appendEndOfSessionCard,
  evaluateRecallAttempt,
  insertRequeueCard,
  type ProximityResult,
} from '../lib/recallProximity'
import {
  consecutiveStreakOf,
  DAY,
  dueCards,
  graduationStatus,
  newCard,
  recallChance,
  SAFE_STREAK_TARGET,
  schedule,
  whenText,
  type Card,
  type Rating,
  type Skill,
} from '../lib/srs'
import { BOOK_STYLE, bookOf, prioritizeRecallQueue } from '../lib/recallPlan'
import { buildKnownWordSet, recommendRealWorldInputForWords } from '../lib/comprehensibleInput'
import { useCoupleProfile } from '../lib/coupleProfile'
import { readHsk1Progress } from '../lib/hsk1'
import { findSceneForWord } from '../data/scenes/index.ts'
import { evaluateSceneResponse } from '../lib/scenes'
import '../styles/songs.css'
import { prefetchQueue, speak, stopSpeech } from '../lib/speech'
import { bundledDictionaryEntry } from '../lib/dictionary'
import { playCombo, playComplete, playCorrect, playHint, playRate, playReveal, playWrong } from '../lib/sfx'
import { useStagedReveal } from '../components/useStagedReveal'
import { DAILY_GOAL, useStore } from '../store/store'
import '../styles/recall-focus.css'
import '../styles/scenes.css'
import { Fireworks } from '../components/Fireworks'
import { Flame } from '../components/Flame'
import { GoalRing } from '../components/TodayHud'

const WritingRecall = lazy(() =>
  import('../components/WritingRecall').then((m) => ({ default: m.WritingRecall })),
)

const MEMORY_STEPS = [t('New'), t('1 day'), t('7 days'), t('1 month')]
const ANSWER_STAGES = [0, 420, 820] as const
const MANUAL_RATINGS: readonly { rating: Rating; label: string }[] = [
  { rating: 'again', label: 'Ulang' },
  { rating: 'hard', label: 'Sulit' },
  { rating: 'good', label: 'Bagus' },
  { rating: 'easy', label: 'Mudah' },
]

function memoryStage(card: Card | undefined): number {
  if (!card || !card.reps || card.lastReview === undefined) return 0
  const days = (card.due - card.lastReview) / DAY
  return days >= 28 ? 3 : days >= 6 ? 2 : 1
}

function calmStatusLabel(zone: ProximityResult['zone'] | undefined): string {
  if (zone === 'exact') return 'Tepat'
  if (zone === 'almost') return 'Dikit lagi'
  return 'Coba lagi'
}

const usable = (zh: string) => {
  const entry = lookup(zh)
  return !!(entry?.en?.trim() && entry.pinyin?.trim())
}
const QUEUE_SIZE = 12
const LOOKUP_POOL = 30
const MAX_REQUEUE_PER_WORD = 2

type Verdict = 'correct' | 'helped' | 'wrong' | 'unknown' | 'self'

interface SessionStats {
  newlySafe: number
  almostCount: number
  requeuedSuccess: number
  totalScore: number
  gradedCount: number
}

/** Select default or placement Active Recall candidates strictly from core curriculum vocabulary. */
export function selectRecallCandidates({
  words,
  placement = false,
  cardList,
  cards,
  learningTrail,
  graph,
  isWordComfortable,
}: {
  words?: string[]
  placement?: boolean
  cardList: Card[]
  cards: Record<string, Card>
  learningTrail: string[]
  graph: ReturnType<typeof getLearnerGraphSnapshot>
  isWordComfortable: (zh: string) => boolean
}): string[] {
  if (words?.length) return [...new Set(words)].slice(0, LOOKUP_POOL)
  if (placement) {
    const coreTrail = learningTrail.filter(isCoreBookVocab)
    const base = coreTrail.length
      ? coreTrail.filter((zh) => !cards[zh]?.baseline && !isWordComfortable(zh))
      : vocabIndex.map((w) => w.zh).filter(isCoreBookVocab).slice(0, QUEUE_SIZE)
    return prioritizeRecallQueue(base, { cards, graph }).slice(0, LOOKUP_POOL)
  }
  const dueList = dueCards(cardList)
    .map((c) => c.zh)
    .filter(isCoreBookVocab)
  const skippedList = skippedWordsForRecall(graph).filter((w) => isCoreBookVocab(w) && !isWordComfortable(w))
  const weakGraphWords = Object.values(graph.nodes)
    .filter(
      (n) =>
        n.kind === 'word' &&
        isCoreBookVocab(n.label) &&
        priorityScore(graph, n.label) >= 1.5 &&
        !isWordComfortable(n.label),
    )
    .map((n) => n.label)
  const combined = [...new Set([...dueList, ...skippedList, ...weakGraphWords])]
  return prioritizeRecallQueue(combined, { cards, graph }).slice(0, LOOKUP_POOL)
}

export function ReviewFlow({
  words,
  title,
  onClose,
  onOpenScene,
  onOpenSong,
  placement = false,
  initialMode,
}: {
  words?: string[]
  title?: string
  onClose: () => void
  onOpenScene?: (sceneId: string) => void
  onOpenSong?: (songId: string) => void
  placement?: boolean
  initialMode?: 'reflex'
}) {
  const store = useStore()
  const { activeId } = useCoupleProfile()
  const graph = store.learnerGraph ?? getLearnerGraphSnapshot()
  const candidates = useMemo(
    () =>
      selectRecallCandidates({
        words,
        placement,
        cardList: store.cardList,
        cards: store.cards,
        learningTrail: store.learningTrail,
        graph,
        isWordComfortable: (zh) => isComfortable(store, zh),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const [queue, setQueue] = useState<string[] | null>(() =>
    candidates.every(usable) ? candidates.slice(0, QUEUE_SIZE) : null,
  )
  useEffect(() => {
    if (queue) return
    let live = true
    const missing = candidates.filter((zh) => !usable(zh))
    void Promise.race([
      Promise.allSettled(missing.map((zh) => bundledDictionaryEntry(zh))),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]).then(() => {
      if (live) setQueue(candidates.filter(usable).slice(0, QUEUE_SIZE))
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const list = queue ?? []
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState('')
  const [tried, setTried] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [shownAt, setShownAt] = useState(0)
  const [ratingReady, setRatingReady] = useState(false)
  const [completed, setCompleted] = useState(0)
  const [undo, setUndo] = useState<{ id: string; index: number } | null>(null)
  const committed = useRef(false)
  const cardStartedAt = useRef<number>(Date.now())
  const [responseMs, setResponseMs] = useState<number>(0)
  const [attemptId, setAttemptId] = useState(() => crypto.randomUUID())

  // Default ALWAYS Active Recall Terukur (false); user may toggle quick self-report mode if walking
  const [quickSelfMode, setQuickSelfMode] = useState(false)
  const [skillOverride, setSkillOverride] = useState<Skill | null>(null)
  const [reflexMode, setReflexMode] = useState(initialMode === 'reflex')
  const [reflexLeftMs, setReflexLeftMs] = useState(5000)
  const [helped, setHelped] = useState(false)
  const [gaveUp, setGaveUp] = useState(false)
  const [hint, setHint] = useState(0)
  const [combo, setCombo] = useState(0)
  const [openExample, setOpenExample] = useState(false)
  const [openManual, setOpenManual] = useState(false)
  const [proximity, setProximity] = useState<ProximityResult | null>(null)
  const [optEndRequeue, setOptEndRequeue] = useState(false)
  const [quickFixText, setQuickFixText] = useState('')
  const [quickFixed, setQuickFixed] = useState(false)

  // Track re-queues & session stats
  const requeueCountsRef = useRef<Record<string, number>>({})
  const requeuedWordsRef = useRef<Set<string>>(new Set())
  const [stats, setStats] = useState<SessionStats>({
    newlySafe: 0,
    almostCount: 0,
    requeuedSuccess: 0,
    totalScore: 0,
    gradedCount: 0,
  })

  // Voice recognition state
  const speechSupported = useMemo(() => canRecognizeMandarin(), [])
  const [recSnap, setRecSnap] = useState<RecognitionSnapshot>({ status: 'idle', interim: '', error: '' })
  const recControllerRef = useRef<ReturnType<typeof createMandarinRecognition> | null>(null)
  const answerInputRef = useRef<HTMLInputElement>(null)

  const zh = list[index]
  const linkedScene = zh ? findSceneForWord(zh) : null
  const reflexCue = linkedScene?.roleplay[0] ?? null
  const isReflexActive = reflexMode && Boolean(reflexCue)
  const rawWord = zh ? lookup(zh) : undefined
  const baseSkill: Skill = placement ? 'recall' : (store.cards[zh]?.skill ?? 'recall')
  const skill: Skill = skillOverride ?? (baseSkill === 'speaking' ? 'reading' : baseSkill)
  const activeEvalMode = skill === 'reading' || skill === 'listening' || skill === 'writing' ? skill : 'recall'

  const card = zh ? (wordState(store, zh).skills[skill] ?? newCard(zh, lessonOf(zh) ?? 0)) : undefined
  const gradStatus = graduationStatus(card)
  const example = zh ? exampleFor(zh) : null
  const stage = memoryStage(card)
  const { book, unit } = bookOf(store.cards[zh]?.lesson ?? card?.lesson)
  const word = rawWord ? enrichVocab(rawWord, lessonOf(zh) ?? unit) : undefined
  const bilingual = useMemo(() => (zh ? bilingualMeanings(zh) : { id: '', en: '' }), [zh])
  const peers = useMemo(() => corpusPeers(), [])
  const style = skill === 'recall' ? BOOK_STYLE[book] : 'meaning'
  const hideMeaning = skill === 'listening' || style === 'dictation'
  const rawBlank = zh && skill !== 'reading' && !hideMeaning ? blankedExample(zh, lessonOf(zh) ?? unit) : null
  const ctx =
    word && skill !== 'reading'
      ? buildRecallPromptContext({ word, blanked: rawBlank, peers, hideMeaning })
      : null
  const safeMeaning = ctx
    ? ctx.otherMeanings
      ? `${ctx.coreMeaning}; ${ctx.otherMeanings}`
      : ctx.coreMeaning
    : (word?.en ?? '')

  const hintSteps =
    skill === 'reading'
      ? (['pinyin', 'example'] as const)
      : style === 'dictation' || skill === 'listening'
        ? (['meaning', 'first'] as const)
        : (['pinyin', 'first'] as const)

  const answerReveal = useStagedReveal(ANSWER_STAGES, `${index}:${zh}`, revealed, true)
  const now = shownAt || Date.now()
  const chance = recallChance(card, now)

  const effectiveRating: Rating = proximity?.recommendedRating ?? 'good'
  const effectiveDelayDays = proximity?.recommendedDelayDays
  const effectiveAssisted = helped || gaveUp || (proximity ? proximity.zone === 'almost' || proximity.zone === 'partial' : false)
  const placementPass = placement && !effectiveAssisted && proximity?.zone === 'exact'

  const recommendedPreview = card
    ? schedule(card, effectiveRating, now, placementPass, effectiveDelayDays, {
        assisted: effectiveAssisted,
        proximity: proximity?.zone,
        score: proximity?.score,
        responseMs,
      })
    : null

  const manualPreviews = useMemo(() => {
    if (!card) return {} as Record<Rating, Card>
    return {
      again: schedule(card, 'again', now, false, undefined, { assisted: true, proximity: 'far', score: 0, responseMs }),
      hard: schedule(card, 'hard', now, false, undefined, { assisted: true, proximity: 'almost', score: 75, responseMs }),
      good: schedule(card, 'good', now, placement, undefined, { assisted: false, proximity: 'exact', score: 95, responseMs }),
      easy: schedule(card, 'easy', now, placement, undefined, { assisted: false, proximity: 'exact', score: 100, responseMs }),
    }
  }, [card, now, placement, responseMs])

  const verdict: Verdict = quickSelfMode
    ? 'self'
    : !proximity
      ? 'self'
      : proximity.zone === 'exact'
        ? 'correct'
        : proximity.zone === 'far'
          ? gaveUp
            ? 'unknown'
            : 'wrong'
          : 'helped'

  // Delay post-answer auto-play cleanly (440ms) so UI feedback SFX never collides with Mandarin speech onset.
  useAutoSpeak(revealed && !hideMeaning && zh ? zh : '', undefined, undefined, 440)

  const bookLabel =
    book === 'kerja'
      ? `Kerja · ${t('Chapter {n}', { n: unit })}`
      : book === 'jiaocheng'
        ? `汉语教程 · ${t('Lesson {n}', { n: unit })}`
        : (lessonOf(zh) ?? unit)
          ? t('Lesson {n}', { n: lessonOf(zh) ?? unit })
          : ''

  // Reset per-card state cleanly
  useEffect(() => {
    stopSpeech()
    recControllerRef.current?.dispose()
    recControllerRef.current = null
    setRecSnap({ status: 'idle', interim: '', error: '' })
    setSkillOverride(null)
    setHelped(false)
    setGaveUp(false)
    setHint(0)
    setOpenExample(false)
    setOpenManual(false)
    setProximity(null)
    setOptEndRequeue(false)
    setQuickFixText('')
    setQuickFixed(false)
    setAnswer('')
    setTried('')
    setRevealed(false)
    setShownAt(0)
    setRatingReady(false)
    setResponseMs(0)
    cardStartedAt.current = Date.now()
    committed.current = false
    setAttemptId(crypto.randomUUID())
    // Proactively prefetch the next 3 upcoming recall words so audio plays instantaneously
    const upcomingWords = list.slice(index + 1, index + 4).filter(Boolean)
    if (upcomingWords.length > 0) prefetchQueue(upcomingWords)
    return () => {
      stopSpeech()
      recControllerRef.current?.dispose()
      recControllerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, queue?.length ? list[index] : ''])

  useEffect(() => {
    if (!revealed) return
    const timer = setTimeout(() => setRatingReady(true), 220)
    return () => clearTimeout(timer)
  }, [revealed])

  // Play partner trigger & run soft 5s countdown in `Refleks Situasi` mode
  useEffect(() => {
    if (!isReflexActive || !reflexCue || revealed) return
    setReflexLeftMs(5000)
    const started = Date.now()
    void speak(reflexCue.partnerZh, { voice: 'zh-CN-YunxiNeural', rate: 0, key: `rev-reflex-${reflexCue.id}` })
    const timer = window.setInterval(() => {
      const left = Math.max(0, 5000 - (Date.now() - started))
      setReflexLeftMs(left)
    }, 100)
    return () => window.clearInterval(timer)
  }, [isReflexActive, reflexCue, revealed, index])

  function finishWithProximity(result: ProximityResult, typedText: string, elapsedMs: number) {
    setTried(typedText)
    setResponseMs(elapsedMs)
    setProximity(result)
    if (result.nearSynonym && zh) {
      store.recordNearSynonymConfusion(zh, result.nearSynonym.typedZh)
    }
    if (result.zone === 'exact') {
      const nextCombo = combo + 1
      setCombo(nextCombo)
      if (nextCombo >= 2) playCombo(nextCombo)
      else playCorrect()
    } else if (result.zone === 'almost') {
      playHint()
    } else {
      setCombo(0)
      playWrong()
    }
    setRevealed(true)
    setShownAt(Date.now())
    setRatingReady(false)
  }

  function submitAnswer(rawInput: string, method: 'typed' | 'voice' = 'typed') {
    if (revealed || !zh || !word) return
    const clean = rawInput.trim()
    if (!clean) return
    recControllerRef.current?.stop()
    const elapsedMs = Math.max(200, Date.now() - cardStartedAt.current)
    const wordResult = evaluateRecallAttempt({
      input: clean,
      word: {
        zh: word.zh,
        pinyin: word.pinyin,
        en: bilingual.en || word.en,
        id: bilingual.id || word.en,
        pos: word.pos,
        when: word.when,
        usage: word.usage,
      },
      mode: activeEvalMode,
      hintsUsed: hint,
      gaveUp: false,
      responseMs: elapsedMs,
      priorConsecutiveCorrect: gradStatus.streak,
      peers,
      inputMethod: method,
    })

    let result = wordResult
    if (isReflexActive && reflexCue) {
      const sceneEval = evaluateSceneResponse(clean, reflexCue)
      if (sceneEval.score > wordResult.score) {
        const fastExact = sceneEval.zone === 'exact' && elapsedMs <= 5000 && hint === 0
        const recommendedRating: Rating =
          sceneEval.zone === 'far'
            ? 'again'
            : sceneEval.zone === 'partial'
              ? 'hard'
              : fastExact && gradStatus.streak >= 2
                ? 'easy'
                : fastExact
                  ? 'good'
                  : 'hard'
        result = {
          score: sceneEval.score,
          zone: sceneEval.zone,
          badge:
            sceneEval.zone === 'exact'
              ? '🟢 Refleks Tepat!'
              : sceneEval.zone === 'almost'
                ? '🟡 Dikit lagi'
                : sceneEval.zone === 'partial'
                  ? '🟠 Setengah jalan'
                  : '🔴 Belum refleks',
          reason: sceneEval.reason,
          recommendedRating,
          recommendedDelayDays: sceneEval.zone === 'partial' ? 1 : undefined,
          shouldRequeue: sceneEval.zone === 'far',
          offerEndRequeue: sceneEval.zone === 'partial',
          canQuickFix: sceneEval.zone === 'almost',
          matchedBy: sceneEval.matchedBy === 'pinyin' ? 'pinyin' : 'hanzi',
        }
      }
    }
    finishWithProximity(result, clean, elapsedMs)
  }

  function toggleMic() {
    if (revealed || !zh) return
    if (recSnap.status === 'listening' || recSnap.status === 'starting') {
      recControllerRef.current?.stop()
      return
    }
    stopSpeech()
    recControllerRef.current?.dispose()
    const ctrl = createMandarinRecognition({
      language: getLang(),
      onState: (snap) => setRecSnap(snap),
      onFinal: (transcript) => {
        const clean = transcript.trim()
        if (!clean) return
        setAnswer(clean)
        submitAnswer(clean, 'voice')
      },
    })
    recControllerRef.current = ctrl
    ctrl.start()
  }

  function dontKnow() {
    if (revealed || !zh || !word) return
    recControllerRef.current?.cancel()
    setGaveUp(true)
    const elapsedMs = Math.max(200, Date.now() - cardStartedAt.current)
    const result = evaluateRecallAttempt({
      input: '',
      word: {
        zh: word.zh,
        pinyin: word.pinyin,
        en: bilingual.en || word.en,
        id: bilingual.id || word.en,
      },
      mode: activeEvalMode,
      hintsUsed: hint,
      gaveUp: true,
      responseMs: elapsedMs,
      priorConsecutiveCorrect: gradStatus.streak,
      peers,
    })
    setResponseMs(elapsedMs)
    setProximity(result)
    setCombo(0)
    playReveal()
    setRevealed(true)
    setShownAt(Date.now())
    setRatingReady(false)
  }

  function nextHint() {
    if (revealed) return
    setHelped(true)
    if (hint >= hintSteps.length) {
      dontKnow()
      return
    }
    playHint()
    setHint((v) => v + 1)
  }

  function handleQuickFixSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!zh || !word || !quickFixText.trim()) return
    const fixEval = evaluateRecallAttempt({
      input: quickFixText.trim(),
      word: {
        zh: word.zh,
        pinyin: word.pinyin,
        en: bilingual.en || word.en,
        id: bilingual.id || word.en,
      },
      mode: activeEvalMode,
      hintsUsed: 0,
      peers,
    })
    if (fixEval.zone === 'exact' || matchesHanzi(quickFixText, zh)) {
      playCorrect()
      setQuickFixed(true)
    } else {
      playWrong()
    }
  }

  function commitRating(rating: Rating, delayDays?: number, manualOverride = false) {
    if (!ratingReady || committed.current || !zh) return
    committed.current = true

    const zone = manualOverride
      ? rating === 'again'
        ? 'far'
        : rating === 'hard'
          ? 'almost'
          : 'exact'
      : (proximity?.zone ?? (rating === 'again' ? 'far' : 'exact'))
    const score = manualOverride
      ? rating === 'again'
        ? 0
        : rating === 'hard'
          ? 75
          : 100
      : (proximity?.score ?? 100)
    const assisted = manualOverride
      ? rating === 'again' || rating === 'hard'
      : effectiveAssisted
    const evidence = quickSelfMode
      ? 'self-report'
      : placementPass && !manualOverride
        ? 'placement'
        : 'checked'

    const priorStreak = consecutiveStreakOf(card)
    const previewCard = card
      ? schedule(card, rating, now, evidence === 'placement' && !assisted, delayDays, {
          assisted,
          proximity: zone,
          score,
          responseMs,
        })
      : null
    const nextStreak = consecutiveStreakOf(previewCard ?? undefined)

    const id = store.reviewWord(zh, rating, {
      skill,
      evidence,
      assisted,
      eventId: attemptId,
      at: now,
      delayDays,
      proximity: zone,
      score,
      responseMs,
    })
    if (!id) {
      committed.current = false
      return
    }

    // Update session metrics
    setStats((prev) => ({
      newlySafe: prev.newlySafe + (priorStreak < SAFE_STREAK_TARGET && nextStreak >= SAFE_STREAK_TARGET ? 1 : 0),
      almostCount: prev.almostCount + (zone === 'almost' ? 1 : 0),
      requeuedSuccess:
        prev.requeuedSuccess + (requeuedWordsRef.current.has(zh) && (zone === 'exact' || zone === 'almost') ? 1 : 0),
      totalScore: prev.totalScore + score,
      gradedCount: prev.gradedCount + 1,
    }))

    // In-session re-queue: automatic 2–3 cards ahead for `far` (bounded), or end-of-session for opt-in `partial`
    if (queue) {
      const count = requeueCountsRef.current[zh] ?? 0
      if (zone === 'far' && count < MAX_REQUEUE_PER_WORD) {
        requeueCountsRef.current[zh] = count + 1
        requeuedWordsRef.current.add(zh)
        setQueue((prev) => (prev ? insertRequeueCard(prev, index, zh, 2) : prev))
      } else if (optEndRequeue && count < MAX_REQUEUE_PER_WORD) {
        requeueCountsRef.current[zh] = count + 1
        requeuedWordsRef.current.add(zh)
        setQueue((prev) => (prev ? appendEndOfSessionCard(prev, zh) : prev))
      }
    }

    stopSpeech()
    playRate()
    setUndo({ id, index })
    setCompleted((n) => n + 1)
    setIndex((n) => n + 1)
  }

  function undoLast() {
    if (!undo) return
    if (!store.undoReview(undo.id)) return
    setIndex(undo.index)
    setCompleted((n) => Math.max(0, n - 1))
    setUndo(null)
  }

  const loading = queue === null
  const empty = !loading && list.length === 0
  const done = !loading && index >= list.length
  const first = zh ? Array.from(zh) : []
  const headerTitle = placement
    ? getLang() === 'id'
      ? 'Penempatan'
      : 'Placement'
    : (title ?? (getLang() === 'id' ? 'Ingatan' : 'Recall'))

  const promptLabel = isReflexActive
    ? `Refleks Situasi · ${(reflexLeftMs / 1000).toFixed(1)} dtk`
    : skill === 'reading'
      ? 'Tulis arti atau pinyin'
      : hideMeaning
        ? 'Dengar lalu jawab'
        : 'Tulis Hanzi-nya'

  const willAutoRequeue =
    Boolean(proximity?.shouldRequeue) && zh ? (requeueCountsRef.current[zh] ?? 0) < MAX_REQUEUE_PER_WORD : false

  const nextStreakPreview = consecutiveStreakOf(recommendedPreview ?? undefined)
  const primaryDisplayMeaning = getLang() === 'id' ? bilingual.id || word?.en || '' : bilingual.en || word?.en || ''
  const secondaryDisplayMeaning =
    getLang() === 'id'
      ? bilingual.en && bilingual.en.toLowerCase() !== primaryDisplayMeaning.toLowerCase()
        ? bilingual.en
        : ''
      : bilingual.id && bilingual.id.toLowerCase() !== primaryDisplayMeaning.toLowerCase()
        ? bilingual.id
        : ''

  return (
    <div
      className="overlay recall-focus"
      data-focus-session
      role="dialog"
      aria-modal="true"
      aria-label={headerTitle}
    >
      <header className="focus-head">
        <div className="focus-head-left">
          <button type="button" className="focus-icon" onClick={onClose} aria-label={t('Close review')}>
            <CloseIcon />
          </button>
          <StudyMusic compact />
        </div>
        <span className="focus-head-title">{headerTitle}</span>
        <div className="focus-head-right">
          {undo ? (
            <button type="button" className="focus-link" onClick={undoLast}>
              {t('Undo')}
            </button>
          ) : (
            <span className="focus-count">
              {loading || empty ? '' : `${Math.min(index + 1, list.length)}/${list.length}`}
            </span>
          )}
        </div>
      </header>
      <AudioNoticeInline />

      {!loading && !empty && !done && (
        <div className="focus-progress" aria-label={t('Session progress')}>
          <i style={{ transform: `scaleX(${Math.max(0.03, index / list.length)})` }} />
        </div>
      )}

      <main className="focus-body" key={`${index}-${zh ?? ''}`}>
        {loading ? (
          <p className="focus-loading" role="status">
            {t('Loading…')}
          </p>
        ) : empty || done ? (
          <div className="focus-complete">
            <div className="focus-glyph" lang="zh-CN">
              {empty ? '闲' : '记'}
            </div>
            <h1>{empty ? t('Nothing is due.') : t('Enough for today.')}</h1>
            {done && <p>{t('{n} words reviewed. Your next dates are saved.', { n: completed })}</p>}
            {done && completed > 0 && (
              <ReviewWin
                stats={stats}
                practicedWords={list}
                memberId={activeId}
                onOpenScene={onOpenScene}
                onOpenSong={onOpenSong}
              />
            )}
            <button type="button" className="focus-primary focus-complete-btn" onClick={onClose}>
              {t('Back to learning')}
            </button>
          </div>
        ) : (
          <div
            className="focus-stage"
            data-verdict={revealed ? verdict : 'asking'}
            data-revealed={revealed || undefined}
            data-style={style}
          >
            <div className="focus-card">
              {/* TOP CARD STRIP: Lesson + Streak Badge + Mode Switcher */}
              <div className="focus-card-topbar">
                <div className="focus-card-badges">
                  {bookLabel && <span className="focus-lesson">{bookLabel}</span>}
                  <span className={`focus-streak-pill is-${gradStatus.stage}`}>
                    {gradStatus.isSafe ? 'Aman' : gradStatus.streak === 0 ? 'Baru' : `${gradStatus.streak}/3`}
                  </span>
                </div>
                {!revealed && (
                  <div className="focus-mode-bar">
                    <div className="focus-mode-switch" role="group" aria-label="Mode recall">
                      {(
                        [
                          { id: 'reading', label: 'Baca' },
                          { id: 'recall', label: 'Ketik' },
                          { id: 'listening', label: 'Dengar' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={!isReflexActive && skill === m.id ? 'is-on' : ''}
                          aria-pressed={!isReflexActive && skill === m.id}
                          onClick={() => {
                            setReflexMode(false)
                            setSkillOverride(m.id)
                            setHint(0)
                            setAnswer('')
                          }}
                        >
                          {m.label}
                        </button>
                      ))}
                      {reflexCue && (
                        <button
                          type="button"
                          className={isReflexActive ? 'is-on' : ''}
                          aria-pressed={isReflexActive}
                          onClick={() => {
                            setReflexMode(true)
                            setHint(0)
                            setAnswer('')
                          }}
                        >
                          Refleks
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      className={`focus-fast-toggle${quickSelfMode ? ' is-on' : ''}`}
                      aria-pressed={quickSelfMode}
                      title="Mode cepat tanpa ketik"
                      aria-label="Mode cepat tanpa ketik"
                      onClick={() => setQuickSelfMode((v) => !v)}
                    >
                      <BoltIcon size={15} />
                    </button>
                  </div>
                )}
              </div>

              {/* ASKING VIEW */}
              {!revealed && (
                <>
                  <div className="focus-prompt">
                    <span className="focus-prompt-kicker">{promptLabel}</span>
                    {isReflexActive && reflexCue ? (
                      <>
                        <h1 style={{ fontSize: 19, lineHeight: 1.35 }}>{reflexCue.situationId}</h1>
                        <p className="recall-other-meanings">“{reflexCue.partnerId}”</p>
                        <button
                          type="button"
                          className="focus-hint-mini"
                          style={{ marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                          onClick={() =>
                            void speak(reflexCue.partnerZh, { voice: 'zh-CN-YunxiNeural', rate: 0 })
                          }
                        >
                          <VolumeIcon size={14} />
                          <span>Dengar pemicu</span>
                        </button>
                      </>
                    ) : hideMeaning ? (
                      <ListenCue text={zh} />
                    ) : skill === 'reading' ? (
                      <h1 lang="zh-CN">{zh}</h1>
                    ) : (
                      <>
                        <h1>{ctx?.coreMeaning || word?.en}</h1>
                        {ctx?.otherMeanings && <p className="recall-other-meanings">{ctx.otherMeanings}</p>}
                        {ctx?.sentence && (
                          <div className="focus-sentence">
                            <p lang="zh-CN">{ctx.sentence.zh}</p>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {skill === 'writing' && word ? (
                    <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
                      <WritingRecall
                        key={`${index}:${zh}`}
                        word={word}
                        onAttempt={(correct, assisted) => {
                          const elapsedMs = Math.max(200, Date.now() - cardStartedAt.current)
                          setHelped(assisted)
                          const res = evaluateRecallAttempt({
                            input: correct ? zh : '？',
                            word: {
                              zh: word.zh,
                              pinyin: word.pinyin,
                              en: bilingual.en || word.en,
                              id: bilingual.id || word.en,
                            },
                            mode: 'writing',
                            hintsUsed: assisted ? 1 : 0,
                            responseMs: elapsedMs,
                            priorConsecutiveCorrect: gradStatus.streak,
                            peers,
                            inputMethod: 'handwriting',
                          })
                          finishWithProximity(res, correct ? zh : '', elapsedMs)
                        }}
                        onType={() => setSkillOverride('recall')}
                      />
                    </Suspense>
                  ) : quickSelfMode ? (
                    <div className="focus-actions focus-actions-single">
                      <button
                        type="button"
                        className="focus-primary"
                        onClick={() => {
                          playReveal()
                          setRevealed(true)
                          setShownAt(Date.now())
                          setRatingReady(false)
                        }}
                      >
                        Lihat jawaban
                      </button>
                    </div>
                  ) : (
                    <form
                      className="focus-form"
                      onSubmit={(e) => {
                        e.preventDefault()
                        submitAnswer(answer, 'typed')
                      }}
                    >
                      <label className="sr-only" htmlFor="recall-answer">
                        {t('Your answer')}
                      </label>
                      <div className="focus-input-row">
                        <input
                          ref={answerInputRef}
                          id="recall-answer"
                          value={answer}
                          onChange={(e) => setAnswer(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229))
                              e.preventDefault()
                          }}
                          placeholder={
                            isReflexActive
                              ? 'Ucapkan / ketik respon natural…'
                              : skill === 'reading'
                                ? 'Arti atau pinyin (shuxi)…'
                                : skill === 'listening'
                                  ? 'Hanzi, pinyin, atau arti…'
                                  : t('Type the Hanzi here')
                          }
                          autoComplete="off"
                          autoCorrect="off"
                          spellCheck={false}
                          lang={skill === 'recall' ? 'zh-CN' : undefined}
                        />
                        {speechSupported && (
                          <button
                            type="button"
                            className={`focus-mic-btn${recSnap.status === 'listening' ? ' is-listening' : ''}`}
                            onClick={toggleMic}
                            aria-label={recSnap.status === 'listening' ? 'Hentikan mikrofon' : 'Ucapkan Mandarin'}
                            aria-pressed={recSnap.status === 'listening'}
                            title="Ucapkan Mandarin"
                          >
                            <MicIcon size={18} />
                          </button>
                        )}
                        <button
                          type="submit"
                          className="focus-check-icon-btn"
                          disabled={!answer.trim()}
                          aria-label={t('Check')}
                          title={t('Check')}
                        >
                          <CheckIcon size={20} />
                        </button>
                      </div>

                      {recSnap.status === 'listening' && (
                        <p className="focus-mic-status" role="status">
                          Mendengarkan… {recSnap.interim}
                        </p>
                      )}
                      {recSnap.error && (
                        <p className="focus-mic-error" role="status">
                          {recSnap.error}
                        </p>
                      )}

                      {hint > 0 && word && (
                        <div className="focus-hints" aria-live="polite">
                          {hintSteps.slice(0, hint).map((step) => (
                            <div className="focus-hint" key={step}>
                              <span>
                                {step === 'pinyin'
                                  ? t('Pinyin')
                                  : step === 'meaning'
                                    ? t('Meaning')
                                    : step === 'example'
                                      ? 'Contoh'
                                      : t('First character')}
                              </span>
                              <strong lang={step === 'first' || step === 'example' ? 'zh-CN' : undefined}>
                                {step === 'pinyin'
                                  ? word.pinyin
                                  : step === 'meaning'
                                    ? safeMeaning || word.en
                                    : step === 'example'
                                      ? example?.zh || primaryDisplayMeaning.slice(0, 3) + '…'
                                      : `${first[0]}${'＿'.repeat(Math.max(0, first.length - 1))}`}
                              </strong>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="focus-micro-bar">
                        <button type="button" className="focus-hint-mini" onClick={nextHint}>
                          {t('Hint')}
                          <span className="focus-hint-steps" aria-hidden="true">
                            {[0, 1].map((step) => (
                              <i key={step} data-on={step < hint} />
                            ))}
                          </span>
                        </button>
                        <button type="button" className="focus-dunno" onClick={dontKnow}>
                          {t("I don't know")}
                        </button>
                      </div>

                      <details className="focus-info-disclosure">
                        <summary>Detail & memori</summary>
                        <div className="focus-info-body reveal-fade-in">
                          <div className="focus-chips">
                            {ctx && (ctx.posLabel || ctx.charCountLabel) && (
                              <div className="recall-meta-pills focus-meta-pills">
                                {ctx.posLabel && <span className="recall-pos-pill">{ctx.posLabel}</span>}
                                <span className="recall-slot-pill">
                                  {ctx.charCountLabel}
                                  <span className="recall-slots-preview zh" lang="zh-CN" aria-hidden="true">
                                    {ctx.slots}
                                  </span>
                                </span>
                              </div>
                            )}
                            {chance !== null && (
                              <span
                                className="focus-chance"
                                data-level={chance >= 0.8 ? 'high' : chance >= 0.5 ? 'mid' : 'low'}
                              >
                                <i style={{ ['--chance' as string]: chance }} aria-hidden="true" />
                                {t('Memory {n}%', { n: Math.round(chance * 100) })}
                              </span>
                            )}
                          </div>
                          <ol className="focus-ladder" aria-label={t('Memory stage')}>
                            {MEMORY_STEPS.map((label, step) => (
                              <li
                                key={label}
                                data-state={step < stage ? 'past' : step === stage ? 'now' : 'next'}
                                aria-current={step === stage ? 'step' : undefined}
                              >
                                <i />
                                <span>{label}</span>
                              </li>
                            ))}
                          </ol>
                          {(ctx?.whenCue || ctx?.disambiguation) && (
                            <div className="focus-cue-note">
                              {ctx.whenCue && (
                                <p className="recall-when-cue">
                                  <span>{t('Usage cue')}</span> {ctx.whenCue}
                                </p>
                              )}
                              {ctx.disambiguation && <p className="recall-disambiguation">{ctx.disambiguation}</p>}
                            </div>
                          )}
                        </div>
                      </details>
                    </form>
                  )}
                </>
              )}

              {/* REVEALED VIEW: Calm 4-Level Hierarchy (Status -> Hero Answer -> 1-Line Progress -> Quiet Links) */}
              {revealed && (
                <section className="focus-answer" aria-live="polite">
                  {proximity && !quickSelfMode && (
                    <div className="focus-calm-eval" data-zone={proximity.zone}>
                      <p className="focus-calm-eval-line">
                        <strong className="focus-calm-status">{calmStatusLabel(proximity.zone)}</strong>
                        {' · '}
                        <span>{proximity.reason}</span>
                      </p>
                      {tried && proximity.zone !== 'exact' && (
                        <p className="focus-calm-typed">Jawabanmu: {tried}</p>
                      )}
                      {proximity.canQuickFix && !quickFixed && (
                        <form className="focus-quickfix" onSubmit={handleQuickFixSubmit}>
                          <input
                            type="text"
                            value={quickFixText}
                            onChange={(e) => setQuickFixText(e.target.value)}
                            placeholder={skill === 'reading' ? `Ketik ulang: ${word?.pinyin}` : `Ketik ulang: ${zh}`}
                            autoComplete="off"
                            autoCorrect="off"
                            spellCheck={false}
                          />
                          <button type="submit" disabled={!quickFixText.trim()}>
                            Latih
                          </button>
                        </form>
                      )}
                      {quickFixed && <p className="focus-quickfix-ok">Terekam</p>}
                    </div>
                  )}

                  <div className="focus-answer-hero" data-reveal={answerReveal.at(0)} data-reveal-kind="hanzi">
                    <h2 lang="zh-CN">{zh}</h2>
                    <p className="focus-pinyin">{word?.pinyin}</p>
                    <HearButton text={zh} label={t('Hear the word')} />
                  </div>

                  <div className="focus-bilingual-meaning" data-reveal={answerReveal.at(1)}>
                    <p className="focus-meaning">{primaryDisplayMeaning}</p>
                    {secondaryDisplayMeaning && <p className="focus-meaning-alt">{secondaryDisplayMeaning}</p>}
                  </div>

                  {isReflexActive && reflexCue && (
                    <div className="focus-calm-eval" data-zone="exact">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <strong className="focus-calm-status">Respon sehari-hari</strong>
                        <HearButton text={reflexCue.targetZh} label="Dengar respon" />
                      </div>
                      <p style={{ margin: '4px 0 0', fontWeight: 700, fontSize: 16 }} lang="zh-CN">
                        {reflexCue.targetZh}
                      </p>
                      <p className="focus-calm-typed">
                        {reflexCue.targetPinyin} · {reflexCue.targetId}
                      </p>
                    </div>
                  )}

                  {/* Calm 1-Line Memory Progress (3 dots · X/3 menuju Aman · ulang ...) */}
                  <div className="focus-calm-progress" data-reveal={answerReveal.at(2)}>
                    <div className="calm-memory-line" style={{ margin: 0 }}>
                      <span className="calm-memory-dots" aria-hidden="true">
                        {[1, 2, 3].map((step) => (
                          <i key={step} className={nextStreakPreview >= step ? 'is-on' : ''} />
                        ))}
                      </span>
                      <span>
                        {nextStreakPreview >= SAFE_STREAK_TARGET
                          ? 'Aman di ingatan'
                          : `${Math.min(SAFE_STREAK_TARGET, nextStreakPreview)}/${SAFE_STREAK_TARGET} menuju Aman`}
                        {recommendedPreview ? ` · ulang ${whenText(recommendedPreview.due, now)}` : ''}
                      </span>
                    </div>
                    {willAutoRequeue && (
                      <p className="focus-calm-subnote">Muncul lagi setelah 2 kartu</p>
                    )}
                    {proximity?.offerEndRequeue && (
                      <button
                        type="button"
                        className="focus-quiet-link"
                        onClick={() => setOptEndRequeue((v) => !v)}
                      >
                        {optEndRequeue ? 'Akan diulang di akhir sesi' : 'Ulang di akhir sesi'}
                      </button>
                    )}
                  </div>

                  {example && (
                    <div className="focus-post-links" data-reveal={answerReveal.at(2)}>
                      <button
                        type="button"
                        className="focus-quiet-link"
                        aria-expanded={openExample}
                        onClick={() => {
                          playReveal()
                          setOpenExample((v) => !v)
                        }}
                      >
                        {openExample ? 'Tutup contoh kalimat' : 'Contoh kalimat'}
                      </button>
                    </div>
                  )}

                  {example && openExample && (
                    <div className="focus-example reveal-fade-in">
                      <p lang="zh-CN">{example.zh}</p>
                      {example.en && <p>{example.en}</p>}
                      <HearButton text={example.zh} label={t('Hear the line')} />
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        )}
      </main>

      {/* STICKY FOOTER: 1-Tap Auto-Next + Collapsible Manual Override */}
      {!loading && !empty && !done && revealed && (
        <footer className="focus-foot">
          {quickSelfMode ? (
            <div className="focus-ratings" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
              {MANUAL_RATINGS.map(({ rating, label }) => (
                <button
                  key={rating}
                  type="button"
                  data-rating={rating}
                  data-tone={rating}
                  disabled={!ratingReady}
                  onClick={() => commitRating(rating, undefined, true)}
                >
                  <strong>{label}</strong>
                  <span>{manualPreviews[rating] ? whenText(manualPreviews[rating].due, now) : ''}</span>
                </button>
              ))}
            </div>
          ) : (
            <>
              <button
                type="button"
                className="focus-primary focus-continue"
                data-zone={proximity?.zone ?? 'exact'}
                disabled={!ratingReady}
                onClick={() => commitRating(effectiveRating, effectiveDelayDays, false)}
              >
                <span>
                  {effectiveRating === 'again' ? 'Ulang nanti' : 'Lanjut'}
                </span>
                <span className="focus-next-date">
                  {recommendedPreview ? whenText(recommendedPreview.due, now) : ''}
                </span>
              </button>

              <div className="focus-manual-wrap">
                <button
                  type="button"
                  className="focus-manual-toggle"
                  aria-expanded={openManual}
                  onClick={() => setOpenManual((v) => !v)}
                >
                  {openManual ? 'Tutup ubah nilai' : 'Ubah nilai'}
                </button>
                {openManual && (
                  <div className="focus-ratings focus-manual-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
                    {MANUAL_RATINGS.map(({ rating, label }) => (
                      <button
                        key={rating}
                        type="button"
                        data-rating={rating}
                        data-tone={rating}
                        disabled={!ratingReady}
                        onClick={() => commitRating(rating, undefined, true)}
                      >
                        <strong>{label}</strong>
                        <span>{manualPreviews[rating] ? whenText(manualPreviews[rating].due, now) : ''}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </footer>
      )}
    </div>
  )
}

/** The review ends with session proximity summary, Aman graduations, streak, daily ring, and 1 quiet real-context input suggestion. */
function ReviewWin({
  stats,
  practicedWords,
  memberId,
  onOpenScene,
  onOpenSong,
}: {
  stats: SessionStats
  practicedWords: string[]
  memberId: 'richie' | 'renita'
  onOpenScene?: (sceneId: string) => void
  onOpenSong?: (songId: string) => void
}) {
  const store = useStore()
  const [burst, setBurst] = useState(0)
  useEffect(() => {
    playComplete()
    const timer = window.setTimeout(() => setBurst(1), 240)
    return () => window.clearTimeout(timer)
  }, [])
  const goal = store.today.cards / DAILY_GOAL
  const avgScore = stats.gradedCount > 0 ? Math.round(stats.totalScore / stats.gradedCount) : 100
  const realWorldRec = useMemo(() => {
    const knownSet = buildKnownWordSet(
      {
        mastery: store.mastery,
        cards: store.cards,
        hsk1: memberId === 'renita' ? readHsk1Progress() : null,
      },
      memberId,
    )
    return recommendRealWorldInputForWords(practicedWords, knownSet, memberId)
  }, [practicedWords, store.mastery, store.cards, memberId])

  const canOpenRec =
    realWorldRec &&
    ((realWorldRec.kind === 'scene' && Boolean(onOpenScene)) ||
      (realWorldRec.kind === 'song' && Boolean(onOpenSong)))

  return (
    <div className="focus-win-stack">
      <Fireworks token={burst} />
      <div className="focus-win-grid" aria-label="Ringkasan sesi recall">
        <div className="focus-win-metric">
          <strong>{stats.newlySafe}</strong>
          <span>Naik Aman</span>
        </div>
        <div className="focus-win-metric">
          <strong>{stats.almostCount}</strong>
          <span>Dikit lagi</span>
        </div>
        <div className="focus-win-metric">
          <strong>{stats.requeuedSuccess}</strong>
          <span>Diulang & bisa</span>
        </div>
        <div className="focus-win-metric">
          <strong>{avgScore}%</strong>
          <span>Skor rata-rata</span>
        </div>
      </div>
      <div className="duo-victory-day focus-win">
        <span className="duo-victory-streak">
          <Flame size={30} />
          <b>{store.streak}</b>
          <small>{t('day streak')}</small>
        </span>
        <span className="duo-victory-goal">
          <GoalRing value={goal} size={54} stroke={6} />
          <span>
            <b>{goal >= 1 ? t('Daily goal done') : t('{n} of {goal} today', { n: store.today.cards, goal: DAILY_GOAL })}</b>
            <small>{goal >= 1 ? t('Come back tomorrow to keep the flame.') : t('One more session fills the ring.')}</small>
          </span>
        </span>
      </div>
      {canOpenRec && realWorldRec && (
        <button
          type="button"
          className="input-loop-rec"
          onClick={() => {
            if (realWorldRec.kind === 'scene') onOpenScene?.(realWorldRec.id)
            else onOpenSong?.(realWorldRec.id)
          }}
        >
          <span className="input-loop-rec-kicker">Langsung pakai di kehidupan nyata</span>
          <span className="input-loop-rec-main">
            <strong>{realWorldRec.title}</strong>
            <span className={`song-comp-label is-zone-${realWorldRec.evaluation.zone}`}>
              {realWorldRec.evaluation.zoneLabel} · {realWorldRec.subtitle}
            </span>
          </span>
        </button>
      )}
    </div>
  )
}
