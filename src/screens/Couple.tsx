import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { CouplePushCard } from '../components/CouplePushCard'
import { Fireworks } from '../components/Fireworks'
import { HearButton } from '../components/Hear'
import { RefreshIcon } from '../components/Icons'
import { StudyMusic } from '../components/StudyMusic'
import { evaluateBeastProgress, getTrainerAssetSrc, LEGENDARY_BEASTS } from '../lib/beastEngine'
import {
  BILINGUAL_PRESETS,
  buildSmartReminderSuggestion,
  CHALLENGE_ENVELOPE_PRESETS,
  computeCoopProgress,
  computeTwinFlame,
  COUPLE_REACTIONS,
  COUPLE_STAGES,
  GIFT_ENVELOPE_PRESETS,
  PING_MODES,
  VOICE_FEEDBACK_BADGES,
  VOICE_PROMPTS,
  type PingMode,
} from '../lib/couplePlayground'
import { COUPLE_MEMBERS, getPartnerId, useCoupleProfile } from '../lib/coupleProfile'
import {
  collapseDuplicateCoupleEvents,
  createCoupleEnvelope,
  fetchCoupleRoom,
  fetchPartnerSnapshot,
  isSandboxCoupleMode,
  markCoupleMessagesRead,
  resolveCoupleSender,
  selectCoupleStage,
  sendCoupleMessage,
  sendCouplePresence,
  sendCoupleVoiceNote,
  sendStreakRescue,
  sendVoiceNoteFeedback,
  solveCoupleEnvelope,
  startCoStudySession,
  toggleCoupleReaction,
  updateCoStudySession,
  type CoupleEnvelope,
  type CoupleEvent,
  type CoupleRoomSnapshot,
  type PartnerSnapshot,
} from '../lib/coupleSync'
import { readHsk1Progress, subscribeHsk1Progress } from '../lib/hsk1'
import { readHistory } from '../lib/history'
import { playComplete, playCorrect, playWrong } from '../lib/sfx'
import { speak, unlockSpeech } from '../lib/speech'
import { STUDY_TRACKS, studyMusicPlayer } from '../lib/studyMusic'
import { DAILY_GOAL, dayKey, useStore } from '../store/store'
import '../styles/couple-sanctuary.css'

export type CoupleSubTab = 'ping' | 'play' | 'coop'

const SHORT_FEEDBACK: Record<string, string> = {
  '🌟 Nada sempurna!': '🌟 Pas!',
  '🎯 Nada 3-nya sedikit lagi!': '🎯 Nada 3',
  '💪 Latih pelan sekali lagi ya!': '💪 Ulangi',
  '❤️ Suaramu bikin semangat!': '❤️ Keren',
}

