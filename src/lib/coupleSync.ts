// Couple live status snapshot, atomic `/api/couple` client (Fase 1 + Fase 2),
// profile-isolated unread tracking, and full qa_sandbox local simulation (zero live writes).
import {
  evaluateBeastProgress,
  resolveFlameMeta,
  type FlameMeta,
  type LegendaryBeastTier,
} from './beastEngine.ts'
import { defaultBeastStageForMember, getBeastStage, type BeastStageMeta } from './beastStages.ts'
import {
  COUPLE_MEMBERS,
  getCoupleNames,
  mergeRemoteCoupleNames,
  type CoupleMemberId,
} from './coupleProfile.ts'
import { normalizeHsk1Progress, type Hsk1ProgressState } from './hsk1.ts'
import { getHsk1MemorySummary } from './hsk1Srs.ts'
import type { HistoryEvent } from './history.ts'
import { createEmptyGraph, normalizeLearnerGraph } from './learnerGraph.ts'
import { normalizeMastery, type MasteryRecord } from './mastery.ts'
import { isQaSandboxMode, shouldBlockProdCloudSync } from './qaSandbox.ts'
import { dueCards, type Card } from './srs.ts'

export type CoupleEventKind =
  | 'evolution'
  | 'milestone'
  | 'session'
  | 'cheer'
  | 'say'
  | 'remind'
  | 'call'
  | 'study_date'
  | 'activity'

export interface CoupleEvent {
  id: string
  from: CoupleMemberId
  /** Explicit alias matching `/api/couple` rows so sender identity never drifts. */
  senderId?: CoupleMemberId
  kind: CoupleEventKind
  text: string
  zh?: string | null
  pinyin?: string | null
  meaning?: string | null
  studyDateAt?: number | null
  beastLevel?: number | null
  reactions?: Record<string, CoupleMemberId[]>
  readAt?: number | null
  at: number
}

export interface PartnerSnapshot {
  id: CoupleMemberId
  name: string
  badge: string
  accent: string
  beast: LegendaryBeastTier
  stage: BeastStageMeta
  level: number
  spiritPower: number
  streak: number
  flame: FlameMeta
  masteredWords: number
  hsk1UnitsDone: number
  todayCards: number
  yesterdayCards: number
  weeklyCards: number
  dueCardsCount: number
  retentionPct: number
  log: Record<string, { lessons?: number; cards?: number }>
  updatedAt: number
}

export interface CouplePresenceInfo {
  memberId: CoupleMemberId
  lastSeenAt: number
  page: string
  activity: string
  visitingPartner: boolean
  visitingAt: number
  studyDateAt: number | null
  studyDateNote: string | null
  updatedAt: number
}

export interface CoupleEnvelope {
  id: string
  senderId: CoupleMemberId
  targetId: CoupleMemberId
  mode: 'gift' | 'challenge'
  zh: string
  pinyin: string
  meaning: string
  secretNote: string
  options: string[]
  answerIndex: number
  solvedAt: number | null
  solvedCorrect: boolean | null
  answerGiven: string | null
  attempts: number
  createdAt: number
}

export interface CoupleCoStudy {
  id: string
  hostId: CoupleMemberId
  trackId: string
  durationSec: number
  startedAt: number
  endsAt: number
  richieJoinedAt: number | null
  renitaJoinedAt: number | null
  richieCards: number
  renitaCards: number
  richieStatus: string | null
  renitaStatus: string | null
  completedAt: number | null
  bonusAwarded: boolean
  updatedAt: number
}

export interface CoupleCoopState {
  weekKey: string
  selectedStageId: string
  bonusSteps: number
  unlockedStages: string[]
  updatedAt: number
}

export interface CoupleVoiceNote {
  id: string
  senderId: CoupleMemberId
  targetId: CoupleMemberId
  mimeType: string
  audioData: string
  durationSec: number
  promptZh: string | null
  caption: string | null
  feedbackBadge: string | null
  feedbackAt: number | null
  createdAt: number
}

export interface CoupleRescue {
  id: string
  senderId: CoupleMemberId
  targetId: CoupleMemberId
  targetCards: number
  cardsDone: number
  status: 'pending' | 'completed'
  message: string
  createdAt: number
  completedAt: number | null
}

export interface CoupleRoomSnapshot {
  ok: boolean
  enabled: boolean
  serverNow: number
  weekKey: string
  presence: {
    me: CouplePresenceInfo | null
    partner: CouplePresenceInfo | null
    partnerOnline: boolean
    partnerPeeking: boolean
  }
  messages: CoupleEvent[]
  unreadCount: number
  envelopes: CoupleEnvelope[]
  costudy: CoupleCoStudy | null
  coop: CoupleCoopState
  voiceNotes: CoupleVoiceNote[]
  rescues: CoupleRescue[]
}

const FEED_SEEN_PREFIX = 'yulu.couple-seen-at.v2.'
const SANDBOX_STORE_KEY = 'yulu.couple-sandbox-room.v1'
const MAX_EVENTS = 40

