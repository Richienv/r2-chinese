import './lib/studyMusic'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { BottomNav } from './components/BottomNav'
import { AudioStatus } from './components/AudioStatus'
import { BeastRevealOverlay, type BeastRevealPayload } from './components/BeastRevealOverlay'
import { CLOUD_HYDRATED_EVENT, LOCAL_PROGRESS_EVENT } from './lib/autoSync'
import { evaluateBeastProgress } from './lib/beastEngine'
import {
  BEAST_REVEAL_REQUEST_EVENT,
  readBeastPrefs,
  subscribeBeastPrefs,
  writeBeastPrefs,
  type GlobalRevealRequest,
} from './lib/beastPrefs'
import { BEAST_STAGES, getBeastStage, type BeastStageId } from './lib/beastStages'
import {
  fetchCoupleRoom,
  postCoupleEvent,
  sendCoupleMessage,
  sendCouplePresence,
  type CoupleRoomSnapshot,
} from './lib/coupleSync'
import { readHsk1Progress, subscribeHsk1Progress } from './lib/hsk1'
import { readHistory } from './lib/history'
import { stopSpeech } from './lib/speech'
import { resolveMediaLessonById } from './lib/mediaLessons'
import { t } from './lib/i18n'
const CharacterOverlay = lazy(() =>
  import('./screens/Character').then((m) => ({ default: m.CharacterOverlay })),
)
const DrillFlow = lazy(() =>
  Promise.all([import('./screens/Drill'), import('./lib/jiaocheng'), import('./lib/kerja')]).then(([m]) => ({
    default: m.DrillFlow,
  })),
)
const Home = lazy(() => import('./screens/Home').then((m) => ({ default: m.Home })))
const Learn = lazy(() => import('./screens/Learn').then((m) => ({ default: m.Learn })))
import type { CoupleSubTab } from './screens/Couple'
const Couple = lazy(() => import('./screens/Couple').then((m) => ({ default: m.Couple })))
const CoupleStreakRescueOverlay = lazy(() =>
  import('./components/CoupleStreakRescueOverlay').then((m) => ({ default: m.CoupleStreakRescueOverlay })),
)
const LessonFlow = lazy(() => import('./screens/Lesson').then((m) => ({ default: m.LessonFlow })))
const Profile = lazy(() => import('./screens/Profile').then((m) => ({ default: m.Profile })))
const Progress = lazy(() => import('./screens/Progress').then((m) => ({ default: m.Progress })))
const ReviewFlow = lazy(() =>
  Promise.all([import('./screens/Review'), import('./lib/jiaocheng'), import('./lib/kerja')]).then(([m]) => ({
    default: m.ReviewFlow,
  })),
)
const SavedWords = lazy(() =>
  Promise.all([import('./screens/SavedWords'), import('./lib/jiaocheng'), import('./lib/kerja')]).then(
    ([m]) => ({ default: m.SavedWords }),
  ),
)
const VocabBrowser = lazy(() =>
  Promise.all([import('./screens/VocabBrowser'), import('./lib/jiaocheng'), import('./lib/kerja')]).then(([m]) => ({
    default: m.VocabBrowser,
  })),
)
const KerjaSession = lazy(() => import('./screens/Kerja').then((m) => ({ default: m.KerjaSession })))
const JiaochengSession = lazy(() =>
  import('./screens/Jiaocheng').then((m) => ({ default: m.JiaochengSession })),
)
type ExamCourse = import('./lib/jiaochengMidterm').ExamCourse
type ExamMode = import('./lib/jiaochengMidterm').ExamMode

const JiaochengMidterm = lazy(() =>
  import('./screens/JiaochengMidterm').then((m) => ({ default: m.JiaochengMidterm })),
)
const InterviewSession = lazy(() =>
  import('./screens/Interview').then((m) => ({ default: m.InterviewSession })),
)
const MagangSession = lazy(() => import('./screens/Magang').then((m) => ({ default: m.MagangSession })))
const BooksSession = lazy(() => import('./screens/Books').then((m) => ({ default: m.BooksSession })))
import type { JiayinSessionMode } from './screens/Jiayin'
const JiayinSession = lazy(() => import('./screens/Jiayin').then((m) => ({ default: m.JiayinSession })))
const WordsSession = lazy(() =>
  Promise.all([import('./screens/WordsSession'), import('./lib/jiaocheng'), import('./lib/kerja')]).then(([m]) => ({
    default: m.WordsSession,
  })),
)
const HskListening = lazy(() => import('./screens/HskListening').then((m) => ({ default: m.HskListening })))
const HskComposition = lazy(() =>
  import('./screens/HskComposition').then((m) => ({ default: m.HskComposition })),
)
const Hsk1SessionOverlay = lazy(() =>
  import('./screens/Hsk1').then((m) => ({ default: m.Hsk1SessionOverlay })),
)
const Hsk1ToneLabOverlay = lazy(() =>
  import('./screens/Hsk1').then((m) => ({ default: m.Hsk1ToneLabOverlay })),
)
const Hsk1RecallOverlay = lazy(() =>
  import('./screens/Hsk1').then((m) => ({ default: m.Hsk1RecallOverlay })),
)
const SceneHub = lazy(() => import('./screens/SceneHub').then((m) => ({ default: m.SceneHub })))
const SceneSession = lazy(() => import('./screens/SceneSession').then((m) => ({ default: m.SceneSession })))
const ReflexDrill = lazy(() => import('./screens/ReflexDrill').then((m) => ({ default: m.ReflexDrill })))
const SongHub = lazy(() => import('./screens/SongHub').then((m) => ({ default: m.SongHub })))
const SongPlayer = lazy(() => import('./screens/SongPlayer').then((m) => ({ default: m.SongPlayer })))
import { SCENES_BY_ID } from './data/scenes/index.ts'
import { registerVocab } from './lib/content'
import { hydrateSavedSongWords } from './lib/songs'
import type { Hsk1NodeId } from './lib/hsk1Srs'
import { CourseProvider } from './lib/course'
import { CoupleAuthGate } from './components/CoupleAuthGate'
import { OnboardingModal } from './components/OnboardingModal'
import { SaveProgressModal } from './components/SaveProgressModal'
import { WhatsNewSheet } from './components/WhatsNewSheet'
import { LATEST_RELEASE_ID, type WhatsNewRoute } from './data/whatsNew'
import { COUPLE_GATE_EVENT } from './lib/coupleAuth'
import { switchCoupleWorkspace, useCoupleProfile } from './lib/coupleProfile'
import { SW_UPDATE_READY_EVENT } from './lib/pwa'
import { isQaSandboxMode, readQaSandboxTrackOverride } from './lib/qaSandbox'
import { enforceRenitaResetEpoch } from './lib/renitaIsolation'
import { markOnboardingDone } from './lib/onboarding'
import {
  getLatestRelease,
  hasUnseenRelease,
  markReleaseSeen,
  readWhatsNewQueryParam,
} from './lib/whatsNew'
import { DAILY_GOAL, dayKey, load, normalize, useStore, StoreProvider, type Persisted, type PathNode } from './store/store'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { AuthScreen } from './auth/AuthScreen'
import { isAuthEnabled } from './lib/supabase'
import { fetchProgress } from './lib/sync'
import { mergeProgress, progressKey } from './lib/progressStorage'
import { useEdgeSwipeClose, useOverlayLock, useVisualViewportInset } from './lib/phone'