function formatAgo(ts: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000))
  if (diffSec < 45) return 'baru saja'
  const min = Math.floor(diffSec / 60)
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}j`
  return `${Math.floor(h / 24)}h`
}

function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

function formatStudyDateShort(targetMs: number, nowMs: number): string {
  const diffMin = Math.round((targetMs - nowMs) / 60_000)
  const d = new Date(targetMs)
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (diffMin <= 0) return `Sekarang · ${hhmm}`
  if (diffMin < 60) return `${diffMin}m lagi · ${hhmm}`
  const h = Math.floor(diffMin / 60)
  const m = diffMin % 60
  return `${h}j ${m}m · ${hhmm}`
}

function nextClockTimestamp(hour: number, minute: number): number {
  const now = new Date()
  const target = new Date(now)
  target.setHours(hour, minute, 0, 0)
  if (target.getTime() <= now.getTime() + 60_000) {
    target.setDate(target.getDate() + 1)
  }
  return target.getTime()
}

function sumWeeklyCardsFromLog(log: Record<string, { cards?: number; lessons?: number }>): number {
  let total = 0
  const now = Date.now()
  for (let i = 0; i < 7; i++) {
    const k = dayKey(now - i * 86_400_000)
    total += log[k]?.cards ?? 0
  }
  return total
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return ''
  }
  const candidates = ['audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm']
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? ''
}

function kindEmoji(kind: CoupleEvent['kind']): string {
  switch (kind) {
    case 'call':
      return '🔔'
    case 'remind':
      return '⏰'
    case 'cheer':
      return '💛'
    case 'study_date':
      return '🗓️'
    case 'evolution':
      return '🐉'
    case 'milestone':
    case 'session':
      return '✨'
    default:
      return '💬'
  }
}

function ConsistencyRing({ cards, accent }: { cards: number; accent: string }) {
  const pct = Math.min(100, Math.round((cards / DAILY_GOAL) * 100))
  const r = 16
  const c = 2 * Math.PI * r
  const offset = c * (1 - pct / 100)
  return (
    <div className="cs-ring" aria-label={`${cards} dari ${DAILY_GOAL} hari ini`}>
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r={r} className="cs-ring-track" />
        <circle
          cx="20"
          cy="20"
          r={r}
          className="cs-ring-fill"
          style={{ stroke: accent, strokeDasharray: c, strokeDashoffset: offset }}
        />
      </svg>
      <span>{cards}/{DAILY_GOAL}</span>
    </div>
  )
}

export function Couple({
  initialSubTab = 'ping',
  autoOpenCoStudy = false,
  onStartStudy,
  onStartRescue,
  onRoomUpdated,
}: {
  initialSubTab?: CoupleSubTab
  autoOpenCoStudy?: boolean
  onStartStudy: () => void
  onStartRescue: (rescueId?: string | null, senderName?: string) => void
  onRoomUpdated?: (room: CoupleRoomSnapshot) => void
}) {
  const s = useStore()
  const { activeId, member, partner, names } = useCoupleProfile()
  const partnerId = getPartnerId(activeId)

  const [subTab, setSubTab] = useState<CoupleSubTab>(autoOpenCoStudy ? 'play' : initialSubTab)
  const [room, setRoom] = useState<CoupleRoomSnapshot | null>(null)
  const [partnerSnap, setPartnerSnap] = useState<PartnerSnapshot | null>(null)
  const [hsk1Progress, setHsk1Progress] = useState(readHsk1Progress)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [toast, setToast] = useState<string | null>(null)
  const [fireworksToken, setFireworksToken] = useState(0)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const [pingMode, setPingMode] = useState<PingMode>('cheer')
  const [messageText, setMessageText] = useState('')

  const defaultEnvMode: 'gift' | 'challenge' = activeId === 'richie' ? 'gift' : 'challenge'
  const [envMode, setEnvMode] = useState<'gift' | 'challenge'>(defaultEnvMode)
  const [envPresetIdx, setEnvPresetIdx] = useState(0)
  const [envSecretNote, setEnvSecretNote] = useState('')
  const [openedEnvelopeId, setOpenedEnvelopeId] = useState<string | null>(null)
  const [challengeInput, setChallengeInput] = useState('')
  const [envFeedback, setEnvFeedback] = useState<string | null>(null)

  const [selectedTrackId, setSelectedTrackId] = useState(STUDY_TRACKS[0]?.id ?? 'lofi')
  const [coDurationSec, setCoDurationSec] = useState(600)

  const [voicePromptIdx, setVoicePromptIdx] = useState(0)
  const [recording, setRecording] = useState(false)
  const [recSeconds, setRecSeconds] = useState(0)
  const [draftVoice, setDraftVoice] = useState<{ dataUrl: string; mimeType: string; durationSec: number } | null>(null)
  const [voiceCaption, setVoiceCaption] = useState('')
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recTimerRef = useRef<number | null>(null)
  const recStartRef = useRef<number>(0)

  useEffect(() => subscribeHsk1Progress(setHsk1Progress), [])

  useEffect(() => {
    setEnvMode(activeId === 'richie' ? 'gift' : 'challenge')
    setEnvPresetIdx(0)
    setVoicePromptIdx(0)
  }, [activeId])

  useEffect(() => {
    if (autoOpenCoStudy) setSubTab('play')
    else if (initialSubTab) setSubTab(initialSubTab)
  }, [initialSubTab, autoOpenCoStudy])

  const showToast = useCallback((msg: string) => setToast(msg), [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2800)
    return () => window.clearTimeout(timer)
  }, [toast])

  const refreshAll = useCallback(async () => {
    const [nextRoom, nextPartner] = await Promise.all([
      fetchCoupleRoom(activeId),
      fetchPartnerSnapshot(partnerId),
    ])
    setRoom(nextRoom)
    onRoomUpdated?.(nextRoom)
    if (nextPartner) setPartnerSnap(nextPartner)
  }, [activeId, partnerId, onRoomUpdated])

  useEffect(() => {
    void refreshAll()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshAll()
    }, 7000)
    return () => window.clearInterval(timer)
  }, [refreshAll])

  useEffect(() => {
    const beat = () => {
      void sendCouplePresence({
        member: activeId,
        page: 'couple',
        activity: 'Di Berdua',
        visitingPartner: true,
      })
    }
    beat()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') beat()
    }, 15_000)
    const onHide = () => {
      void sendCouplePresence({ member: activeId, page: 'couple', visitingPartner: false, leaving: true })
    }
    window.addEventListener('pagehide', onHide)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', onHide)
      onHide()
    }
  }, [activeId])

  useEffect(() => {
    if (subTab === 'ping' && room && room.unreadCount > 0) {
      void markCoupleMessagesRead(activeId).then(() => {
        setRoom((prev) => {
          if (!prev) return prev
          const updated = { ...prev, unreadCount: 0 }
          onRoomUpdated?.(updated)
          return updated
        })
      })
    }
  }, [subTab, room?.unreadCount, activeId, onRoomUpdated])

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    return () => {
      if (recTimerRef.current) window.clearInterval(recTimerRef.current)
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
      } catch {
        /* ignore */
      }
      streamRef.current?.getTracks().forEach((tr) => tr.stop())
    }
  }, [])

  const todayK = dayKey(nowTick)
  const myEval = useMemo(
    () =>
      evaluateBeastProgress({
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
        hsk1Progress,
        todayKey: todayK,
        nowMs: nowTick,
      }),
    [member.track, s.mastery, s.cards, s.lessonsDone, s.pathDone, s.streak, s.xp, s.log, s.learnerGraph, hsk1Progress, todayK, nowTick],
  )

  const myTodayCards = s.log[todayK]?.cards ?? 0
  const partnerTodayCards = partnerSnap?.todayCards ?? 0
  const myWeeklyCards = useMemo(() => sumWeeklyCardsFromLog(s.log), [s.log])

  const richieLog = activeId === 'richie' ? s.log : (partnerSnap?.log ?? {})
  const renitaLog = activeId === 'renita' ? s.log : (partnerSnap?.log ?? {})
  const twinFlame = useMemo(
    () => computeTwinFlame({ richieLog, renitaLog, todayKey: todayK, nowMs: nowTick }),
    [richieLog, renitaLog, todayK, nowTick],
  )

  const richieWeekly = activeId === 'richie' ? myWeeklyCards : (partnerSnap?.weeklyCards ?? 0)
  const renitaWeekly = activeId === 'renita' ? myWeeklyCards : (partnerSnap?.weeklyCards ?? 0)
  const coopProgress = useMemo(
    () =>
      computeCoopProgress({
        richieWeeklySteps: richieWeekly,
        renitaWeeklySteps: renitaWeekly,
        bonusSteps: room?.coop.bonusSteps ?? 0,
        twinStreakDays: twinFlame.twinStreakDays,
        savedUnlocked: room?.coop.unlockedStages ?? ['default-sanctuary'],
      }),
    [richieWeekly, renitaWeekly, room?.coop.bonusSteps, room?.coop.unlockedStages, twinFlame.twinStreakDays],
  )

  const activeStage = useMemo(() => {
    const wanted = room?.coop.selectedStageId ?? 'default-sanctuary'
    return COUPLE_STAGES.find((st) => st.id === wanted) ?? COUPLE_STAGES[0]
  }, [room?.coop.selectedStageId])

  const smartReminder = useMemo(
    () =>
      buildSmartReminderSuggestion({
        partnerName: partner.name,
        partnerTrack: partner.track,
        partnerTodayCards,
        partnerDueCount: partnerSnap?.dueCardsCount ?? 0,
        twinStreakDays: twinFlame.twinStreakDays,
      }),
    [partner.name, partner.track, partnerTodayCards, partnerSnap?.dueCardsCount, twinFlame.twinStreakDays],
  )

  const fighters = useMemo(() => {
    const meCard = {
      id: activeId,
      name: names[activeId],
      trackLabel: member.track === 'hsk4' ? 'HSK 4' : 'HSK 1',
      beast: myEval.beast,
      level: myEval.level,
      todayCards: myTodayCards,
      streak: s.streak,
      online: true,
      peeking: false,
      statusText: '🟢 Online',
    }
    const partnerBeast = partnerSnap?.beast ?? LEGENDARY_BEASTS[0]
    const partnerOnline = Boolean(room?.presence.partnerOnline)
    const partnerPeeking = Boolean(room?.presence.partnerPeeking)
    const partnerCard = {
      id: partnerId,
      name: names[partnerId],
      trackLabel: partner.track === 'hsk4' ? 'HSK 4' : 'HSK 1',
      beast: partnerBeast,
      level: partnerSnap?.level ?? 1,
      todayCards: partnerTodayCards,
      streak: partnerSnap?.streak ?? 0,
      online: partnerOnline,
      peeking: partnerPeeking,
      statusText: partnerPeeking
        ? '👀 Ngintip'
        : partnerOnline
          ? '🟢 Online'
          : room?.presence.partner?.lastSeenAt
            ? formatAgo(room.presence.partner.lastSeenAt, nowTick)
            : 'Offline',
    }
    return activeId === 'richie' ? [meCard, partnerCard] : [partnerCard, meCard]
  }, [activeId, partnerId, names, member.track, partner.track, myEval, myTodayCards, partnerTodayCards, s.streak, partnerSnap, room?.presence, nowTick])

  const activeStudyDate = useMemo(() => {
    const candidates = [room?.presence.me?.studyDateAt, room?.presence.partner?.studyDateAt].filter(
      (v): v is number => typeof v === 'number' && v > nowTick - 15 * 60_000,
    )
    if (!candidates.length) return null
    return Math.min(...candidates)
  }, [room?.presence.me?.studyDateAt, room?.presence.partner?.studyDateAt, nowTick])

  const activeCoStudy = room?.costudy && !room.costudy.completedAt ? room.costudy : null
  const coStudyRemainingSec = activeCoStudy ? Math.max(0, Math.ceil((activeCoStudy.endsAt - nowTick) / 1000)) : 0
  const incomingEnvelopes = useMemo(
    () => (room?.envelopes ?? []).filter((e) => e.targetId === activeId && !e.solvedAt),
    [room?.envelopes, activeId],
  )
  const pendingRescueForMe = useMemo(
    () => (room?.rescues ?? []).find((r) => r.targetId === activeId && r.status === 'pending') ?? null,
    [room?.rescues, activeId],
  )

  const presetsForMode = useMemo(() => BILINGUAL_PRESETS.filter((p) => p.mode === pingMode), [pingMode])
  const envPresets = envMode === 'gift' ? GIFT_ENVELOPE_PRESETS : CHALLENGE_ENVELOPE_PRESETS
  const activeEnvPreset = envPresets[envPresetIdx % envPresets.length]
  const voicePrompts = VOICE_PROMPTS[activeId]
  const activeVoicePrompt = voicePrompts[voicePromptIdx % voicePrompts.length]

  // --- ACTIONS (with client double-tap guard + backend 60s dedupe) ---
  const lastSentRef = useRef<Map<string, number>>(new Map())

  function isRapidDuplicate(sig: string): boolean {
    const prev = lastSentRef.current.get(sig) ?? 0
    if (Date.now() - prev < 3500) return true
    lastSentRef.current.set(sig, Date.now())
    return false
  }

  async function handleCallPartner() {
    if (busyAction) return
    if (isRapidDuplicate(`call:${activeId}`)) {
      showToast('Panggilan baru saja dikirim')
      return
    }
    setBusyAction('call')
    try {
      const res = await sendCoupleMessage({
        from: activeId,
        kind: 'call',
        text: `${names[activeId]} panggil belajar bareng 🔔`,
        zh: '我们一起学习吧！',
        pinyin: 'Wǒmen yīqǐ xuéxí ba!',
        meaning: 'Yuk belajar bareng!',
      })
      if (res.ok) {
        playCorrect()
        showToast(res.deduplicated ? `Baru saja memanggil ${partner.name} · tunggu 1 menit` : `🔔 Memanggil ${partner.name}`)
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSendSmartReminder() {
    if (busyAction) return
    if (isRapidDuplicate(`smart:${activeId}:${smartReminder.text}`)) {
      showToast('Pengingat baru saja dikirim')
      return
    }
    setBusyAction('smart')
    try {
      const res = await sendCoupleMessage({
        from: activeId,
        kind: 'remind',
        text: smartReminder.text,
        zh: smartReminder.zh,
        pinyin: smartReminder.pinyin,
        meaning: smartReminder.meaning,
      })
      if (res.ok) {
        playCorrect()
        showToast(res.deduplicated ? 'Pengingat serupa baru saja dikirim' : `⏰ Terkirim ke ${partner.name}`)
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSendPreset(preset: (typeof BILINGUAL_PRESETS)[number]) {
    if (busyAction) return
    if (isRapidDuplicate(`preset:${activeId}:${preset.id}`)) {
      showToast('Pesan serupa baru saja dikirim')
      return
    }
    setBusyAction(`preset-${preset.id}`)
    try {
      const res = await sendCoupleMessage({
        from: activeId,
        kind: preset.mode,
        text: preset.text,
        zh: preset.zh,
        pinyin: preset.pinyin,
        meaning: preset.meaning,
      })
      if (res.ok) {
        playCorrect()
        showToast(res.deduplicated ? 'Pesan sama baru saja terkirim (tunggu 1 menit)' : `Terkirim: ${preset.zh}`)
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSendCustomMessage(e: FormEvent) {
    e.preventDefault()
    const clean = messageText.trim()
    if (!clean || busyAction) return
    if (isRapidDuplicate(`say:${activeId}:${clean.toLowerCase()}`)) {
      showToast('Pesan sama baru saja dikirim')
      return
    }
    setBusyAction('send')
    try {
      const res = await sendCoupleMessage({
        from: activeId,
        kind: pingMode,
        text: clean,
      })
      if (res.ok) {
        playCorrect()
        setMessageText('')
        showToast(res.deduplicated ? 'Pesan sama baru saja terkirim' : 'Terkirim')
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSetStudyDate(targetMs: number, label: string) {
    if (busyAction) return
    if (isRapidDuplicate(`date:${activeId}:${label}`)) {
      showToast('Janjian baru saja dibuat')
      return
    }
    setBusyAction('date')
    try {
      const res = await sendCoupleMessage({
        from: activeId,
        kind: 'study_date',
        text: `Janjian belajar ${label}`,
        zh: '我们约好一起学习！',
        pinyin: 'Wǒmen yuēhǎo yīqǐ xuéxí!',
        meaning: 'Janjian belajar bareng',
        studyDateAt: targetMs,
      })
      if (res.ok) {
        playCorrect()
        showToast(res.deduplicated ? `Janjian ${label} sudah aktif` : `🗓️ Janjian ${label}`)
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleToggleReaction(messageId: string, emoji: string) {
    const updated = await toggleCoupleReaction(activeId, messageId, emoji)
    if (updated) {
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) => (m.id === messageId ? updated : m)),
            }
          : prev,
      )
    }
  }

  async function handleCreateEnvelope() {
    setBusyAction('env-create')
    try {
      const note = envSecretNote.trim() || activeEnvPreset.secretNote
      const created = await createCoupleEnvelope({
        from: activeId,
        mode: envMode,
        zh: activeEnvPreset.zh,
        pinyin: activeEnvPreset.pinyin,
        meaning: activeEnvPreset.meaning,
        secretNote: note,
        options: activeEnvPreset.options,
        answerIndex: activeEnvPreset.answerIndex,
      })
      if (created) {
        playCorrect()
        setEnvSecretNote('')
        showToast(`🧧 Amplop "${created.zh}" terkirim`)
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSolveGift(env: CoupleEnvelope, pickedIndex: number) {
    setBusyAction(`env-${env.id}`)
    setEnvFeedback(null)
    try {
      const res = await solveCoupleEnvelope({ member: activeId, envelopeId: env.id, pickedIndex })
      if (res.correct) {
        playComplete()
        setFireworksToken((n) => n + 1)
        s.awardXp(25)
        setEnvFeedback(`✓ "${env.secretNote}"`)
        await refreshAll()
      } else {
        playWrong()
        setEnvFeedback('Coba lagi!')
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSolveChallenge(env: CoupleEnvelope, e: FormEvent) {
    e.preventDefault()
    if (!challengeInput.trim()) return
    setBusyAction(`env-${env.id}`)
    setEnvFeedback(null)
    try {
      const res = await solveCoupleEnvelope({
        member: activeId,
        envelopeId: env.id,
        answer: challengeInput.trim(),
      })
      if (res.correct) {
        playComplete()
        setFireworksToken((n) => n + 1)
        s.awardXp(35)
        setEnvFeedback(`✓ Benar! "${env.secretNote}"`)
      } else {
        playWrong()
        setEnvFeedback(`Jawaban: ${env.zh} (${env.pinyin})`)
      }
      setChallengeInput('')
      await refreshAll()
    } finally {
      setBusyAction(null)
    }
  }

  async function handleStartCoStudy() {
    setBusyAction('costudy-start')
    try {
      const session = await startCoStudySession(activeId, selectedTrackId, coDurationSec)
      if (session) {
        studyMusicPlayer().choose(selectedTrackId, { autoplay: true })
        playCorrect()
        showToast('🎧 Sesi dimulai')
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleJoinCoStudy() {
    if (!activeCoStudy) return
    setBusyAction('costudy-join')
    try {
      studyMusicPlayer().choose(activeCoStudy.trackId, { autoplay: true })
      await updateCoStudySession('costudy_join', { member: activeId, status: 'Gabung 🎧' })
      playCorrect()
      showToast('🎧 Musik sinkron')
      await refreshAll()
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCoStudyStep() {
    if (!activeCoStudy) return
    setBusyAction('costudy-step')
    try {
      await updateCoStudySession('costudy_progress', { member: activeId, cardsDelta: 1, status: 'Fokus 🔥' })
      s.practiceLog()
      playCorrect()
      await refreshAll()
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCompleteCoStudy() {
    if (!activeCoStudy) return
    setBusyAction('costudy-done')
    try {
      await updateCoStudySession('costudy_complete', { member: activeId })
      s.awardXp(50)
      playComplete()
      setFireworksToken((n) => n + 1)
      showToast('🎉 +50 XP · +15 Misi')
      await refreshAll()
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSelectStage(stageId: string) {
    setBusyAction(`stage-${stageId}`)
    try {
      const updated = await selectCoupleStage(stageId, coopProgress.unlockedStages, activeId)
      if (updated) {
        playCorrect()
        setFireworksToken((n) => n + 1)
        const chosen = COUPLE_STAGES.find((st) => st.id === stageId)
        showToast(`Tema: ${chosen?.shortName ?? stageId}`)
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleStartVoiceRecord() {
    setVoiceError(null)
    setDraftVoice(null)
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError('Browser belum mendukung rekam suara.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const mimeType = pickRecorderMimeType()
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      recorderRef.current = recorder
      const chunks: Blob[] = []

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data)
      }
      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop())
        streamRef.current = null
        if (recTimerRef.current) {
          window.clearInterval(recTimerRef.current)
          recTimerRef.current = null
        }
        setRecording(false)
        const resolvedMime = recorder.mimeType || mimeType || 'audio/mp4'
        const blob = new Blob(chunks, { type: resolvedMime })
        if (blob.size < 200) {
          setVoiceError('Rekaman terlalu singkat.')
          return
        }
        if (blob.size > 270_000) {
          setVoiceError('Maksimal 10 detik.')
          return
        }
        const reader = new FileReader()
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : ''
          if (dataUrl) {
            const elapsed = Math.max(1, Math.min(10, Math.round((Date.now() - recStartRef.current) / 1000)))
            setDraftVoice({ dataUrl, mimeType: resolvedMime, durationSec: elapsed })
          }
        }
        reader.readAsDataURL(blob)
      }

      recStartRef.current = Date.now()
      setRecSeconds(0)
      setRecording(true)
      recorder.start()
      recTimerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - recStartRef.current) / 1000)
        setRecSeconds(sec)
        if (sec >= 10 && recorder.state === 'recording') recorder.stop()
      }, 250)
    } catch {
      setVoiceError('Izinkan mikrofon di browser.')
    }
  }

  function handleStopVoiceRecord() {
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop()
    }
  }

  async function handleSendVoiceNote() {
    if (!draftVoice) return
    setBusyAction('vn-send')
    try {
      const sent = await sendCoupleVoiceNote({
        from: activeId,
        mimeType: draftVoice.mimeType,
        audioData: draftVoice.dataUrl,
        durationSec: draftVoice.durationSec,
        promptZh: activeVoicePrompt.zh,
        caption: voiceCaption.trim() || activeVoicePrompt.pinyin,
      })
      if (sent) {
        playCorrect()
        setDraftVoice(null)
        setVoiceCaption('')
        showToast('🎙️ Voice note terkirim')
        await refreshAll()
      } else {
        setVoiceError('Gagal kirim. Coba ulangi.')
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleVoiceFeedback(voiceNoteId: string, badge: string) {
    const updated = await sendVoiceNoteFeedback(activeId, voiceNoteId, badge)
    if (updated) {
      playCorrect()
      showToast(SHORT_FEEDBACK[badge] ?? badge)
      await refreshAll()
    }
  }

  async function handleSendRescue() {
    setBusyAction('rescue-send')
    try {
      const r = await sendStreakRescue(activeId, `Rescue 3 kartu (60d) dari ${names[activeId]} 🔥`)
      if (r) {
        playCorrect()
        showToast(`🛡️ Rescue terkirim ke ${partner.name}`)
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  // Single logical action strip (NEVER two stacked yellow boxes, 100% consistent with activeId!)
  const singleStrip = useMemo(() => {
    if (activeCoStudy && subTab !== 'play') {
      return {
        tone: 'costudy',
        label: `🎧 Belajar Bareng · ${formatClock(coStudyRemainingSec)}`,
        cta: 'Masuk',
        onClick: () => setSubTab('play'),
        disabled: false,
      }
    }
    if (pendingRescueForMe) {
      return {
        tone: 'rescue',
        label: `🛡️ Rescue 3 Kartu dari ${partner.name}`,
        cta: 'Mulai 60d',
        onClick: () => onStartRescue(pendingRescueForMe.id, partner.name),
        disabled: false,
      }
    }
    if (myTodayCards === 0) {
      return {
        tone: 'half',
        label: `🔥 Api Kembar · 0/${DAILY_GOAL}`,
        cta: 'Mulai',
        onClick: onStartStudy,
        disabled: false,
      }
    }
    if (partnerTodayCards === 0) {
      return {
        tone: 'half',
        label: `🔥 ${partner.name} belum mulai`,
        cta: busyAction === 'call' ? '…' : '🔔 Panggil',
        onClick: () => void handleCallPartner(),
        disabled: busyAction === 'call',
      }
    }
    return {
      tone: 'lit',
      label: `🔥 Api Kembar · ${Math.max(1, twinFlame.twinStreakDays)} hari`,
      cta: busyAction === 'call' ? '…' : '🔔 Panggil',
      onClick: () => void handleCallPartner(),
      disabled: busyAction === 'call',
    }
  }, [
    activeCoStudy,
    subTab,
    coStudyRemainingSec,
    pendingRescueForMe,
    partner.name,
    onStartRescue,
    myTodayCards,
    onStartStudy,
    partnerTodayCards,
    busyAction,
    twinFlame.twinStreakDays,
  ])

  const coStudyTrack = STUDY_TRACKS.find((tr) => tr.id === activeCoStudy?.trackId) ?? STUDY_TRACKS[0]
  const iJoinedCoStudy = activeCoStudy
    ? activeId === 'richie'
      ? Boolean(activeCoStudy.richieJoinedAt)
      : Boolean(activeCoStudy.renitaJoinedAt)
    : false
  const visibleFeedMessages = useMemo(
    () => collapseDuplicateCoupleEvents(room?.messages ?? []).slice(0, 18),
    [room?.messages],
  )

  return (
    <div className="stack-page couple-page" onPointerDown={() => unlockSpeech()}>
      <Fireworks token={fireworksToken} />

      <header className="cs-topbar">
        <div className="cs-topbar-left">
          <h1 className="h2">Berdua</h1>
          {isSandboxCoupleMode() && <span className="cs-sandbox-pill">QA</span>}
        </div>
        <div className="cs-topbar-right">
          <StudyMusic compact />
          <button
            type="button"
            className="cs-icon-btn"
            aria-label="Segarkan"
            onClick={() => void refreshAll()}
          >
            <RefreshIcon size={16} />
          </button>
        </div>
      </header>

      {toast && (
        <div className="cs-toast" role="status">
          {toast}
        </div>
      )}

      {/* CLEAN HERO: 2 AVATARS + MAX 1 SMART ACTION STRIP */}
      <section className={`cs-arena ${activeStage.themeClass}`} aria-label="Status Berdua">
        <div className="cs-duel-stage">
          {fighters.map((f) => (
            <div
              key={f.id}
              className={`cs-fighter-card${f.id === activeId ? ' is-me' : ''}`}
              style={{ '--cs-fighter-accent': COUPLE_MEMBERS[f.id].accent } as CSSProperties}
            >
              <div className="cs-fighter-top">
                <span className="cs-fighter-badge">{f.trackLabel}</span>
                <ConsistencyRing cards={f.todayCards} accent={COUPLE_MEMBERS[f.id].accent} />
              </div>
              <div className="cs-sprite-pedestal">
                <img
                  src={getTrainerAssetSrc(f.beast, f.id)}
                  alt={f.name}
                  className="cs-sprite-img"
                  onError={(e) => {
                    e.currentTarget.src = '/beasts/v1/beast-02-qilin.webp'
                  }}
                />
              </div>
              <strong className="cs-fighter-name">{f.name}</strong>
              <span className="cs-fighter-meta">
                Lv {f.level} · 🔥 {f.streak}
              </span>
              <span className={`cs-fighter-presence${f.online ? ' is-online' : ''}`}>
                {f.statusText}
              </span>
            </div>
          ))}
        </div>

        <div className={`cs-action-strip is-${singleStrip.tone}`}>
          <strong>{singleStrip.label}</strong>
          <button
            type="button"
            className="cs-strip-cta"
            disabled={singleStrip.disabled}
            onClick={singleStrip.onClick}
          >
            {singleStrip.cta}
          </button>
        </div>
      </section>

      {/* CLEAN 3-TAB SEGMENTED CONTROL */}
      <div className="cs-segments" role="tablist" aria-label="Menu Berdua">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'ping'}
          className={`cs-seg-btn${subTab === 'ping' ? ' is-active' : ''}`}
          onClick={() => setSubTab('ping')}
        >
          <span>Feed</span>
          {(room?.unreadCount ?? 0) > 0 && <b className="cs-seg-badge">{room?.unreadCount}</b>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'play'}
          className={`cs-seg-btn${subTab === 'play' ? ' is-active' : ''}`}
          onClick={() => setSubTab('play')}
        >
          <span>Main</span>
          {(incomingEnvelopes.length > 0 || Boolean(activeCoStudy)) && (
            <b className="cs-seg-badge">{incomingEnvelopes.length + (activeCoStudy ? 1 : 0)}</b>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'coop'}
          className={`cs-seg-btn${subTab === 'coop' ? ' is-active' : ''}`}
          onClick={() => setSubTab('coop')}
        >
          <span>Misi</span>
          {pendingRescueForMe && <b className="cs-seg-badge">!</b>}
        </button>
      </div>

      {/* ================= TAB 1: FEED ================= */}
      {subTab === 'ping' && (
        <div className="cs-panel-stack">
          <section className="cs-card">
            <div className="cs-card-head">
              <div>
                <h3>💬 Panggil & Kirim Semangat</h3>
                <p className="cs-card-desc">Ketuk pesan Mandarin atau tulis sendiri untuk langsung kirim ke {partner.name}.</p>
              </div>
            </div>
            <div className="cs-card-row-head">
              <div className="cs-mode-pills" role="group" aria-label="Mode">
                {PING_MODES.map((m) => (
                  <button
                    key={m.mode}
                    type="button"
                    className={`cs-mode-pill${pingMode === m.mode ? ' is-active' : ''}`}
                    aria-pressed={pingMode === m.mode}
                    onClick={() => setPingMode(m.mode)}
                  >
                    <span>{m.emoji}</span>
                    <span>{m.label}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="cs-smart-pill"
                disabled={busyAction !== null}
                onClick={() => void handleSendSmartReminder()}
                title={smartReminder.text}
              >
                ⚡ {smartReminder.label}
              </button>
            </div>

            <div className="cs-preset-list">
              {presetsForMode.map((preset) => (
                <div key={preset.id} className="cs-preset-card">
                  <button
                    type="button"
                    className="cs-preset-main"
                    disabled={busyAction !== null}
                    onClick={() => void handleSendPreset(preset)}
                  >
                    <strong lang="zh-CN">{preset.zh}</strong>
                    <span>{preset.pinyin} · {preset.meaning}</span>
                  </button>
                  <button
                    type="button"
                    className="cs-mini-audio"
                    aria-label={`Dengar ${preset.zh}`}
                    onClick={() => void speak(preset.zh)}
                  >
                    🔊
                  </button>
                </div>
              ))}
            </div>

            <form className="cs-composer" onSubmit={(e) => void handleSendCustomMessage(e)}>
              <input
                type="text"
                className="cs-input"
                maxLength={220}
                placeholder={`Tulis ke ${partner.name}…`}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
              />
              <button
                type="submit"
                className="cs-btn-primary-sm"
                disabled={!messageText.trim() || busyAction !== null}
              >
                Kirim
              </button>
            </form>
          </section>

          <section className="cs-card cs-compact-card">
            <div className="cs-card-head">
              <div>
                <h3>🗓️ Janjian Belajar</h3>
                <p className="cs-card-desc">Pilih jam belajar bareng agar muncul hitung mundur di layar kalian.</p>
              </div>
              {activeStudyDate && (
                <span className="cs-date-pill">{formatStudyDateShort(activeStudyDate, nowTick)}</span>
              )}
            </div>
            <div className="cs-chip-row">
              <button type="button" className="cs-chip-btn" disabled={busyAction !== null} onClick={() => void handleSetStudyDate(Date.now() + 15 * 60_000, '+15m')}>
                +15m
              </button>
              <button type="button" className="cs-chip-btn" disabled={busyAction !== null} onClick={() => void handleSetStudyDate(Date.now() + 30 * 60_000, '+30m')}>
                +30m
              </button>
              <button type="button" className="cs-chip-btn" disabled={busyAction !== null} onClick={() => void handleSetStudyDate(nextClockTimestamp(20, 30), '20:30')}>
                20:30
              </button>
              <button type="button" className="cs-chip-btn" disabled={busyAction !== null} onClick={() => void handleSetStudyDate(nextClockTimestamp(21, 0), '21:00')}>
                21:00
              </button>
            </div>
          </section>

          <CouplePushCard member={activeId} partnerName={partner.name} />

          <section className="cs-card" aria-label="Feed">
            <div className="cs-card-head">
              <div>
                <h3>Feed Berdua</h3>
                <p className="cs-card-desc">Kiri untuk {partner.name}, kanan untuk kamu ({names[activeId]}).</p>
              </div>
              <span className="cs-muted-tag">{visibleFeedMessages.length}</span>
            </div>

            {visibleFeedMessages.length === 0 ? (
              <p className="cs-empty-copy">Belum ada pesan.</p>
            ) : (
              <div className="cs-feed-list">
                {visibleFeedMessages.map((ev) => {
                  const sender = resolveCoupleSender(ev) ?? 'richie'
                  const isMine = sender === activeId
                  const senderName = names[sender]
                  const senderTrack = COUPLE_MEMBERS[sender].track === 'hsk4' ? 'HSK 4' : 'HSK 1'
                  const initial = sender === 'renita' ? 'Re' : 'Ri'
                  return (
                    <article
                      key={ev.id}
                      data-sender={sender}
                      className={`cs-feed-item cs-feed-sender-${sender}${isMine ? ' is-mine' : ' is-partner'}`}
                    >
                      <div className="cs-feed-meta">
                        <div className="cs-feed-who">
                          <span className={`cs-feed-avatar is-${sender}`} aria-hidden="true">{initial}</span>
                          <strong>
                            {isMine ? `Kamu (${senderName})` : senderName}
                          </strong>
                          <span className={`cs-feed-track-pill is-${sender}`}>{senderTrack}</span>
                        </div>
                        <span className="cs-feed-time">{kindEmoji(ev.kind)} {formatAgo(ev.at, nowTick)}</span>
                      </div>
                      <p className="cs-feed-text">{ev.text}</p>
                      {ev.zh && (
                        <div className="cs-feed-zh">
                          <div>
                            <strong lang="zh-CN">{ev.zh}</strong>
                            {ev.pinyin && <span>{ev.pinyin}</span>}
                          </div>
                          <button
                            type="button"
                            className="cs-mini-audio"
                            aria-label={`Dengar ${ev.zh}`}
                            onClick={() => void speak(ev.zh!)}
                          >
                            🔊
                          </button>
                        </div>
                      )}
                      <div className="cs-reactions-row" role="group" aria-label="Reaksi">
                        {COUPLE_REACTIONS.map((emoji) => {
                          const who = ev.reactions?.[emoji] ?? []
                          const reactedByMe = who.includes(activeId)
                          return (
                            <button
                              key={emoji}
                              type="button"
                              className={`cs-react-pill${reactedByMe ? ' is-on' : ''}`}
                              aria-pressed={reactedByMe}
                              onClick={() => void handleToggleReaction(ev.id, emoji)}
                            >
                              <span>{emoji}</span>
                              {who.length > 0 && <b>{who.length}</b>}
                            </button>
                          )
                        })}
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================= TAB 2: MAIN ================= */}
      {subTab === 'play' && (
        <div className="cs-panel-stack">
          {/* Amplop Kata */}
          <section className="cs-card">
            <div className="cs-card-head">
              <div>
                <h3>🧧 Amplop Kata</h3>
                <p className="cs-card-desc">Kirim kata Mandarin berhadiah pesan rahasia atau kuis tantangan.</p>
              </div>
              <div className="cs-mini-switch">
                <button
                  type="button"
                  className={envMode === 'gift' ? 'is-on' : ''}
                  onClick={() => { setEnvMode('gift'); setEnvPresetIdx(0) }}
                >
                  Hadiah
                </button>
                <button
                  type="button"
                  className={envMode === 'challenge' ? 'is-on' : ''}
                  onClick={() => { setEnvMode('challenge'); setEnvPresetIdx(0) }}
                >
                  Tantangan
                </button>
              </div>
            </div>

            {incomingEnvelopes.map((env) => {
              const isOpen = openedEnvelopeId === env.id
              return (
                <div key={env.id} className="cs-env-card">
                  {!isOpen ? (
                    <div className="cs-env-sealed">
                      <strong>🧧 Dari {names[env.senderId]}</strong>
                      <button
                        type="button"
                        className="cs-btn-primary-sm"
                        onClick={() => { setOpenedEnvelopeId(env.id); setEnvFeedback(null) }}
                      >
                        Buka
                      </button>
                    </div>
                  ) : env.mode === 'gift' ? (
                    <div className="cs-env-quiz">
                      <div className="cs-env-prompt">
                        <span className="cs-env-zh" lang="zh-CN">{env.zh}</span>
                        <span className="cs-env-pinyin">{env.pinyin}</span>
                        <HearButton text={env.zh} label="Dengar" />
                      </div>
                      <div className="cs-env-options">
                        {env.options.map((opt, idx) => (
                          <button
                            key={opt}
                            type="button"
                            className="cs-env-opt"
                            disabled={busyAction === `env-${env.id}`}
                            onClick={() => void handleSolveGift(env, idx)}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <form className="cs-env-quiz" onSubmit={(e) => void handleSolveChallenge(env, e)}>
                      <div className="cs-env-prompt">
                        <strong>{env.meaning}</strong>
                        <span className="cs-env-pinyin">{env.pinyin}</span>
                      </div>
                      <div className="cs-composer">
                        <input
                          type="text"
                          className="cs-input"
                          placeholder="Ketik Hanzi…"
                          value={challengeInput}
                          onChange={(e) => setChallengeInput(e.target.value)}
                        />
                        <button
                          type="submit"
                          className="cs-btn-primary-sm"
                          disabled={!challengeInput.trim() || busyAction === `env-${env.id}`}
                        >
                          Jawab
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )
            })}

            {envFeedback && <div className="cs-inline-note" role="status">{envFeedback}</div>}

            <div className="cs-chip-row">
              {envPresets.map((p, idx) => (
                <button
                  key={p.zh}
                  type="button"
                  className={`cs-chip-btn${envPresetIdx % envPresets.length === idx ? ' is-selected' : ''}`}
                  onClick={() => setEnvPresetIdx(idx)}
                >
                  <span lang="zh-CN">{p.zh}</span> · {p.meaning}
                </button>
              ))}
            </div>

            <div className="cs-composer">
              <input
                type="text"
                className="cs-input"
                maxLength={140}
                placeholder="Catatan singkat…"
                value={envSecretNote}
                onChange={(e) => setEnvSecretNote(e.target.value)}
              />
              <button
                type="button"
                className="cs-btn-primary-sm"
                disabled={busyAction === 'env-create'}
                onClick={() => void handleCreateEnvelope()}
              >
                Kirim
              </button>
            </div>
          </section>

          {/* Belajar Bareng */}
          <section className="cs-card">
            <div className="cs-card-head">
              <div>
                <h3>🎧 Belajar Bareng</h3>
                <p className="cs-card-desc">Timer fokus & musik sinkron berdua, tuntas dapat +50 XP.</p>
              </div>
              {activeCoStudy && <span className="cs-clock-badge">{formatClock(coStudyRemainingSec)}</span>}
            </div>

            {!activeCoStudy ? (
              <div className="cs-costudy-setup">
                <div className="cs-chip-row">
                  {[300, 600, 900].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={`cs-chip-btn${coDurationSec === sec ? ' is-selected' : ''}`}
                      onClick={() => setCoDurationSec(sec)}
                    >
                      {sec / 60}m
                    </button>
                  ))}
                </div>
                <select
                  className="cs-select"
                  aria-label="Pilih lagu"
                  value={selectedTrackId}
                  onChange={(e) => setSelectedTrackId(e.target.value)}
                >
                  {STUDY_TRACKS.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="cs-btn-primary"
                  disabled={busyAction === 'costudy-start'}
                  onClick={() => void handleStartCoStudy()}
                >
                  Mulai · {coDurationSec / 60}m
                </button>
              </div>
            ) : (
              <div className="cs-costudy-live">
                <div className="cs-costudy-track">
                  <span>🎵 {coStudyTrack?.title ?? activeCoStudy.trackId}</span>
                  <button
                    type="button"
                    className="cs-btn-ghost-sm"
                    onClick={() => studyMusicPlayer().choose(activeCoStudy.trackId, { autoplay: true })}
                  >
                    Putar
                  </button>
                </div>

                <div className="cs-costudy-grid">
                  <div className="cs-costudy-seat">
                    <strong>{names.richie}</strong>
                    <span className="cs-costudy-num">{activeCoStudy.richieCards}</span>
                  </div>
                  <div className="cs-costudy-seat">
                    <strong>{names.renita}</strong>
                    <span className="cs-costudy-num">{activeCoStudy.renitaCards}</span>
                  </div>
                </div>

                <div className="cs-costudy-actions">
                  {!iJoinedCoStudy ? (
                    <button
                      type="button"
                      className="cs-btn-primary"
                      disabled={busyAction === 'costudy-join'}
                      onClick={() => void handleJoinCoStudy()}
                    >
                      Gabung
                    </button>
                  ) : (
                    <>
                      <button type="button" className="cs-btn-ghost-sm" onClick={() => void handleCoStudyStep()}>
                        +1 Kartu
                      </button>
                      <button type="button" className="cs-btn-ghost-sm" onClick={onStartStudy}>
                        Latihan →
                      </button>
                      <button
                        type="button"
                        className="cs-btn-primary"
                        disabled={busyAction === 'costudy-done'}
                        onClick={() => void handleCompleteCoStudy()}
                      >
                        Selesai (+50 XP)
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Cek Nada (10d) */}
          <section className="cs-card">
            <div className="cs-card-head">
              <div>
                <h3>🎙️ Cek Nada</h3>
                <p className="cs-card-desc">Rekam ucapan 10 detik biar {partner.name} bantu cek nadamu.</p>
              </div>
              <span className="cs-muted-tag">10d</span>
            </div>

            <div className="cs-chip-row">
              {voicePrompts.map((vp, idx) => (
                <button
                  key={vp.zh}
                  type="button"
                  className={`cs-chip-btn${voicePromptIdx % voicePrompts.length === idx ? ' is-selected' : ''}`}
                  onClick={() => setVoicePromptIdx(idx)}
                >
                  <span lang="zh-CN">{vp.zh}</span>
                </button>
              ))}
            </div>

            <div className="cs-voice-prompt-box">
              <div>
                <strong lang="zh-CN">{activeVoicePrompt.zh}</strong>
                <span>{activeVoicePrompt.pinyin}</span>
              </div>
              <HearButton text={activeVoicePrompt.zh} label="Contoh" />
            </div>

            {!recording ? (
              <button type="button" className="cs-btn-primary" onClick={() => void handleStartVoiceRecord()}>
                🎙️ Rekam
              </button>
            ) : (
              <button type="button" className="cs-btn-danger" onClick={handleStopVoiceRecord}>
                ⏹ Stop ({recSeconds}d / 10d)
              </button>
            )}

            {voiceError && <div className="cs-inline-error" role="alert">{voiceError}</div>}

            {draftVoice && (
              <div className="cs-voice-draft">
                <audio controls playsInline src={draftVoice.dataUrl} className="cs-audio-player" />
                <div className="cs-composer">
                  <input
                    type="text"
                    className="cs-input"
                    maxLength={100}
                    placeholder="Catatan…"
                    value={voiceCaption}
                    onChange={(e) => setVoiceCaption(e.target.value)}
                  />
                  <button
                    type="button"
                    className="cs-btn-primary-sm"
                    disabled={busyAction === 'vn-send'}
                    onClick={() => void handleSendVoiceNote()}
                  >
                    Kirim
                  </button>
                </div>
              </div>
            )}

            {(room?.voiceNotes.length ?? 0) > 0 && (
              <div className="cs-voice-list">
                {room!.voiceNotes.slice(0, 5).map((vn) => (
                  <article key={vn.id} className="cs-voice-item">
                    <div className="cs-feed-meta">
                      <strong>{names[vn.senderId]} · {vn.durationSec}d</strong>
                      <span>{formatAgo(vn.createdAt, nowTick)}</span>
                    </div>
                    {vn.promptZh && <strong lang="zh-CN">{vn.promptZh}</strong>}
                    <audio controls playsInline src={vn.audioData} className="cs-audio-player" />
                    {vn.feedbackBadge ? (
                      <span className="cs-voice-badge-done">{SHORT_FEEDBACK[vn.feedbackBadge] ?? vn.feedbackBadge}</span>
                    ) : vn.targetId === activeId ? (
                      <div className="cs-chip-row">
                        {VOICE_FEEDBACK_BADGES.map((badge) => (
                          <button
                            key={badge}
                            type="button"
                            className="cs-chip-btn"
                            onClick={() => void handleVoiceFeedback(vn.id, badge)}
                          >
                            {SHORT_FEEDBACK[badge] ?? badge}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================= TAB 3: MISI ================= */}
      {subTab === 'coop' && (
        <div className="cs-panel-stack">
          <section className="cs-card">
            <div className="cs-card-head">
              <div>
                <h3>Misi Minggu Ini</h3>
                <p className="cs-card-desc">Kumpulkan langkah belajar berdua untuk membuka tema panggung baru.</p>
              </div>
              <span className="cs-score-tag">
                {coopProgress.totalSteps} / {coopProgress.weeklyGoal}
              </span>
            </div>

            <div className="cs-coop-bar" role="progressbar" aria-valuenow={coopProgress.pct} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${coopProgress.pct}%` }} />
            </div>

            <div className="cs-coop-meta">
              <span>{names.richie} {richieWeekly} · {names.renita} {renitaWeekly}</span>
              {(room?.coop.bonusSteps ?? 0) > 0 && <span>+{room?.coop.bonusSteps} bonus</span>}
            </div>

            <div className="cs-swatch-section">
              <span className="cs-section-label">Tema Panggung</span>
              <div className="cs-swatch-grid">
                {COUPLE_STAGES.map((st) => {
                  const unlocked = coopProgress.unlockedStages.includes(st.id)
                  const selected = activeStage.id === st.id
                  return (
                    <button
                      key={st.id}
                      type="button"
                      className={`cs-swatch-pill ${st.themeClass}${selected ? ' is-selected' : ''}${!unlocked ? ' is-locked' : ''}`}
                      disabled={!unlocked || selected || busyAction === `stage-${st.id}`}
                      onClick={() => void handleSelectStage(st.id)}
                    >
                      <span className="cs-swatch-dot" style={{ background: st.accentHex }} aria-hidden="true" />
                      <span className="cs-swatch-name">{st.shortName}</span>
                      <span className="cs-swatch-state">
                        {selected ? '✓' : unlocked ? '' : `🔒 ${st.requiredSteps}`}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </section>

          <section className="cs-card cs-compact-card">
            <div className="cs-card-head">
              <div>
                <h3>🛡️ Rescue Streak</h3>
                <p className="cs-card-desc">Kirim misi kilat 3 kartu (60 detik) biar streak {partner.name} tetap aman.</p>
              </div>
              <span className="cs-muted-tag">3 kartu · 60d</span>
            </div>

            <div className="cs-rescue-cta-row">
              {pendingRescueForMe ? (
                <button
                  type="button"
                  className="cs-btn-primary"
                  onClick={() => onStartRescue(pendingRescueForMe.id, partner.name)}
                >
                  Mulai Rescue 60d
                </button>
              ) : (
                <button
                  type="button"
                  className="cs-btn-primary"
                  disabled={busyAction === 'rescue-send'}
                  onClick={() => void handleSendRescue()}
                >
                  Kirim ke {partner.name}
                </button>
              )}
              <button
                type="button"
                className="cs-btn-ghost"
                onClick={() => onStartRescue(null, partner.name)}
              >
                Latihan Kilat 3 Kartu
              </button>
            </div>

            {(room?.rescues.length ?? 0) > 0 && (
              <div className="cs-rescue-history">
                {room!.rescues.slice(0, 4).map((r) => (
                  <div key={r.id} className="cs-rescue-row">
                    <span>
                      {names[r.senderId]} → {names[r.targetId]} · {r.status === 'completed' ? '✓ Selamat' : '⏳ Menunggu'}
                    </span>
                    <small>{formatAgo(r.createdAt, nowTick)}</small>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