function localDayKey(nowMs = Date.now()): string {
  const d = new Date(nowMs)
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function tryJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function feedSeenKeyFor(memberId: CoupleMemberId): string {
  return `${FEED_SEEN_PREFIX}${memberId}`
}

/**
 * Strictly resolve a message sender from `senderId`, `from`, or `sender_id` (falling back to the inverse of `targetId`).
 * NEVER silently coerces a Renita message into Richie when only one of `senderId` or `from` is present!
 */
export function resolveCoupleSender(raw: unknown): CoupleMemberId | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const direct = [r.senderId, r.from, r.sender_id]
  for (const cand of direct) {
    if (typeof cand === 'string') {
      const clean = cand.trim().toLowerCase()
      if (clean === 'richie' || clean === 'renita') return clean
    }
  }
  const target = typeof r.targetId === 'string'
    ? r.targetId.trim().toLowerCase()
    : typeof r.target_id === 'string'
      ? r.target_id.trim().toLowerCase()
      : ''
  if (target === 'richie') return 'renita'
  if (target === 'renita') return 'richie'
  return null
}

function mergeReactionMaps(
  a?: Record<string, CoupleMemberId[]>,
  b?: Record<string, CoupleMemberId[]>,
): Record<string, CoupleMemberId[]> {
  const out: Record<string, CoupleMemberId[]> = {}
  for (const src of [a, b]) {
    if (!src) continue
    for (const [emoji, members] of Object.entries(src)) {
      if (!Array.isArray(members)) continue
      const set = new Set<CoupleMemberId>(out[emoji] ?? [])
      for (const m of members) {
        if (m === 'richie' || m === 'renita') set.add(m)
      }
      if (set.size > 0) out[emoji] = [...set]
    }
  }
  return out
}

/**
 * Collapse consecutive or near-simultaneous duplicate messages with the same `(sender, kind, normalizedText)`
 * so historical or accidental rapid-tap duplicates never clutter the Berdua feed.
 */
export function collapseDuplicateCoupleEvents(
  events: readonly CoupleEvent[],
  windowMs = 120_000,
): CoupleEvent[] {
  const sorted = [...events].sort((a, b) => (b.at || 0) - (a.at || 0))
  const kept: CoupleEvent[] = []
  for (const ev of sorted) {
    const sender = resolveCoupleSender(ev)
    if (!sender) continue
    const normEv: CoupleEvent = { ...ev, from: sender, senderId: sender }
    const normText = normEv.text.replace(/\s+/g, ' ').trim().toLowerCase()
    const matchIdx = kept.findIndex((existing) => {
      if (existing.from !== normEv.from || existing.kind !== normEv.kind) return false
      const existingText = existing.text.replace(/\s+/g, ' ').trim().toLowerCase()
      if (existingText !== normText) return false
      return Math.abs((existing.at || 0) - (normEv.at || 0)) <= windowMs
    })
    if (matchIdx >= 0) {
      const prev = kept[matchIdx]
      kept[matchIdx] = {
        ...prev,
        reactions: mergeReactionMaps(prev.reactions, normEv.reactions),
        readAt: prev.readAt ?? normEv.readAt ?? null,
      }
      continue
    }
    kept.push(normEv)
  }
  return kept
}

export function mergeCoupleEvents(left: CoupleEvent[], right: CoupleEvent[]): CoupleEvent[] {
  const byId = new Map<string, CoupleEvent>()
  for (const ev of [...left, ...right]) {
    if (!ev || typeof ev.id !== 'string' || !ev.id) continue
    const sender = resolveCoupleSender(ev)
    if (!sender) continue
    if (typeof ev.text !== 'string' || !ev.text.trim()) continue
    byId.set(ev.id, { ...ev, from: sender, senderId: sender })
  }
  return collapseDuplicateCoupleEvents([...byId.values()]).slice(0, MAX_EVENTS)
}

export function mapApiMessage(m: any): CoupleEvent {
  const sender = resolveCoupleSender(m) ?? 'richie'
  return {
    id: String(m.id),
    from: sender,
    senderId: sender,
    kind: (m.kind || 'say') as CoupleEventKind,
    text: String(m.text || ''),
    zh: m.zh ?? null,
    pinyin: m.pinyin ?? null,
    meaning: m.meaning ?? null,
    studyDateAt: m.studyDateAt ?? null,
    beastLevel: m.beastLevel ?? null,
    reactions: m.reactions && typeof m.reactions === 'object' ? m.reactions : {},
    readAt: m.readAt ?? null,
    at: Number(m.createdAt ?? m.at ?? Date.now()),
  }
}