type Tab = 'home' | 'learn' | 'couple' | 'stats' | 'profile'
type Overlay =
  | { kind: 'lesson'; lesson: number; startStep?: number }
  | { kind: 'words'; lesson: number; node?: PathNode }
  | { kind: 'path'; lesson: number; node: PathNode }
  | { kind: 'kerja'; chapter: number; node: PathNode }
  | { kind: 'jiaocheng'; lesson: number; node: PathNode }
  | { kind: 'jiaocheng-midterm'; course?: ExamCourse; mode?: ExamMode }
  | { kind: 'magang'; chapter: number; node: string }
  | { kind: 'interview'; chapter: number; node: string }
  | { kind: 'books'; part: number; index: number; node: string }
  | { kind: 'jiayin'; unit: number; stage: JiayinSessionMode }
  | { kind: 'review'; words?: string[]; title?: string; placement?: boolean; initialMode?: 'reflex' }
  | { kind: 'scene-hub' }
  | { kind: 'scene'; sceneId: string }
  | { kind: 'reflex' }
  | { kind: 'song-hub' }
  | { kind: 'song'; songId: string; fromHub?: boolean }
  | { kind: 'character'; char: string }
  | { kind: 'drill'; words: string[]; title: string }
  | { kind: 'saved' }
  | { kind: 'vocab' }
  | { kind: 'listening' }
  | { kind: 'composition' }
  | { kind: 'hsk1-unit'; unit: number; node?: Hsk1NodeId }
  | { kind: 'hsk1-tones'; track?: 'tones' | 'pinyin' | 'strokes' }
  | { kind: 'hsk1-recall' }
  | { kind: 'rescue'; rescueId?: string | null; senderName?: string }
  | null

function Shell() {
  const store = useStore()
  const { activeId, member, names } = useCoupleProfile()
  // Every launch starts on Home: the day's ring and the next session are the first thing seen.
  const [tab, setTabState] = useState<Tab>('home')
  const [coupleSubTab, setCoupleSubTab] = useState<CoupleSubTab>('ping')
  const [autoCoStudy, setAutoCoStudy] = useState(false)
  const [coupleRoom, setCoupleRoom] = useState<CoupleRoomSnapshot | null>(null)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const [saveProgressOpen, setSaveProgressOpen] = useState(false)
  const [accountModalOpen, setAccountModalOpen] = useState(false)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [swUpdateReady, setSwUpdateReady] = useState(false)
  const [unseenReleaseBanner, setUnseenReleaseBanner] = useState(() => hasUnseenRelease(activeId))
  const [beastPrefs, setBeastPrefs] = useState(readBeastPrefs)
  const [hsk1Progress, setHsk1Progress] = useState(readHsk1Progress)
  const [evolutionTick, setEvolutionTick] = useState(0)
  const [revealPayload, setRevealPayload] = useState<BeastRevealPayload | null>(null)
  const revealOpenRef = useRef(false)
  revealOpenRef.current = revealPayload !== null
  const mainRef = useRef<HTMLElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const open = overlay !== null

  const refreshCoupleRoom = useCallback(async () => {
    const snap = await fetchCoupleRoom(activeId)
    setCoupleRoom(snap)
  }, [activeId])

  useEffect(() => {
    void refreshCoupleRoom()
    const onVisible = () => {
      if (document.visibilityState === 'visible' && tab !== 'couple') {
        void refreshCoupleRoom()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && tab !== 'couple') {
        void refreshCoupleRoom()
      }
    }, 180_000)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [refreshCoupleRoom, tab])

  useEffect(() => {
    if (tab === 'couple') return
    const beat = () => {
      void sendCouplePresence({
        member: activeId,
        page: tab,
        activity: tab === 'home' ? 'Di Beranda' : tab === 'learn' ? 'Melihat Materi' : 'Melihat Progres',
        visitingPartner: false,
      })
    }
    beat()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') beat()
    }, 180_000)
    return () => window.clearInterval(timer)
  }, [activeId, tab])

  // Auto-celebration push when finishing a session/unit or hitting Daily Goal (guarded against hydration)
  const celebrateStateRef = useRef<{
    memberId: string
    ready: boolean
    lessons: number
    hsk1Units: number
    goalNotifiedDay: string
  }>({
    memberId: activeId,
    ready: false,
    lessons: store.today.lessons,
    hsk1Units: hsk1Progress.unitsDone.length,
    goalNotifiedDay: store.today.cards >= DAILY_GOAL ? dayKey() : '',
  })

  useEffect(() => {
    const resetBaseline = () => {
      celebrateStateRef.current = {
        memberId: activeId,
        ready: true,
        lessons: store.today.lessons,
        hsk1Units: readHsk1Progress().unitsDone.length,
        goalNotifiedDay: store.today.cards >= DAILY_GOAL ? dayKey() : '',
      }
    }
    resetBaseline()
    window.addEventListener(CLOUD_HYDRATED_EVENT, resetBaseline)
    return () => window.removeEventListener(CLOUD_HYDRATED_EVENT, resetBaseline)
  }, [activeId])

  useEffect(() => {
    const ref = celebrateStateRef.current
    if (!ref.ready || ref.memberId !== activeId || onboardingOpen) return
    const todayK = dayKey()
    if (store.today.lessons > ref.lessons) {
      ref.lessons = store.today.lessons
      void sendCoupleMessage({
        from: activeId,
        kind: 'session',
        text: `${names[activeId]} baru selesai 1 sesi belajar hari ini! 🎉`,
        zh: '太棒了！',
        pinyin: 'Tài bàng le!',
        meaning: 'Keren banget!',
        dedupeKey: `sess-${activeId}-${todayK}-${store.today.lessons}`,
        cooldownMs: 10 * 60_000,
      })
    }
    if (hsk1Progress.unitsDone.length > ref.hsk1Units) {
      ref.hsk1Units = hsk1Progress.unitsDone.length
      void sendCoupleMessage({
        from: activeId,
        kind: 'milestone',
        text: `${names[activeId]} baru menuntaskan Unit HSK 1 ke-${hsk1Progress.unitsDone.length}! 🌸✨`,
        zh: '恭喜你！',
        pinyin: 'Gōngxǐ nǐ!',
        meaning: 'Selamat ya!',
        dedupeKey: `hsk1unit-${activeId}-${hsk1Progress.unitsDone.length}`,
        cooldownMs: 10 * 60_000,
      })
    }
    if (store.today.cards >= DAILY_GOAL && ref.goalNotifiedDay !== todayK) {
      ref.goalNotifiedDay = todayK
      void sendCoupleMessage({
        from: activeId,
        kind: 'milestone',
        text: `${names[activeId]} baru menuntaskan Target Harian ${DAILY_GOAL}/${DAILY_GOAL} langkah! 🔥`,
        zh: '今天的目标完成了！',
        pinyin: 'Jīntiān de mùbiāo wánchéng le!',
        meaning: 'Target hari ini tuntas!',
        dedupeKey: `goal-${activeId}-${todayK}`,
        cooldownMs: 3600_000,
      })
    }
  }, [activeId, names, onboardingOpen, store.today.lessons, store.today.cards, hsk1Progress.unitsDone.length])

  useEffect(() => {
    // Zero-friction entry: NEVER auto-open blocking Onboarding or Auth popups on mount.
    // Users open Panduan or Simpan Progress only when they explicitly tap it.
    setOnboardingOpen(false)
    setUnseenReleaseBanner(hasUnseenRelease(activeId))
    setRevealPayload(null)
    setBeastPrefs(readBeastPrefs())
    setHsk1Progress(readHsk1Progress())
    hydrateSavedSongWords(registerVocab)
  }, [activeId])

  useEffect(() => {
    const onCoupleGate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ unlocked?: boolean }>).detail
      if (detail?.unlocked === false) {
        setAccountModalOpen(true)
      } else if (detail?.unlocked === true) {
        setAccountModalOpen(false)
      }
    }
    window.addEventListener(COUPLE_GATE_EVENT, onCoupleGate)
    return () => window.removeEventListener(COUPLE_GATE_EVENT, onCoupleGate)
  }, [])

  useEffect(() => {
    hydrateSavedSongWords(registerVocab)
    const bump = () => setEvolutionTick((n) => n + 1)
    const onHydrated = () => {
      hydrateSavedSongWords(registerVocab)
      bump()
    }
    const onRevealRequest = (ev: Event) => {
      const detail = (ev as CustomEvent<GlobalRevealRequest>).detail
      if (!detail?.beast || !detail?.stage) return
      stopSpeech()
      setRevealPayload(detail)
    }
    const onSwUpdateReady = () => setSwUpdateReady(true)
    window.addEventListener(LOCAL_PROGRESS_EVENT, bump)
    window.addEventListener(CLOUD_HYDRATED_EVENT, onHydrated)
    window.addEventListener(BEAST_REVEAL_REQUEST_EVENT, onRevealRequest)
    window.addEventListener(SW_UPDATE_READY_EVENT, onSwUpdateReady)
    const unsubPrefs = subscribeBeastPrefs(setBeastPrefs)
    const unsubHsk1 = subscribeHsk1Progress(setHsk1Progress)
    return () => {
      window.removeEventListener(LOCAL_PROGRESS_EVENT, bump)
      window.removeEventListener(CLOUD_HYDRATED_EVENT, onHydrated)
      window.removeEventListener(BEAST_REVEAL_REQUEST_EVENT, onRevealRequest)
      window.removeEventListener(SW_UPDATE_READY_EVENT, onSwUpdateReady)
      unsubPrefs()
      unsubHsk1()
    }
  }, [])

  // Only auto-open "What's New" if ?whatsnew=1 is explicitly requested (never blocks fresh learning sessions!).
  // Unseen releases surface as a subtle, permanently dismissible non-blocking pill instead.
  useEffect(() => {
    const forceQuery = readWhatsNewQueryParam()
    if (forceQuery && !revealPayload) {
      setWhatsNewOpen(true)
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search)
        params.delete('whatsnew')
        const q = params.toString()
        window.history.replaceState({}, '', q ? `${window.location.pathname}?${q}` : window.location.pathname)
      }
    }
  }, [activeId, revealPayload])

  // Reveal new evolution cleanly on Home (never interrupts an active study overlay or onboarding)
  useEffect(() => {
    if (onboardingOpen || open) return
    const evalRes = evaluateBeastProgress({
      track: member.track,
      mastery: store.mastery,
      cards: store.cards,
      lessonsDone: store.lessonsDone,
      pathDone: store.pathDone,
      streak: store.streak,
      xp: store.xp,
      log: store.log,
      history: readHistory(),
      learnerGraph: store.learnerGraph,
      hsk1Progress: readHsk1Progress(),
      todayKey: dayKey(),
      nowMs: Date.now(),
    })

    const currentPrefs = readBeastPrefs()
    const activeStageId: BeastStageId = evalRes.unlockedStageIds.includes(currentPrefs.stageId)
      ? currentPrefs.stageId
      : BEAST_STAGES[0].id
    const activeStage = getBeastStage(activeStageId)

    const shouldRevealEvolution =
      evalRes.level > 1 &&
      (evalRes.level > currentPrefs.lastSeenLevel || !currentPrefs.revealedLevels.includes(evalRes.level))
    const newAchievement = evalRes.unlockedAchievementKeys.find(
      (k) => !currentPrefs.earnedAchievementKeys.includes(k),
    )

    if (shouldRevealEvolution) {
      stopSpeech()
      writeBeastPrefs({
        lastSeenLevel: evalRes.level,
        revealedLevels: [...new Set([...currentPrefs.revealedLevels, evalRes.level])],
        earnedAchievementKeys: evalRes.unlockedAchievementKeys,
      })
      void postCoupleEvent({
        from: activeId,
        kind: 'evolution',
        text: `Naik Lv ${evalRes.level}/24 (${evalRes.beast.stageLabel}): ${evalRes.beast.zhName}!`,
        beastLevel: evalRes.level,
        names,
        dedupeKey: `evo-${activeId}-lv${evalRes.level}`,
        cooldownMs: 3600_000,
      })
      setRevealPayload({
        beast: evalRes.beast,
        stage: activeStage,
        reason: 'evolution',
        headline: `✨ SELAMAT! WUJUD BARU LV ${evalRes.level}/24 TERBUKA!`,
        spiritPower: evalRes.spiritPower,
        nextTargetXp: evalRes.nextBeast ? evalRes.powerToNext : 0,
      })
      return
    }

    if (newAchievement) {
      const unlockedStage = BEAST_STAGES.find((st) => st.achievementKey === newAchievement) ?? activeStage
      writeBeastPrefs({
        earnedAchievementKeys: evalRes.unlockedAchievementKeys,
        stageId: unlockedStage.id,
      })
      stopSpeech()
      setRevealPayload({
        beast: evalRes.beast,
        stage: unlockedStage,
        reason: 'card',
        headline: `✨ KARTU BARU TERBUKA: ${unlockedStage.name}`,
        spiritPower: evalRes.spiritPower,
        nextTargetXp: evalRes.nextBeast ? evalRes.powerToNext : 0,
      })
    }
  }, [
    onboardingOpen,
    activeId,
    names,
    member.track,
    store.mastery,
    store.cards,
    store.lessonsDone,
    store.pathDone,
    store.streak,
    store.xp,
    store.log,
    store.learnerGraph,
    hsk1Progress,
    evolutionTick,
  ])
  const [closing, setClosing] = useState(false)
  const exitTimer = useRef<ReturnType<typeof setTimeout>>()
  const closeOverlay = useCallback(() => {
    if (exitTimer.current) return
    stopSpeech()
    setClosing(true)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    exitTimer.current = setTimeout(
      () => {
        setOverlay(null)
        setClosing(false)
        exitTimer.current = undefined
      },
      reduced ? 0 : 180,
    )
  }, [])
  useEffect(() => () => clearTimeout(exitTimer.current), [])
  useEffect(() => {
    stopSpeech()
  }, [overlay?.kind])

  useVisualViewportInset()
  useOverlayLock(open)
  useEdgeSwipeClose(open, closeOverlay)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const action = params.get('action')
    const urlTab = params.get('tab')
    const sub = params.get('sub')
    const costudy = params.get('costudy') === '1'
    const rescueId = params.get('rescueId')

    const cleanUrl = () => {
      const keep = new URLSearchParams()
      const prof = params.get('profile')
      const track = params.get('track')
      if (prof) keep.set('profile', prof)
      if (track) keep.set('track', track)
      const q = keep.toString()
      window.history.replaceState({}, '', q ? `${window.location.pathname}?${q}` : window.location.pathname)
    }

    if (action === 'rescue') {
      setTabState('couple')
      setCoupleSubTab('coop')
      setOverlay({ kind: 'rescue', rescueId })
      cleanUrl()
    } else if (action === 'review') {
      setOverlay(member.track === 'hsk1' ? { kind: 'hsk1-recall' } : { kind: 'review' })
      cleanUrl()
    } else if (action === 'exam') {
      setOverlay(member.track === 'hsk1' ? { kind: 'hsk1-tones', track: 'tones' } : { kind: 'jiaocheng-midterm' })
      cleanUrl()
    } else if (urlTab === 'couple') {
      setTabState('couple')
      if (sub === 'play' || sub === 'coop' || sub === 'ping') setCoupleSubTab(sub)
      if (costudy) {
        setCoupleSubTab('play')
        setAutoCoStudy(true)
      }
      cleanUrl()
    }
  }, [member.track])

  function setTab(next: Tab) {
    setTabState(next)
    store.setLastTab(next)
  }

  function openCouple(sub: CoupleSubTab = 'ping', costudy = false) {
    setCoupleSubTab(sub)
    setAutoCoStudy(costudy)
    setTab('couple')
  }

  function closeWhatsNew() {
    markReleaseSeen(activeId, LATEST_RELEASE_ID)
    setWhatsNewOpen(false)
    setSwUpdateReady(false)
    setUnseenReleaseBanner(false)
  }

  function dismissReleaseBanner() {
    markReleaseSeen(activeId, LATEST_RELEASE_ID)
    setSwUpdateReady(false)
    setUnseenReleaseBanner(false)
  }

  function navigateFromWhatsNew(route: WhatsNewRoute) {
    markReleaseSeen(activeId, LATEST_RELEASE_ID)
    setWhatsNewOpen(false)
    setSwUpdateReady(false)
    setUnseenReleaseBanner(false)
    switch (route) {
      case 'songs':
        setOverlay({ kind: 'song-hub' })
        break
      case 'progress':
        setOverlay(null)
        setTab('stats')
        break
      case 'learn':
        setOverlay(null)
        setTab('learn')
        break
      case 'couple':
        setOverlay(null)
        openCouple('ping')
        break
      case 'scenes':
        setOverlay({ kind: 'scene-hub' })
        break
      case 'reflex':
        setOverlay({ kind: 'reflex' })
        break
      case 'review':
        setOverlay(member.track === 'hsk1' ? { kind: 'hsk1-recall' } : { kind: 'review' })
        break
      case 'home':
      default:
        setOverlay(null)
        setTab('home')
        break
    }
  }

  // A tab switch should always land at the top of the new screen.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [tab])

  // While an overlay is up, take the app shell out of the focus + a11y tree and
  // let Escape close the top overlay.
  useEffect(() => {
    const main = mainRef.current
    const nav = navRef.current
    if (main) main.inert = open
    if (nav) nav.inert = open
    if (!open) return
    const trigger = document.activeElement as HTMLElement | null
    let focused = false
    let observer: MutationObserver | null = null
    const focusOverlay = () => {
      if (focused) return
      const first = document.querySelector<HTMLElement>('.app>.overlay button:not([disabled])')
      if (first) {
        first.focus({ preventScroll: true })
        focused = true
        observer?.disconnect()
        observer = null
      }
    }
    focusOverlay()
    if (!focused) {
      const appEl = document.querySelector('.app')
      if (appEl) {
        observer = new MutationObserver(focusOverlay)
        observer.observe(appEl, { childList: true, subtree: true })
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (revealOpenRef.current) return
        closeOverlay()
      }
      if (e.key === 'Tab') {
        const panel = document.querySelector('.app>.overlay')
        const nodes = Array.from(
          panel?.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([disabled]),textarea,a[href],summary,[tabindex="0"]',
          ) ?? [],
        ).filter((n) => n.offsetParent !== null)
        const first = nodes[0],
          last = nodes[nodes.length - 1]
        if (first && last) {
          if (e.shiftKey && (!panel?.contains(document.activeElement) || document.activeElement === first)) {
            e.preventDefault()
            last.focus()
          }
          if (!e.shiftKey && (!panel?.contains(document.activeElement) || document.activeElement === last)) {
            e.preventDefault()
            first.focus()
          }
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      observer?.disconnect()
      if (main) main.inert = false
      if (nav) nav.inert = false
      trigger?.focus({ preventScroll: true })
    }
  }, [open, closeOverlay])

  return (
    <div className="app" data-member={activeId} data-closing={closing}>
      <div className="safe-top" />
      <main className="scroll" ref={mainRef}>
        <Suspense
          fallback={
            <div className="route-loading" role="status">
              {t('Opening your learning space…')}
            </div>
          }
        >
          {tab === 'home' && (
            <Home
              onSession={(lesson, node) => setOverlay({ kind: 'path', lesson, node })}
              onLesson={(lesson) => setOverlay({ kind: 'lesson', lesson })}
              onBrowse={() => setTab('learn')}
              onPlacement={() => setOverlay({ kind: 'review', placement: true })}
              onReview={() => setOverlay({ kind: 'review' })}
              onTrail={() => setOverlay({ kind: 'saved' })}
              onKerjaSession={(chapter, node) => setOverlay({ kind: 'kerja', chapter, node })}
              onJiaochengSession={(lesson, node) => setOverlay({ kind: 'jiaocheng', lesson, node })}
              onJiaochengMidterm={(course, mode) => setOverlay({ kind: 'jiaocheng-midterm', course, mode })}
              onMagangSession={(chapter, node) => setOverlay({ kind: 'magang', chapter, node })}
              onInterviewSession={(chapter, node) => setOverlay({ kind: 'interview', chapter, node })}
              onBooksSession={(part, index) => setOverlay({ kind: 'books', part, index, node: 'lesson' })}
              onJiayinSession={(unit, stage) => setOverlay({ kind: 'jiayin', unit, stage })}
              onHsk1Unit={(unit, node) => setOverlay({ kind: 'hsk1-unit', unit, node })}
              onHsk1Tones={(track) => setOverlay({ kind: 'hsk1-tones', track })}
              onHsk1Recall={() => setOverlay({ kind: 'hsk1-recall' })}
              onProgress={() => setTab('stats')}
              onOpenOnboarding={() => setOnboardingOpen(true)}
              onOpenSaveProgress={() => setSaveProgressOpen(true)}
              onOpenAccountSwitch={() => setAccountModalOpen(true)}
              onOpenCouple={(sub, cs) => openCouple(sub ?? 'ping', Boolean(cs))}
              onStartRescue={(rescueId, senderName) => setOverlay({ kind: 'rescue', rescueId, senderName })}
              onOpenScene={(sceneId) => setOverlay({ kind: 'scene', sceneId })}
              onOpenSceneHub={() => setOverlay({ kind: 'scene-hub' })}
              onOpenReflex={() => setOverlay({ kind: 'reflex' })}
              onOpenSongs={() => setOverlay({ kind: 'song-hub' })}
              onOpenSong={(songId) => setOverlay({ kind: 'song', songId })}
              onPriorityDrill={(words, title) => setOverlay({ kind: 'review', words, title })}
              coupleRoom={coupleRoom}
            />
          )}
          {tab === 'couple' && (
            <Couple
              initialSubTab={coupleSubTab}
              autoOpenCoStudy={autoCoStudy}
              onStartStudy={() => {
                setAutoCoStudy(false)
                setOverlay(member.track === 'hsk1' ? { kind: 'hsk1-recall' } : { kind: 'review' })
              }}
              onStartRescue={(rescueId, senderName) => setOverlay({ kind: 'rescue', rescueId, senderName })}
              onRoomUpdated={(snap) => setCoupleRoom(snap)}
            />
          )}
          {tab === 'learn' && (
            <Learn
              onLesson={(lesson) => setOverlay({ kind: 'lesson', lesson })}
              onVocab={() => setOverlay({ kind: 'vocab' })}
              onListening={() => setOverlay({ kind: 'listening' })}
              onCompose={() => setOverlay({ kind: 'composition' })}
              onPlay={(lesson, node) => setOverlay({ kind: 'path', lesson, node })}
              onKerjaPlay={(chapter, node) => setOverlay({ kind: 'kerja', chapter, node })}
              onJiaochengPlay={(lesson, node) => setOverlay({ kind: 'jiaocheng', lesson, node })}
              onJiaochengMidterm={(course, mode) => setOverlay({ kind: 'jiaocheng-midterm', course, mode })}
              onMagangPlay={(chapter, node) => setOverlay({ kind: 'magang', chapter, node })}
              onInterviewPlay={(chapter, node) => setOverlay({ kind: 'interview', chapter, node })}
              onBooksPlay={(part, index) => setOverlay({ kind: 'books', part, index, node: 'lesson' })}
              onJiayinPlay={(unit, stage) => setOverlay({ kind: 'jiayin', unit, stage })}
              onHsk1Unit={(unit, node) => setOverlay({ kind: 'hsk1-unit', unit, node })}
              onHsk1Tones={(track) => setOverlay({ kind: 'hsk1-tones', track })}
              onHsk1Recall={() => setOverlay({ kind: 'hsk1-recall' })}
              onOpenSceneHub={() => setOverlay({ kind: 'scene-hub' })}
              onOpenReflex={() => setOverlay({ kind: 'reflex' })}
              onOpenSongs={() => setOverlay({ kind: 'song-hub' })}
              onPriorityDrill={(words, title) => setOverlay({ kind: 'review', words, title })}
              isNodeDone={(lesson, node) => store.isNodeDone(lesson, node)}
            />
          )}
          {tab === 'stats' && (
            <Progress
              onLearn={() => setTab('learn')}
              onReview={(words, title) => setOverlay({ kind: 'review', words, title })}
              onHsk1Recall={() => setOverlay({ kind: 'hsk1-recall' })}
              onOpenCouple={() => openCouple('ping')}
            />
          )}
          {tab === 'profile' && (
            <Profile
              onOpenOnboarding={() => setOnboardingOpen(true)}
              onOpenWhatsNew={() => setWhatsNewOpen(true)}
              onOpenSaveProgress={() => setSaveProgressOpen(true)}
              onOpenAccountSwitch={() => setAccountModalOpen(true)}
            />
          )}
        </Suspense>
      </main>

      <BottomNav
        ref={navRef}
        tab={tab}
        onTabChange={setTab}
        syncStatus={store.syncStatus}
        coupleUnread={coupleRoom?.unreadCount ?? 0}
        partnerOnline={Boolean(coupleRoom?.presence.partnerOnline)}
        onSyncNow={() => {
          setSaveProgressOpen(true)
        }}
      />
      <AudioStatus hidden={open} />
      <Suspense
        fallback={
          <div className="overlay route-loading" role="status">
            {t('Opening your learning space…')}
          </div>
        }
      >
        {overlay?.kind === 'lesson' && (
          <LessonFlow
            lesson={overlay.lesson}
            startStep={overlay.startStep}
            onWords={(words, title) => setOverlay({ kind: 'review', words, title })}
            onOpenScene={(sceneId) => setOverlay({ kind: 'scene', sceneId })}
            onOpenSong={(songId) => setOverlay({ kind: 'song', songId })}
            onClose={closeOverlay}
          />
        )}
        {(overlay?.kind === 'path' || overlay?.kind === 'words') && (
          <WordsSession
            lesson={overlay.lesson}
            node={overlay.kind === 'path' ? overlay.node : (overlay.node ?? 't1')}
            onOpenScene={(sceneId) => setOverlay({ kind: 'scene', sceneId })}
            onOpenSong={(songId) => setOverlay({ kind: 'song', songId })}
            onOpenReflex={() => setOverlay({ kind: 'reflex' })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'kerja' && (
          <KerjaSession
            chapter={overlay.chapter}
            node={overlay.node}
            onOpenScene={(sceneId) => setOverlay({ kind: 'scene', sceneId })}
            onOpenSong={(songId) => setOverlay({ kind: 'song', songId })}
            onOpenReflex={() => setOverlay({ kind: 'reflex' })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'jiaocheng' && (
          <JiaochengSession
            lesson={overlay.lesson}
            node={overlay.node}
            onOpenScene={(sceneId) => setOverlay({ kind: 'scene', sceneId })}
            onOpenSong={(songId) => setOverlay({ kind: 'song', songId })}
            onOpenReflex={() => setOverlay({ kind: 'reflex' })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'jiaocheng-midterm' && (
          <JiaochengMidterm
            initialCourse={overlay.course}
            initialMode={overlay.mode}
            onOpenRecall={(words, title) => setOverlay({ kind: 'review', words, title })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'magang' && (
          <MagangSession chapter={overlay.chapter} node={overlay.node} onClose={closeOverlay} />
        )}
        {overlay?.kind === 'interview' && (
          <InterviewSession chapter={overlay.chapter} node={overlay.node} onClose={closeOverlay} />
        )}
        {overlay?.kind === 'books' && (
          <BooksSession
            part={overlay.part}
            index={overlay.index}
            node={overlay.node}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'jiayin' && (
          <JiayinSession
            key={`${overlay.unit}:${overlay.stage}`}
            unit={overlay.unit}
            stage={overlay.stage}
            onClose={closeOverlay}
            onPlay={(unit, stage) => setOverlay({ kind: 'jiayin', unit, stage })}
          />
        )}
        {overlay?.kind === 'review' && (
          <ReviewFlow
            placement={overlay.placement}
            words={overlay.words}
            title={overlay.title}
            initialMode={overlay.initialMode}
            onOpenScene={(sceneId) => setOverlay({ kind: 'scene', sceneId })}
            onOpenSong={(songId) => setOverlay({ kind: 'song', songId })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'scene-hub' && (
          <SceneHub
            onSelectScene={(scene) => setOverlay({ kind: 'scene', sceneId: scene.id })}
            onStartReflex={() => setOverlay({ kind: 'reflex' })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'scene' && SCENES_BY_ID[overlay.sceneId] && (
          <SceneSession
            key={overlay.sceneId}
            scene={SCENES_BY_ID[overlay.sceneId]}
            onStartReflex={() => setOverlay({ kind: 'reflex' })}
            onPracticeWords={(words, title) =>
              setOverlay({ kind: 'review', words, title, initialMode: 'reflex' })
            }
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'reflex' && (
          <ReflexDrill
            onPracticeWeakWords={(words, title) =>
              setOverlay({ kind: 'review', words, title, initialMode: 'reflex' })
            }
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'song-hub' && (
          <SongHub
            onSelectSong={(song) => setOverlay({ kind: 'song', songId: song.id, fromHub: true })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'song' && resolveMediaLessonById(overlay.songId) && (
          <SongPlayer
            key={overlay.songId}
            song={resolveMediaLessonById(overlay.songId)!}
            onPracticeWords={(words, title) => setOverlay({ kind: 'review', words, title })}
            onClose={() => {
              if (overlay.fromHub) {
                stopSpeech()
                setOverlay({ kind: 'song-hub' })
              } else {
                closeOverlay()
              }
            }}
          />
        )}
        {overlay?.kind === 'character' && <CharacterOverlay char={overlay.char} onClose={closeOverlay} />}
        {overlay?.kind === 'drill' && (
          <DrillFlow words={overlay.words} title={overlay.title} onClose={closeOverlay} />
        )}
        {overlay?.kind === 'saved' && (
          <SavedWords
            onPlacement={(words) => setOverlay({ kind: 'review', words, placement: true })}
            onDrill={(words, title) => setOverlay({ kind: 'drill', words, title })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'vocab' && <VocabBrowser onClose={closeOverlay} />}
        {overlay?.kind === 'listening' && <HskListening onClose={closeOverlay} />}
        {overlay?.kind === 'composition' && <HskComposition onClose={closeOverlay} />}
        {overlay?.kind === 'hsk1-unit' && (
          <Hsk1SessionOverlay
            key={`h1u-${overlay.unit}-${overlay.node ?? 'kenali'}`}
            unitNumber={overlay.unit}
            initialNode={overlay.node}
            onOpenScene={(sceneId) => setOverlay({ kind: 'scene', sceneId })}
            onOpenSong={(songId) => setOverlay({ kind: 'song', songId })}
            onOpenReflex={() => setOverlay({ kind: 'reflex' })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'hsk1-tones' && (
          <Hsk1ToneLabOverlay
            key={`h1t-${overlay.track ?? 'tones'}`}
            initialTrack={overlay.track}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'hsk1-recall' && (
          <Hsk1RecallOverlay
            onOpenScene={(sceneId) => setOverlay({ kind: 'scene', sceneId })}
            onOpenSong={(songId) => setOverlay({ kind: 'song', songId })}
            onOpenReflex={() => setOverlay({ kind: 'reflex' })}
            onClose={closeOverlay}
          />
        )}
        {overlay?.kind === 'rescue' && (
          <CoupleStreakRescueOverlay
            rescueId={overlay.rescueId}
            senderName={overlay.senderName}
            onDone={() => {
              void refreshCoupleRoom()
            }}
            onClose={closeOverlay}
          />
        )}
      </Suspense>
      <OnboardingModal
        open={onboardingOpen && !open}
        onClose={() => {
          markOnboardingDone(activeId)
          setOnboardingOpen(false)
        }}
      />
      <SaveProgressModal
        open={saveProgressOpen}
        onClose={() => setSaveProgressOpen(false)}
        onOpenAccountSwitch={() => setAccountModalOpen(true)}
        onOpenCloudLogin={isAuthEnabled ? () => setAuthModalOpen(true) : undefined}
      />
      {accountModalOpen && (
        <CoupleAuthGate
          onUnlocked={() => setAccountModalOpen(false)}
          onClose={() => setAccountModalOpen(false)}
        />
      )}
      {authModalOpen && <AuthScreen onClose={() => setAuthModalOpen(false)} />}
      {(swUpdateReady || unseenReleaseBanner) &&
        !whatsNewOpen &&
        !onboardingOpen &&
        !saveProgressOpen &&
        !accountModalOpen &&
        !authModalOpen &&
        !open &&
        !revealPayload && (
          <div className="wn-update-pill-wrap" role="status">
            <button
              type="button"
              className="wn-update-pill-open"
              onClick={() => {
                setSwUpdateReady(false)
                setUnseenReleaseBanner(false)
                setWhatsNewOpen(true)
              }}
            >
              <span>✨ Baru {getLatestRelease().versionShort} · Lihat pembaruan</span>
            </button>
            <button
              type="button"
              className="wn-update-pill-dismiss"
              aria-label="Tutup pemberitahuan pembaruan"
              onClick={dismissReleaseBanner}
            >
              ✕
            </button>
          </div>
        )}
      <WhatsNewSheet
        open={whatsNewOpen && !revealPayload}
        onClose={closeWhatsNew}
        onNavigate={navigateFromWhatsNew}
      />
      <BeastRevealOverlay
        payload={revealPayload}
        muted={beastPrefs.revealMuted}
        onToggleMute={() => writeBeastPrefs({ revealMuted: !beastPrefs.revealMuted })}
        onClose={() => setRevealPayload(null)}
      />
    </div>
  )
}

/** Loads the signed-in user's progress before mounting the store, so the app
 *  starts from their server state rather than flashing a blank/local one. */
function AuthedStore({ userId, children }: { userId: string; children: React.ReactNode }) {
  const [initial, setInitial] = useState<Persisted | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchProgress(userId).then((server) => {
      if (cancelled) return
      // Merge account-local evidence with the server; never replace newer offline work.
      if (server) {
        try {
          const key = progressKey(userId) + '.server-before-v2'
          if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(server))
        } catch {
          /* The store blocks new writes if storage cannot preserve a backup. */
        }
      }
      setInitial(server ? mergeProgress(load(userId), normalize(server as Partial<Persisted>)) : load(userId))
    })
    return () => {
      cancelled = true
    }
  }, [userId])

  if (!initial) return <Splash />
  return (
    <StoreProvider key={userId} userId={userId} initial={initial}>
      {children}
    </StoreProvider>
  )
}

function Splash() {
  return (
    <div className="app">
      <div style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
        <div className="avatar" style={{ width: 84, height: 84, borderRadius: 28, fontSize: 34 }}>
          语
        </div>
      </div>
    </div>
  )
}

function Root({ cloudProfile }: { cloudProfile: string }) {
  const { ready, session } = useAuth()
  // Zero-friction learning: never force-block learners behind a full-screen login wall.
  // Progress auto-saves quietly to localStorage; cloud account sign-in is opt-in via Simpan Progress / Profile.
  if (!isAuthEnabled || !ready || !session) {
    return (
      <StoreProvider cloudProfile={cloudProfile}>
        <Shell />
      </StoreProvider>
    )
  }
  return (
    <AuthedStore userId={session.user.id}>
      <Shell />
    </AuthedStore>
  )
}

export default function App() {
  const bootInitRef = useRef(false)
  if (!bootInitRef.current) {
    bootInitRef.current = true
    if (typeof localStorage !== 'undefined') {
      enforceRenitaResetEpoch(localStorage, progressKey())
      if (isQaSandboxMode()) {
        const trackOverride = readQaSandboxTrackOverride()
        if (trackOverride) {
          switchCoupleWorkspace(trackOverride === 'hsk1' ? 'renita' : 'richie', localStorage, {
            syncPush: false,
          })
        }
      }
    }
  }
  const { activeId, member } = useCoupleProfile()
  useEffect(() => {
    if (typeof document === 'undefined') return
    document.documentElement.dataset.member = activeId
    document.body.dataset.member = activeId
  }, [activeId])
  return (
    <AuthProvider>
      <CourseProvider key={`course-${activeId}`}>
        <Root key={`root-${activeId}`} cloudProfile={member.cloudProfile} />
      </CourseProvider>
    </AuthProvider>
  )
}