function streakFromLog(log: Record<string, { lessons?: number; cards?: number }>): number {
  let streak = 0
  const cursor = new Date()
  for (let i = 0; i < 365; i++) {
    const k = localDayKey(cursor.getTime())
    const entry = log[k]
    if (entry && ((entry.cards ?? 0) > 0 || (entry.lessons ?? 0) > 0)) {
      streak++
      cursor.setDate(cursor.getDate() - 1)
    } else if (i === 0) {
      cursor.setDate(cursor.getDate() - 1)
    } else {
      break
    }
  }
  return streak
}

function sumWeeklyCards(log: Record<string, { lessons?: number; cards?: number }>, nowMs: number): number {
  let total = 0
  for (let i = 0; i < 7; i++) {
    const k = localDayKey(nowMs - i * 86_400_000)
    total += log[k]?.cards ?? 0
  }
  return total
}

function sandboxSeed(viewer: CoupleMemberId): CoupleRoomSnapshot {
  const now = Date.now()
  const partner: CoupleMemberId = viewer === 'richie' ? 'renita' : 'richie'
  const partnerName = partner === 'renita' ? 'Renita' : 'Richie'
  return {
    ok: true,
    enabled: true,
    serverNow: now,
    weekKey: localDayKey(now),
    presence: {
      me: {
        memberId: viewer,
        lastSeenAt: now,
        page: 'couple',
        activity: 'Di Ruang Berdua',
        visitingPartner: true,
        visitingAt: now,
        studyDateAt: now + 45 * 60_000,
        studyDateNote: 'Belajar Mandarin bareng malam ini 🌸',
        updatedAt: now,
      },
      partner: {
        memberId: partner,
        lastSeenAt: now - 12_000,
        page: 'home',
        activity: partner === 'renita' ? 'Latihan 4 Nada · Unit 1' : 'HSK 4 · Pelajaran 4',
        visitingPartner: true,
        visitingAt: now - 18_000,
        studyDateAt: now + 45 * 60_000,
        studyDateNote: 'Janjian belajar bareng 20:30 ✨',
        updatedAt: now - 12_000,
      },
      partnerOnline: true,
      partnerPeeking: true,
    },
    messages: [
      {
        id: 'sb-1',
        from: partner,
        senderId: partner,
        kind: 'evolution',
        text: partner === 'renita' ? 'Naik Lv 6/24 (Dewa): 广寒月神兔! Menuntaskan Unit 1 HSK 1.' : 'Baru selesai 1 sesi HSK 4 hari ini!',
        zh: '我们一起学习吧！',
        pinyin: 'Wǒmen yīqǐ xuéxí ba!',
        meaning: 'Yuk kita belajar bareng!',
        reactions: { '❤️': [partner] },
        readAt: null,
        at: now - 180_000,
      },
      {
        id: 'sb-2',
        from: viewer,
        senderId: viewer,
        kind: 'cheer',
        text: `Bangga banget sama progres ${partnerName} hari ini! 🌟`,
        zh: '你真棒！',
        pinyin: 'Nǐ zhēn bàng!',
        meaning: 'Kamu keren banget!',
        reactions: { '🔥': [partner] },
        readAt: now - 90_000,
        at: now - 420_000,
      },
    ],
    unreadCount: 1,
    envelopes: [
      {
        id: 'sb-env-1',
        senderId: partner,
        targetId: viewer,
        mode: viewer === 'renita' ? 'gift' : 'challenge',
        zh: viewer === 'renita' ? '想你' : '坚持',
        pinyin: viewer === 'renita' ? 'xiǎng nǐ' : 'jiānchí',
        meaning: viewer === 'renita' ? 'Kangen kamu' : 'Konsisten / bertahan',
        secretNote:
          viewer === 'renita'
            ? 'Semangat terus ya sayang, setiap hari maju pelan-pelan 💛'
            : 'Coba ketik Hanzi-nya tanpa nyontek ya 😂',
        options: viewer === 'renita' ? ['Kangen kamu', 'Terima kasih', 'Sampai jumpa', 'Selamat pagi'] : [],
        answerIndex: 0,
        solvedAt: null,
        solvedCorrect: null,
        answerGiven: null,
        attempts: 0,
        createdAt: now - 600_000,
      },
    ],
    costudy: null,
    coop: {
      weekKey: localDayKey(now),
      selectedStageId: 'default-sanctuary',
      bonusSteps: 35,
      unlockedStages: ['default-sanctuary', 'hangzhou-lantern'],
      updatedAt: now,
    },
    voiceNotes: [],
    rescues: [
      {
        id: 'sb-rsc-1',
        senderId: partner,
        targetId: viewer,
        targetCards: 3,
        cardsDone: 0,
        status: 'pending',
        message: 'Misi Kilat 3 Kartu (1 menit) biar Api Kembar kita tetap menyala 🔥',
        createdAt: now - 300_000,
        completedAt: null,
      },
    ],
  }
}

function readSandboxRoom(viewer: CoupleMemberId): CoupleRoomSnapshot {
  if (typeof localStorage === 'undefined') return sandboxSeed(viewer)
  try {
    const raw = localStorage.getItem(SANDBOX_STORE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as CoupleRoomSnapshot
      if (parsed && parsed.ok) return { ...parsed, serverNow: Date.now() }
    }
  } catch {
    /* ignore */
  }
  const seeded = sandboxSeed(viewer)
  writeSandboxRoom(seeded)
  return seeded
}

function writeSandboxRoom(snap: CoupleRoomSnapshot): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(SANDBOX_STORE_KEY, JSON.stringify(snap))
  } catch {
    /* ignore */
  }
}

export function isSandboxCoupleMode(): boolean {
  return isQaSandboxMode()
}

export async function fetchPartnerSnapshot(
  partnerId: CoupleMemberId,
  fetchImpl: typeof fetch = fetch,
): Promise<PartnerSnapshot | null> {
  const meta = COUPLE_MEMBERS[partnerId]
  const names = getCoupleNames()
  if (shouldBlockProdCloudSync(meta.cloudProfile)) {
    const nowMs = Date.now()
    const todayK = localDayKey(nowMs)
    const yestK = localDayKey(nowMs - 86_400_000)
    const mockLog = { [todayK]: { cards: 8, lessons: 1 }, [yestK]: { cards: 12, lessons: 1 } }
    const evalRes = evaluateBeastProgress({
      track: meta.track,
      mastery: {},
      cards: {},
      lessonsDone: [],
      pathDone: {},
      streak: 3,
      xp: partnerId === 'renita' ? 420 : 2150,
      log: mockLog,
      history: [],
      learnerGraph: createEmptyGraph(0),
      hsk1Progress: normalizeHsk1Progress({ unitsDone: [1], provenWords: ['你好', '谢谢'], tonesPassed: 7 }),
      todayKey: todayK,
      nowMs,
    })
    return {
      id: partnerId,
      name: names[partnerId],
      badge: meta.badge,
      accent: meta.accent,
      beast: evalRes.beast,
      stage: getBeastStage(defaultBeastStageForMember(partnerId)),
      level: evalRes.level,
      spiritPower: evalRes.spiritPower,
      streak: 3,
      flame: resolveFlameMeta(3),
      masteredWords: Math.max(evalRes.metrics.unaidedTotalWords, partnerId === 'renita' ? 12 : 48),
      hsk1UnitsDone: evalRes.metrics.hsk1UnitsDoneCount,
      todayCards: 8,
      yesterdayCards: 12,
      weeklyCards: 42,
      dueCardsCount: 6,
      retentionPct: evalRes.retentionPct,
      log: mockLog,
      updatedAt: nowMs,
    }
  }

  try {
    const res = await fetchImpl(`/api/cloud-sync?profile=${encodeURIComponent(meta.cloudProfile)}`)
    if (!res.ok) return null
    const data = (await res.json()) as {
      ok?: boolean
      backup?: { entries?: Record<string, unknown> } | null
      updatedAt?: number
    }
    if (!data?.ok) return null

    const entries = data.backup?.entries ?? {}
    const main = (tryJson(entries['yulu.hsk4a.v1']) ?? {}) as {
      cards?: Record<string, Card>
      mastery?: Record<string, MasteryRecord>
      lessonsDone?: number[]
      pathDone?: Record<string, string[]>
      log?: Record<string, { lessons: number; cards: number }>
      xp?: number
      starred?: string[]
      learnerGraph?: unknown
    }
    const hsk1: Hsk1ProgressState = normalizeHsk1Progress(tryJson(entries['yulu.hsk1.v1']))
    const historyRaw = tryJson(entries['yulu.history.v1'])
    const history: HistoryEvent[] = Array.isArray(historyRaw) ? (historyRaw as HistoryEvent[]) : []
    const beastRaw = tryJson(entries['yulu.beast.v1']) as { stageId?: string } | null
    const graphRaw = tryJson(entries['yulu.learner-graph.v1']) ?? main.learnerGraph

    const nowMs = Date.now()
    const todayKey = localDayKey(nowMs)
    const yestKey = localDayKey(nowMs - 86_400_000)
    const cards = main.cards && typeof main.cards === 'object' ? main.cards : {}
    const mastery = normalizeMastery(main.mastery, cards, main.starred ?? [], nowMs)
    const log = main.log && typeof main.log === 'object' ? main.log : {}
    const streak = streakFromLog(log)
    const dueCardsCount =
      meta.track === 'hsk1'
        ? getHsk1MemorySummary(hsk1.srsCards, hsk1.provenWords).dueCount
        : dueCards(Object.values(cards)).length

    const evalRes = evaluateBeastProgress({
      track: meta.track,
      mastery,
      cards,
      lessonsDone: Array.isArray(main.lessonsDone) ? main.lessonsDone : [],
      pathDone: main.pathDone && typeof main.pathDone === 'object' ? main.pathDone : {},
      streak,
      xp: typeof main.xp === 'number' ? main.xp : 0,
      log,
      history,
      learnerGraph: graphRaw ? normalizeLearnerGraph(graphRaw) : createEmptyGraph(0),
      hsk1Progress: hsk1,
      todayKey,
      nowMs,
    })

    return {
      id: partnerId,
      name: names[partnerId],
      badge: meta.badge,
      accent: meta.accent,
      beast: evalRes.beast,
      stage: getBeastStage(beastRaw?.stageId ?? defaultBeastStageForMember(partnerId)),
      level: evalRes.level,
      spiritPower: evalRes.spiritPower,
      streak,
      flame: resolveFlameMeta(streak),
      masteredWords: evalRes.metrics.unaidedTotalWords,
      hsk1UnitsDone: evalRes.metrics.hsk1UnitsDoneCount,
      todayCards: log[todayKey]?.cards ?? 0,
      yesterdayCards: log[yestKey]?.cards ?? 0,
      weeklyCards: sumWeeklyCards(log, nowMs),
      dueCardsCount,
      retentionPct: evalRes.retentionPct,
      log,
      updatedAt: Number(data.updatedAt ?? 0),
    }
  } catch {
    return null
  }
}

export async function fetchCoupleRoom(
  member: CoupleMemberId,
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleRoomSnapshot> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    return readSandboxRoom(member)
  }
  try {
    const res = await fetchImpl(`/api/couple?member=${encodeURIComponent(member)}`, { cache: 'no-store' })
    if (!res.ok) throw new Error('couple_unavailable')
    const data = (await res.json()) as any
    if (!data?.ok) throw new Error('couple_not_ok')
    return {
      ok: true,
      enabled: Boolean(data.enabled),
      serverNow: Number(data.serverNow ?? Date.now()),
      weekKey: String(data.weekKey ?? localDayKey()),
      presence: data.presence ?? { me: null, partner: null, partnerOnline: false, partnerPeeking: false },
      messages: Array.isArray(data.messages) ? collapseDuplicateCoupleEvents(data.messages.map(mapApiMessage)) : [],
      unreadCount: Number(data.unreadCount ?? 0),
      envelopes: Array.isArray(data.envelopes) ? data.envelopes : [],
      costudy: data.costudy ?? null,
      coop: data.coop ?? {
        weekKey: localDayKey(),
        selectedStageId: 'default-sanctuary',
        bonusSteps: 0,
        unlockedStages: ['default-sanctuary'],
        updatedAt: Date.now(),
      },
      voiceNotes: Array.isArray(data.voiceNotes) ? data.voiceNotes : [],
      rescues: Array.isArray(data.rescues) ? data.rescues : [],
    }
  } catch {
    return readSandboxRoom(member)
  }
}

export async function sendCouplePresence(
  input: {
    member: CoupleMemberId
    page: string
    activity?: string
    visitingPartner?: boolean
    leaving?: boolean
    studyDateAt?: number | null
    studyDateNote?: string | null
  },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(input.member)
    room.presence.me = {
      memberId: input.member,
      lastSeenAt: input.leaving ? 0 : Date.now(),
      page: input.page,
      activity: input.activity ?? '',
      visitingPartner: Boolean(!input.leaving && input.visitingPartner),
      visitingAt: input.visitingPartner ? Date.now() : room.presence.me?.visitingAt ?? 0,
      studyDateAt: input.studyDateAt !== undefined ? input.studyDateAt : room.presence.me?.studyDateAt ?? null,
      studyDateNote: input.studyDateNote !== undefined ? input.studyDateNote : room.presence.me?.studyDateNote ?? null,
      updatedAt: Date.now(),
    }
    writeSandboxRoom(room)
    return
  }
  try {
    await fetchImpl('/api/couple?action=presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      ...(input.leaving ? { keepalive: true } : {}),
    })
  } catch {
    /* non-fatal */
  }
}

export async function sendCoupleMessage(
  input: {
    from: CoupleMemberId
    kind: CoupleEventKind
    text: string
    zh?: string
    pinyin?: string
    meaning?: string
    studyDateAt?: number
    beastLevel?: number
    dedupeKey?: string
    cooldownMs?: number
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean
  deduplicated?: boolean
  message?: CoupleEvent
  push?: { configured: boolean; sentCount: number; totalSubscriptions: number }
}> {
  const localMsg: CoupleEvent = {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    from: input.from,
    senderId: input.from,
    kind: input.kind,
    text: input.text,
    zh: input.zh ?? null,
    pinyin: input.pinyin ?? null,
    meaning: input.meaning ?? null,
    studyDateAt: input.studyDateAt ?? null,
    beastLevel: input.beastLevel ?? null,
    reactions: {},
    readAt: null,
    at: Date.now(),
  }

  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(input.from)
    const recentDup = room.messages.some(
      (m) =>
        m.from === input.from &&
        m.kind === input.kind &&
        m.text.trim().toLowerCase() === input.text.trim().toLowerCase() &&
        Date.now() - (m.at || 0) <= 60_000,
    )
    if (recentDup) {
      return { ok: true, deduplicated: true }
    }
    room.messages = mergeCoupleEvents([localMsg], room.messages)
    if (input.kind === 'study_date' && input.studyDateAt && room.presence.me) {
      room.presence.me.studyDateAt = input.studyDateAt
      room.presence.me.studyDateNote = input.text
    }
    writeSandboxRoom(room)
    return { ok: true, message: localMsg, push: { configured: true, sentCount: 1, totalSubscriptions: 1 } }
  }

  try {
    const res = await fetchImpl('/api/couple?action=message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, senderId: input.from }),
    })
    const json = (await res.json().catch(() => null)) as any
    if (res.ok && json?.ok) {
      if (json.skipped === 'cooldown' || json.deduplicated) {
        return { ok: true, deduplicated: true }
      }
      return {
        ok: true,
        message: json.message ? mapApiMessage(json.message) : localMsg,
        push: json.push,
      }
    }
    return { ok: false }
  } catch {
    return { ok: false }
  }
}

export async function toggleCoupleReaction(
  member: CoupleMemberId,
  messageId: string,
  emoji: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleEvent | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(member)
    const msg = room.messages.find((m) => m.id === messageId)
    if (!msg) return null
    const set = new Set<CoupleMemberId>(msg.reactions?.[emoji] ?? [])
    if (set.has(member)) set.delete(member)
    else set.add(member)
    const nextReactions = { ...(msg.reactions ?? {}) }
    if (set.size > 0) nextReactions[emoji] = [...set]
    else delete nextReactions[emoji]
    msg.reactions = nextReactions
    writeSandboxRoom(room)
    return { ...msg }
  }
  try {
    const res = await fetchImpl('/api/couple?action=react', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ member, messageId, emoji }),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok && json.message ? mapApiMessage(json.message) : null
  } catch {
    return null
  }
}

export async function markCoupleMessagesRead(
  member: CoupleMemberId,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  markCoupleFeedSeen(Date.now(), member)
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(member)
    const now = Date.now()
    room.messages = room.messages.map((m) => (m.from !== member && !m.readAt ? { ...m, readAt: now } : m))
    room.unreadCount = 0
    writeSandboxRoom(room)
    return
  }
  try {
    await fetchImpl('/api/couple?action=mark_read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ member }),
    })
  } catch {
    /* ignore */
  }
}

export async function createCoupleEnvelope(
  input: {
    from: CoupleMemberId
    mode: 'gift' | 'challenge'
    zh: string
    pinyin: string
    meaning: string
    secretNote: string
    options?: string[]
    answerIndex?: number
  },
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleEnvelope | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(input.from)
    const env: CoupleEnvelope = {
      id: `env-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      senderId: input.from,
      targetId: input.from === 'richie' ? 'renita' : 'richie',
      mode: input.mode,
      zh: input.zh,
      pinyin: input.pinyin,
      meaning: input.meaning,
      secretNote: input.secretNote,
      options: input.options ?? [],
      answerIndex: input.answerIndex ?? 0,
      solvedAt: null,
      solvedCorrect: null,
      answerGiven: null,
      attempts: 0,
      createdAt: Date.now(),
    }
    room.envelopes = [env, ...room.envelopes].slice(0, 12)
    writeSandboxRoom(room)
    return env
  }
  try {
    const res = await fetchImpl('/api/couple?action=envelope_create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok ? (json.envelope as CoupleEnvelope) : null
  } catch {
    return null
  }
}

export async function solveCoupleEnvelope(
  input: { member: CoupleMemberId; envelopeId: string; pickedIndex?: number; answer?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; correct: boolean; envelope?: CoupleEnvelope }> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(input.member)
    const env = room.envelopes.find((e) => e.id === input.envelopeId)
    if (!env) return { ok: false, correct: false }
    let correct = false
    if (env.mode === 'gift') {
      correct = input.pickedIndex === env.answerIndex
    } else {
      const norm = (s: string) => s.replace(/[\s，。！？、,.!?]/g, '').trim()
      correct = norm(input.answer ?? '') === norm(env.zh)
    }
    env.attempts += 1
    env.answerGiven = env.mode === 'gift' ? (env.options[input.pickedIndex ?? -1] ?? '') : (input.answer ?? '')
    if (correct || env.mode === 'challenge') {
      env.solvedAt = Date.now()
      env.solvedCorrect = correct
    }
    writeSandboxRoom(room)
    return { ok: true, correct, envelope: { ...env } }
  }
  try {
    const res = await fetchImpl('/api/couple?action=envelope_solve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const json = (await res.json().catch(() => null)) as any
    return { ok: Boolean(res.ok && json?.ok), correct: Boolean(json?.correct), envelope: json?.envelope }
  } catch {
    return { ok: false, correct: false }
  }
}

export async function startCoStudySession(
  member: CoupleMemberId,
  trackId: string,
  durationSec = 600,
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleCoStudy | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const now = Date.now()
    const room = readSandboxRoom(member)
    const cs: CoupleCoStudy = {
      id: `cs-${now}`,
      hostId: member,
      trackId,
      durationSec,
      startedAt: now,
      endsAt: now + durationSec * 1000,
      richieJoinedAt: member === 'richie' ? now : now - 2000,
      renitaJoinedAt: member === 'renita' ? now : now - 2000,
      richieCards: member === 'richie' ? 0 : 2,
      renitaCards: member === 'renita' ? 0 : 2,
      richieStatus: 'Fokus sesi 10 menit 🎧',
      renitaStatus: 'Fokus sesi 10 menit 🎧',
      completedAt: null,
      bonusAwarded: false,
      updatedAt: now,
    }
    room.costudy = cs
    writeSandboxRoom(room)
    return cs
  }
  try {
    const res = await fetchImpl('/api/couple?action=costudy_start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ member, trackId, durationSec }),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok ? (json.costudy as CoupleCoStudy) : null
  } catch {
    return null
  }
}

export async function updateCoStudySession(
  action: 'costudy_join' | 'costudy_progress' | 'costudy_complete',
  input: { member: CoupleMemberId; cards?: number; cardsDelta?: number; status?: string; trackId?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleCoStudy | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(input.member)
    if (!room.costudy) return null
    const now = Date.now()
    const next = { ...room.costudy, updatedAt: now }
    if (input.member === 'richie') {
      if (!next.richieJoinedAt) next.richieJoinedAt = now
      if (typeof input.cards === 'number') next.richieCards = input.cards
      if (typeof input.cardsDelta === 'number') next.richieCards += input.cardsDelta
      if (input.status) next.richieStatus = input.status
    } else {
      if (!next.renitaJoinedAt) next.renitaJoinedAt = now
      if (typeof input.cards === 'number') next.renitaCards = input.cards
      if (typeof input.cardsDelta === 'number') next.renitaCards += input.cardsDelta
      if (input.status) next.renitaStatus = input.status
    }
    if (action === 'costudy_complete') {
      next.completedAt = now
      next.bonusAwarded = Boolean(next.richieJoinedAt && next.renitaJoinedAt)
      room.coop.bonusSteps += next.bonusAwarded ? 15 : 5
    }
    room.costudy = next
    writeSandboxRoom(room)
    return next
  }
  try {
    const res = await fetchImpl(`/api/couple?action=${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok ? (json.costudy as CoupleCoStudy) : null
  } catch {
    return null
  }
}

export async function selectCoupleStage(
  stageId: string,
  unlockedStages: string[],
  member: CoupleMemberId,
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleCoopState | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(member)
    room.coop = {
      ...room.coop,
      selectedStageId: stageId,
      unlockedStages: [...new Set(['default-sanctuary', ...room.coop.unlockedStages, ...unlockedStages])],
      updatedAt: Date.now(),
    }
    writeSandboxRoom(room)
    return room.coop
  }
  try {
    const res = await fetchImpl('/api/couple?action=coop_stage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stageId, unlockedStages }),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok ? (json.coop as CoupleCoopState) : null
  } catch {
    return null
  }
}

export async function sendCoupleVoiceNote(
  input: {
    from: CoupleMemberId
    mimeType: string
    audioData: string
    durationSec: number
    promptZh?: string
    caption?: string
  },
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleVoiceNote | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(input.from)
    const note: CoupleVoiceNote = {
      id: `vn-${Date.now()}`,
      senderId: input.from,
      targetId: input.from === 'richie' ? 'renita' : 'richie',
      mimeType: input.mimeType,
      audioData: input.audioData,
      durationSec: input.durationSec,
      promptZh: input.promptZh ?? null,
      caption: input.caption ?? null,
      feedbackBadge: null,
      feedbackAt: null,
      createdAt: Date.now(),
    }
    room.voiceNotes = [note, ...room.voiceNotes].slice(0, 12)
    writeSandboxRoom(room)
    return note
  }
  try {
    const res = await fetchImpl('/api/couple?action=voicenote_send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok ? (json.voiceNote as CoupleVoiceNote) : null
  } catch {
    return null
  }
}

export async function sendVoiceNoteFeedback(
  member: CoupleMemberId,
  voiceNoteId: string,
  badge: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleVoiceNote | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(member)
    const note = room.voiceNotes.find((n) => n.id === voiceNoteId)
    if (!note) return null
    note.feedbackBadge = badge
    note.feedbackAt = Date.now()
    writeSandboxRoom(room)
    return { ...note }
  }
  try {
    const res = await fetchImpl('/api/couple?action=voicenote_feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ member, voiceNoteId, badge }),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok ? (json.voiceNote as CoupleVoiceNote) : null
  } catch {
    return null
  }
}

export async function sendStreakRescue(
  from: CoupleMemberId,
  message?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleRescue | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(from)
    const rescue: CoupleRescue = {
      id: `rsc-${Date.now()}`,
      senderId: from,
      targetId: from === 'richie' ? 'renita' : 'richie',
      targetCards: 3,
      cardsDone: 0,
      status: 'pending',
      message: message || 'Api Kembar butuh kamu! Selesaikan 3 kartu kilat (1 menit) 🔥',
      createdAt: Date.now(),
      completedAt: null,
    }
    room.rescues = [rescue, ...room.rescues].slice(0, 8)
    writeSandboxRoom(room)
    return rescue
  }
  try {
    const res = await fetchImpl('/api/couple?action=rescue_send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, message }),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok ? (json.rescue as CoupleRescue) : null
  } catch {
    return null
  }
}

export async function completeStreakRescue(
  member: CoupleMemberId,
  rescueId: string,
  cardsDone = 3,
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleRescue | null> {
  if (isQaSandboxMode() || shouldBlockProdCloudSync('couple')) {
    const room = readSandboxRoom(member)
    const r = room.rescues.find((x) => x.id === rescueId)
    if (!r) return null
    r.cardsDone = Math.max(r.targetCards, cardsDone)
    r.status = 'completed'
    r.completedAt = Date.now()
    room.coop.bonusSteps += 10
    writeSandboxRoom(room)
    return { ...r }
  }
  try {
    const res = await fetchImpl('/api/couple?action=rescue_complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ member, rescueId, cardsDone }),
    })
    const json = (await res.json().catch(() => null)) as any
    return res.ok && json?.ok ? (json.rescue as CoupleRescue) : null
  } catch {
    return null
  }
}

// Backwards-compatible legacy wrappers (route cleanly through new race-free `/api/couple` endpoint)
export async function fetchCoupleFeed(
  fetchImpl: typeof fetch = fetch,
): Promise<{ events: CoupleEvent[]; names: Partial<Record<CoupleMemberId, string>> }> {
  if (shouldBlockProdCloudSync('couple')) return { events: [], names: {} }
  try {
    const res = await fetchImpl('/api/couple?member=richie', { cache: 'no-store' })
    if (res.ok) {
      const data = (await res.json()) as any
      if (data?.ok && Array.isArray(data.messages)) {
        return { events: collapseDuplicateCoupleEvents(data.messages.map(mapApiMessage)), names: getCoupleNames() }
      }
    }
  } catch {
    /* fallback below */
  }
  try {
    const res = await fetchImpl('/api/cloud-sync?profile=couple')
    if (!res.ok) return { events: [], names: {} }
    const data = (await res.json()) as { ok?: boolean; backup?: { entries?: Record<string, unknown> } | null }
    const rawFeed = tryJson(data?.backup?.entries?.['yulu.couple-feed.v1']) as {
      events?: unknown
      names?: Partial<Record<CoupleMemberId, string>>
    } | null
    const events = Array.isArray(rawFeed?.events)
      ? mergeCoupleEvents([], rawFeed.events as CoupleEvent[])
      : []
    const names = rawFeed?.names ?? {}
    if (names.richie || names.renita) mergeRemoteCoupleNames(names)
    return { events, names }
  } catch {
    return { events: [], names: {} }
  }
}

export async function postCoupleEvent(
  input: Omit<CoupleEvent, 'id' | 'at'> & {
    names?: Partial<Record<CoupleMemberId, string>>
    dedupeKey?: string
    cooldownMs?: number
  },
  fetchImpl: typeof fetch = fetch,
): Promise<CoupleEvent[]> {
  if (input.names) mergeRemoteCoupleNames(input.names)
  const sent = await sendCoupleMessage(
    {
      from: input.from,
      kind: input.kind,
      text: input.text,
      zh: input.zh ?? undefined,
      pinyin: input.pinyin ?? undefined,
      meaning: input.meaning ?? undefined,
      beastLevel: input.beastLevel ?? undefined,
      dedupeKey: input.dedupeKey,
      cooldownMs: input.cooldownMs,
    },
    fetchImpl,
  )
  const feed = await fetchCoupleFeed(fetchImpl)
  return sent.message ? mergeCoupleEvents([sent.message], feed.events) : feed.events
}

/** Per-profile isolated seen-at marker so Richie & Renita NEVER leak unread status on shared devices. */
export function markCoupleFeedSeen(
  latestAt: number,
  memberId: CoupleMemberId = 'richie',
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): void {
  if (!storage) return
  try {
    storage.setItem(feedSeenKeyFor(memberId), String(latestAt))
  } catch {
    /* ignore */
  }
}

export function countUnreadPartnerEvents(
  events: CoupleEvent[],
  myId: CoupleMemberId,
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): number {
  let seenAt = 0
  if (storage) {
    try {
      seenAt = Number(storage.getItem(feedSeenKeyFor(myId)) ?? 0) || 0
    } catch {
      seenAt = 0
    }
  }
  return events.filter((ev) => {
    if (ev.from === myId) return false
    if (ev.readAt) return false
    return ev.at > seenAt
  }).length
}
