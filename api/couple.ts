import { randomUUID } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { sendPushToSubscriptions } from '../server/web-push.js'

const VALID_MEMBERS = new Set(['richie', 'renita'])
const VALID_KINDS = new Set([
  'say',
  'remind',
  'cheer',
  'call',
  'study_date',
  'activity',
  'evolution',
  'milestone',
  'session',
])
const VALID_REACTIONS = new Set(['❤️', '🔥', '👏', '太棒了!'])
const VALID_COUPLE_STAGES = new Set([
  'default-sanctuary',
  'hangzhou-lantern',
  'sakura-garden',
  'jade-teahouse',
])
const VALID_VOICE_MIMES = new Set([
  'audio/mp4',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/aac',
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/ogg',
  'audio/ogg;codecs=opus',
  'audio/mpeg',
  'audio/wav',
])
const VALID_VOICE_FEEDBACK = new Set([
  '🌟 Nada sempurna!',
  '🎯 Nada 3-nya sedikit lagi!',
  '💪 Latih pelan sekali lagi ya!',
  '❤️ Suaramu bikin semangat!',
])

const MAX_BODY_BYTES = 650_000 // supports up to ~10s encoded voice note (~350-450KB base64)
const MAX_VOICE_BASE64_LEN = 520_000
const ACTIVE_PRESENCE_MS = 50_000
const PEEK_WINDOW_MS = 60_000

export type MemberId = 'richie' | 'renita'

export interface PresenceRow {
  memberId: MemberId
  lastSeenAt: number
  page: string
  activity: string
  visitingPartner: boolean
  visitingAt: number
  studyDateAt: number | null
  studyDateNote: string | null
  updatedAt: number
}

export interface CoupleMessageRow {
  id: string
  senderId: MemberId
  /** Alias for `senderId` so every client/test reading `.from` or `.senderId` gets the exact same sender. */
  from?: MemberId
  targetId: MemberId
  kind: string
  text: string
  zh: string | null
  pinyin: string | null
  meaning: string | null
  studyDateAt: number | null
  beastLevel: number | null
  reactions: Record<string, MemberId[]>
  readAt: number | null
  dedupeKey: string | null
  createdAt: number
  /** Alias for `createdAt` for uniform timestamp reads. */
  at?: number
}

export interface CoupleEnvelopeRow {
  id: string
  senderId: MemberId
  targetId: MemberId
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

export interface CoupleCoStudyRow {
  id: string
  hostId: MemberId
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

export interface CoupleCoopRow {
  weekKey: string
  selectedStageId: string
  bonusSteps: number
  unlockedStages: string[]
  updatedAt: number
}

export interface CoupleVoiceNoteRow {
  id: string
  senderId: MemberId
  targetId: MemberId
  mimeType: string
  audioData: string
  durationSec: number
  promptZh: string | null
  caption: string | null
  feedbackBadge: string | null
  feedbackAt: number | null
  createdAt: number
}

export interface CoupleRescueRow {
  id: string
  senderId: MemberId
  targetId: MemberId
  targetCards: number
  cardsDone: number
  status: 'pending' | 'completed'
  message: string
  createdAt: number
  completedAt: number | null
}

export interface PushSubLite {
  endpoint: string
  p256dh: string
  auth: string
}

export interface CoupleAdapter {
  enabled: boolean
  listPresence: () => Promise<PresenceRow[]>
  upsertPresence: (row: PresenceRow) => Promise<PresenceRow>
  listMessages: (limit?: number) => Promise<CoupleMessageRow[]>
  findRecentDedupe: (dedupeKey: string, sinceMs: number) => Promise<boolean>
  insertMessage: (row: CoupleMessageRow) => Promise<CoupleMessageRow>
  toggleReaction: (messageId: string, emoji: string, memberId: MemberId) => Promise<CoupleMessageRow | null>
  markMessagesRead: (targetId: MemberId, readAt: number) => Promise<number>
  listEnvelopes: (limit?: number) => Promise<CoupleEnvelopeRow[]>
  insertEnvelope: (row: CoupleEnvelopeRow) => Promise<CoupleEnvelopeRow>
  getEnvelope: (id: string) => Promise<CoupleEnvelopeRow | null>
  updateEnvelope: (row: CoupleEnvelopeRow) => Promise<CoupleEnvelopeRow>
  getLatestCoStudy: () => Promise<CoupleCoStudyRow | null>
  upsertCoStudy: (row: CoupleCoStudyRow) => Promise<CoupleCoStudyRow>
  getCoop: (weekKey: string) => Promise<CoupleCoopRow | null>
  upsertCoop: (row: CoupleCoopRow) => Promise<CoupleCoopRow>
  listVoiceNotes: (limit?: number) => Promise<CoupleVoiceNoteRow[]>
  insertVoiceNote: (row: CoupleVoiceNoteRow) => Promise<CoupleVoiceNoteRow>
  updateVoiceFeedback: (id: string, badge: string, at: number) => Promise<CoupleVoiceNoteRow | null>
  listRescues: (limit?: number) => Promise<CoupleRescueRow[]>
  insertRescue: (row: CoupleRescueRow) => Promise<CoupleRescueRow>
  getRescue: (id: string) => Promise<CoupleRescueRow | null>
  updateRescue: (row: CoupleRescueRow) => Promise<CoupleRescueRow>
  listPushSubscriptions: (memberId: MemberId) => Promise<PushSubLite[]>
  removePushSubscription: (endpoint: string) => Promise<void>
}

function send(res: any, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.end(JSON.stringify(body))
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function normalizeMember(raw: unknown): MemberId | null {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return VALID_MEMBERS.has(s) ? (s as MemberId) : null
}

function partnerOf(member: MemberId): MemberId {
  return member === 'richie' ? 'renita' : 'richie'
}

function displayName(member: MemberId): string {
  return member === 'renita' ? 'Renita' : 'Richie'
}

function cleanText(raw: unknown, maxLen = 180): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

export function currentWeekKey(nowMs = Date.now()): string {
  // Asia/Shanghai (+8h) ISO week start (Monday YYYY-MM-DD)
  const local = new Date(nowMs + 8 * 3600_000)
  const day = local.getUTCDay()
  const diffToMon = (day + 6) % 7
  const mon = new Date(local.getTime() - diffToMon * 86_400_000)
  const y = mon.getUTCFullYear()
  const m = String(mon.getUTCMonth() + 1).padStart(2, '0')
  const d = String(mon.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

async function readJsonBody(req: any): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' }
      try {
        return { ok: true, data: JSON.parse(req.body) }
      } catch {
        return { ok: false, status: 400, error: 'invalid_json' }
      }
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.byteLength > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' }
      try {
        return { ok: true, data: JSON.parse(req.body.toString('utf8')) }
      } catch {
        return { ok: false, status: 400, error: 'invalid_json' }
      }
    }
    const serialized = JSON.stringify(req.body)
    if (Buffer.byteLength(serialized, 'utf8') > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' }
    return { ok: true, data: req.body }
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.byteLength
    if (size > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'payload_too_large' }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return { ok: true, data: {} }
  try {
    return { ok: true, data: JSON.parse(text) }
  } catch {
    return { ok: false, status: 400, error: 'invalid_json' }
  }
}

function formatPushCopy(sender: MemberId, kind: string, text: string, zh?: string | null) {
  const name = displayName(sender)
  const zhPrefix = zh ? `${zh} — ` : ''
  switch (kind) {
    case 'call':
      return {
        title: `🔔 ${name} panggil belajar bareng!`,
        body: `${zhPrefix}${text}`,
        url: '/?tab=couple&focus=ping',
        tag: `yulu-call-${sender}`,
      }
    case 'remind':
      return {
        title: `⏰ ${name} ngingetin kamu`,
        body: `${zhPrefix}${text}`,
        url: '/?tab=couple&focus=ping',
        tag: `yulu-remind-${sender}`,
      }
    case 'study_date':
      return {
        title: `📅 Janjian belajar dari ${name}`,
        body: `${zhPrefix}${text}`,
        url: '/?tab=couple&focus=ping',
        tag: `yulu-study-date-${sender}`,
      }
    case 'cheer':
      return {
        title: `💛 Semangat dari ${name}!`,
        body: `${zhPrefix}${text}`,
        url: '/?tab=couple',
        tag: `yulu-cheer-${sender}`,
      }
    case 'evolution':
      return {
        title: `🐉 ${name} baru evolusi Beast!`,
        body: text,
        url: '/?tab=couple',
        tag: `yulu-evo-${sender}`,
      }
    case 'activity':
    case 'milestone':
    case 'session':
      return {
        title: `✨ Progres baru dari ${name}`,
        body: text,
        url: '/?tab=couple',
        tag: `yulu-milestone-${sender}`,
      }
    default:
      return {
        title: `💬 ${name} ngomong`,
        body: `${zhPrefix}${text}`,
        url: '/?tab=couple',
        tag: `yulu-say-${sender}`,
      }
  }
}

export function createCoupleHandler(
  adapterOrFactory: CoupleAdapter | (() => CoupleAdapter),
  opts: {
    env?: Record<string, string | undefined>
    now?: () => number
    sendNotification?: (sub: any, payload: string, options: any) => Promise<unknown>
  } = {},
) {
  const getNow = opts.now ?? (() => Date.now())

  async function notifyMember(
    adapter: CoupleAdapter,
    target: MemberId,
    payload: { title: string; body: string; url: string; tag: string; data?: Record<string, unknown> },
  ) {
    try {
      const subs = await adapter.listPushSubscriptions(target)
      return await sendPushToSubscriptions(subs, payload, {
        env: opts.env ?? process.env,
        sendNotification: opts.sendNotification,
        onDeleteExpired: (ep: string) => adapter.removePushSubscription(ep),
      })
    } catch {
      return { configured: false, totalSubscriptions: 0, sentCount: 0 }
    }
  }

  return async function handler(req: any, res: any): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const adapter = typeof adapterOrFactory === 'function' ? adapterOrFactory() : adapterOrFactory
    const now = getNow()

    if (req.method === 'GET') {
      const viewer = normalizeMember(url.searchParams.get('member')) ?? 'richie'
      const partner = partnerOf(viewer)
      const weekKey = currentWeekKey(now)
      if (!adapter.enabled) {
        return send(res, 200, {
          ok: true,
          enabled: false,
          serverNow: now,
          weekKey,
          presence: { me: null, partner: null, partnerOnline: false, partnerPeeking: false },
          messages: [],
          unreadCount: 0,
          envelopes: [],
          costudy: null,
          coop: {
            weekKey,
            selectedStageId: 'default-sanctuary',
            bonusSteps: 0,
            unlockedStages: ['default-sanctuary'],
            updatedAt: now,
          },
          voiceNotes: [],
          rescues: [],
        })
      }

      try {
        const [presenceRows, messages, envelopes, costudy, coopRow, voiceNotes, rescues] = await Promise.all([
          adapter.listPresence(),
          adapter.listMessages(40),
          adapter.listEnvelopes(12),
          adapter.getLatestCoStudy(),
          adapter.getCoop(weekKey),
          adapter.listVoiceNotes(12),
          adapter.listRescues(8),
        ])

        const myPresence = presenceRows.find((r) => r.memberId === viewer) ?? null
        const partnerPresence = presenceRows.find((r) => r.memberId === partner) ?? null
        const partnerOnline = Boolean(partnerPresence && now - partnerPresence.lastSeenAt <= ACTIVE_PRESENCE_MS)
        const partnerPeeking = Boolean(
          partnerPresence &&
            partnerPresence.visitingPartner &&
            now - partnerPresence.visitingAt <= PEEK_WINDOW_MS,
        )
        const unreadCount = messages.filter((m) => m.targetId === viewer && !m.readAt).length
        const activeCoStudy =
          costudy && (costudy.completedAt ? now - costudy.completedAt <= 15 * 60_000 : costudy.endsAt + 10 * 60_000 > now)
            ? costudy
            : null

        const coop: CoupleCoopRow = coopRow ?? {
          weekKey,
          selectedStageId: 'default-sanctuary',
          bonusSteps: 0,
          unlockedStages: ['default-sanctuary'],
          updatedAt: now,
        }

        const normalizedMessages = messages.map((m) => ({
          ...m,
          from: m.senderId,
          at: m.createdAt,
        }))

        return send(res, 200, {
          ok: true,
          enabled: true,
          serverNow: now,
          weekKey,
          presence: {
            me: myPresence,
            partner: partnerPresence,
            partnerOnline,
            partnerPeeking,
          },
          messages: normalizedMessages,
          unreadCount,
          envelopes,
          costudy: activeCoStudy,
          coop,
          voiceNotes,
          rescues,
        })
      } catch {
        return send(res, 503, { ok: false, error: 'couple_api_unavailable' })
      }
    }

    if (req.method !== 'POST' && req.method !== 'PATCH') {
      res.setHeader('Allow', 'GET, POST, PATCH')
      return send(res, 405, { ok: false, error: 'method_not_allowed' })
    }

    const bodyRes = await readJsonBody(req)
    if (!bodyRes.ok) return send(res, bodyRes.status, { ok: false, error: bodyRes.error })
    if (!isPlainRecord(bodyRes.data)) return send(res, 400, { ok: false, error: 'invalid_body' })
    const body = bodyRes.data
    const action = (
      (url.searchParams.get('action') || '') ||
      (typeof body.action === 'string' ? body.action : '')
    )
      .trim()
      .toLowerCase()

    if (!adapter.enabled) {
      return send(res, 200, { ok: true, enabled: false, action })
    }

    try {
      // 1. Live Presence / Ngintip Heartbeat
      if (action === 'presence') {
        const member = normalizeMember(body.member)
        if (!member) return send(res, 400, { ok: false, error: 'invalid_member' })
        const leaving = body.leaving === true
        const visitingPartner = !leaving && body.visitingPartner === true
        const page = cleanText(body.page, 40) || 'home'
        const activity = cleanText(body.activity, 80)
        const existing = (await adapter.listPresence()).find((r) => r.memberId === member)
        const studyDateAt =
          body.studyDateAt === null
            ? null
            : typeof body.studyDateAt === 'number' && Number.isFinite(body.studyDateAt)
              ? body.studyDateAt
              : existing?.studyDateAt ?? null
        const studyDateNote =
          body.studyDateNote === null
            ? null
            : typeof body.studyDateNote === 'string'
              ? cleanText(body.studyDateNote, 100) || null
              : existing?.studyDateNote ?? null

        const saved = await adapter.upsertPresence({
          memberId: member,
          lastSeenAt: leaving ? 0 : now,
          page,
          activity,
          visitingPartner,
          visitingAt: visitingPartner ? now : existing?.visitingAt ?? 0,
          studyDateAt,
          studyDateNote,
          updatedAt: now,
        })
        return send(res, 200, { ok: true, presence: saved })
      }

      // 2. Atomic Message / Cheer / Call / Reminder / Study Date / Auto-Celebration
      if (action === 'message') {
        const sender = normalizeMember(body.senderId ?? body.from ?? body.member)
        if (!sender) return send(res, 400, { ok: false, error: 'invalid_member' })
        const target = partnerOf(sender)
        const kind = typeof body.kind === 'string' && VALID_KINDS.has(body.kind) ? body.kind : 'say'
        const text = cleanText(body.text, 200)
        if (!text) return send(res, 400, { ok: false, error: 'empty_message' })
        const zh = cleanText(body.zh, 80) || null
        const pinyin = cleanText(body.pinyin, 120) || null
        const meaning = cleanText(body.meaning, 120) || null
        const studyDateAt =
          typeof body.studyDateAt === 'number' && Number.isFinite(body.studyDateAt) ? body.studyDateAt : null
        const beastLevel =
          typeof body.beastLevel === 'number' && Number.isFinite(body.beastLevel)
            ? Math.max(1, Math.min(24, Math.round(body.beastLevel)))
            : null
        const explicitDedupeKey = cleanText(body.dedupeKey, 120) || null
        // Auto-dedupe identical messages from the same sender within 60s to prevent tap-spam & double posts.
        const dedupeKey = explicitDedupeKey ?? `auto:${sender}:${kind}:${text.toLowerCase().slice(0, 96)}`
        const cooldownMs =
          typeof body.cooldownMs === 'number' && Number.isFinite(body.cooldownMs) && body.cooldownMs > 0
            ? body.cooldownMs
            : kind === 'activity'
              ? 10 * 60_000
              : kind === 'evolution'
                ? 365 * 24 * 3600_000
                : 60_000

        if (dedupeKey && cooldownMs > 0) {
          const dup = await adapter.findRecentDedupe(dedupeKey, now - cooldownMs)
          if (dup) {
            return send(res, 200, { ok: true, skipped: 'cooldown', deduplicated: true })
          }
        }

        const inserted = await adapter.insertMessage({
          id: `msg-${now}-${randomUUID().slice(0, 8)}`,
          senderId: sender,
          from: sender,
          targetId: target,
          kind,
          text,
          zh,
          pinyin,
          meaning,
          studyDateAt,
          beastLevel,
          reactions: {},
          readAt: null,
          dedupeKey,
          createdAt: now,
          at: now,
        })
        const msg: CoupleMessageRow = { ...inserted, from: inserted.senderId, at: inserted.createdAt }

        // If study_date, also persist upcoming countdown on sender's presence row
        if (kind === 'study_date' && studyDateAt) {
          const existing = (await adapter.listPresence()).find((r) => r.memberId === sender)
          await adapter.upsertPresence({
            memberId: sender,
            lastSeenAt: now,
            page: existing?.page || 'couple',
            activity: existing?.activity || 'Janjian belajar',
            visitingPartner: true,
            visitingAt: now,
            studyDateAt,
            studyDateNote: text.slice(0, 100),
            updatedAt: now,
          })
        }

        const pushCopy = formatPushCopy(sender, kind, text, zh)
        const push = await notifyMember(adapter, target, {
          ...pushCopy,
          data: { kind, messageId: msg.id, sender },
        })
        return send(res, 200, { ok: true, message: msg, push })
      }

      // 3. Toggle Emoji Reaction
      if (action === 'react') {
        const member = normalizeMember(body.member)
        const messageId = cleanText(body.messageId, 80)
        const emoji = typeof body.emoji === 'string' ? body.emoji.trim() : ''
        if (!member || !messageId || !VALID_REACTIONS.has(emoji)) {
          return send(res, 400, { ok: false, error: 'invalid_reaction' })
        }
        const updated = await adapter.toggleReaction(messageId, emoji, member)
        if (!updated) return send(res, 404, { ok: false, error: 'message_not_found' })
        return send(res, 200, { ok: true, message: updated })
      }

      // 4. Mark Unread Read (strictly scoped to target member)
      if (action === 'mark_read') {
        const member = normalizeMember(body.member)
        if (!member) return send(res, 400, { ok: false, error: 'invalid_member' })
        const updated = await adapter.markMessagesRead(member, now)
        return send(res, 200, { ok: true, updated })
      }

      // 5. Fase 2: Amplop Kata Harian (Create)
      if (action === 'envelope_create') {
        const sender = normalizeMember(body.from ?? body.member)
        if (!sender) return send(res, 400, { ok: false, error: 'invalid_member' })
        const target = partnerOf(sender)
        const mode: 'gift' | 'challenge' = body.mode === 'challenge' ? 'challenge' : 'gift'
        const zh = cleanText(body.zh, 40)
        const pinyin = cleanText(body.pinyin, 80)
        const meaning = cleanText(body.meaning, 120)
        const secretNote = cleanText(body.secretNote, 180)
        const rawOptions = Array.isArray(body.options)
          ? body.options.map((o) => cleanText(o, 80)).filter(Boolean).slice(0, 4)
          : []
        const answerIndex =
          typeof body.answerIndex === 'number' && Number.isInteger(body.answerIndex) && body.answerIndex >= 0
            ? Math.min(Math.max(0, rawOptions.length - 1), body.answerIndex)
            : 0
        if (!zh || !meaning) {
          return send(res, 400, { ok: false, error: 'invalid_envelope' })
        }
        const env = await adapter.insertEnvelope({
          id: `env-${now}-${randomUUID().slice(0, 8)}`,
          senderId: sender,
          targetId: target,
          mode,
          zh,
          pinyin: pinyin || '',
          meaning,
          secretNote: secretNote || (mode === 'gift' ? 'Semangat belajar Mandarin hari ini! 💛' : 'Beneran hafal nggak nih? Tulis tanpa hint! 😂'),
          options: rawOptions,
          answerIndex,
          solvedAt: null,
          solvedCorrect: null,
          answerGiven: null,
          attempts: 0,
          createdAt: now,
        })

        const push = await notifyMember(adapter, target, {
          title:
            mode === 'gift'
              ? `🧧 Amplop Kata Rahasia dari ${displayName(sender)}!`
              : `⚡ Soal Dadakan HSK dari ${displayName(sender)}!`,
          body:
            mode === 'gift'
              ? `Tebak kata "${zh}" untuk membuka pesan rahasia dari ${displayName(sender)} 🌸`
              : `${displayName(sender)} nantang kamu tulis Hanzi untuk "${meaning}" tanpa hint!`,
          url: '/?tab=couple&sub=play',
          tag: `yulu-envelope-${env.id}`,
          data: { kind: 'envelope', envelopeId: env.id },
        })
        return send(res, 200, { ok: true, envelope: env, push })
      }

      // 6. Fase 2: Amplop Kata Harian (Solve)
      if (action === 'envelope_solve') {
        const solver = normalizeMember(body.member)
        const id = cleanText(body.envelopeId ?? body.id, 80)
        if (!solver || !id) return send(res, 400, { ok: false, error: 'invalid_envelope_solve' })
        const existing = await adapter.getEnvelope(id)
        if (!existing) return send(res, 404, { ok: false, error: 'envelope_not_found' })
        if (existing.targetId !== solver) return send(res, 403, { ok: false, error: 'not_envelope_target' })

        let correct = false
        let answerGiven = ''
        if (existing.mode === 'gift') {
          const pickedIndex = typeof body.pickedIndex === 'number' ? body.pickedIndex : -1
          answerGiven = existing.options[pickedIndex] ?? cleanText(body.answer, 80)
          correct = pickedIndex === existing.answerIndex || answerGiven.toLowerCase() === existing.meaning.toLowerCase()
        } else {
          answerGiven = cleanText(body.answer, 40)
          const norm = (s: string) => s.replace(/[\s，。！？、,.!?]/g, '').trim()
          correct = norm(answerGiven) === norm(existing.zh)
        }

        const attempts = existing.attempts + 1
        const shouldSealSolved = correct || existing.mode === 'challenge'
        const updated = await adapter.updateEnvelope({
          ...existing,
          attempts,
          answerGiven,
          solvedAt: shouldSealSolved ? now : existing.solvedAt,
          solvedCorrect: shouldSealSolved ? correct : existing.solvedCorrect,
        })

        // Post celebratory or funny challenge reaction to shared feed + push sender
        if (shouldSealSolved) {
          const feedText =
            existing.mode === 'gift'
              ? `Berhasil membuka Amplop Kata "${existing.zh}" (${existing.meaning}) dalam ${attempts}× coba! 🧧✨`
              : correct
                ? `Lulus soal dadakan HSK "${existing.zh}" tanpa hint! Keren banget! 😎🔥`
                : `Kena jebakan soal dadakan "${existing.zh}" (jawab "${answerGiven || 'kosong'}") 😂 Ngaku kalah & latihan lagi!`
          await adapter.insertMessage({
            id: `msg-${now}-${randomUUID().slice(0, 8)}`,
            senderId: solver,
            targetId: existing.senderId,
            kind: 'milestone',
            text: feedText,
            zh: existing.zh,
            pinyin: existing.pinyin || null,
            meaning: existing.meaning,
            studyDateAt: null,
            beastLevel: null,
            reactions: {},
            readAt: null,
            dedupeKey: `env-solved:${existing.id}`,
            createdAt: now,
          })
          await notifyMember(adapter, existing.senderId, {
            title: correct
              ? `🎉 ${displayName(solver)} berhasil jawab!`
              : `😂 ${displayName(solver)} kena jebakan soalmu!`,
            body: feedText,
            url: '/?tab=couple&sub=play',
            tag: `yulu-env-solved-${existing.id}`,
          })
        }

        return send(res, 200, { ok: true, correct, envelope: updated })
      }

      // 7. Fase 2: Co-Study Live 10 Menit (Start / Join / Progress / Complete)
      if (action === 'costudy_start') {
        const host = normalizeMember(body.member)
        if (!host) return send(res, 400, { ok: false, error: 'invalid_member' })
        const trackId = cleanText(body.trackId, 40) || 'windburn'
        const durationSec =
          typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
            ? Math.max(180, Math.min(1800, Math.round(body.durationSec)))
            : 600
        const session = await adapter.upsertCoStudy({
          id: `cs-${now}-${randomUUID().slice(0, 6)}`,
          hostId: host,
          trackId,
          durationSec,
          startedAt: now,
          endsAt: now + durationSec * 1000,
          richieJoinedAt: host === 'richie' ? now : null,
          renitaJoinedAt: host === 'renita' ? now : null,
          richieCards: 0,
          renitaCards: 0,
          richieStatus: host === 'richie' ? 'Siap mulai sesi 10 menit 🎧' : null,
          renitaStatus: host === 'renita' ? 'Siap mulai sesi 10 menit 🎧' : null,
          completedAt: null,
          bonusAwarded: false,
          updatedAt: now,
        })
        const target = partnerOf(host)
        const push = await notifyMember(adapter, target, {
          title: `🎧 ${displayName(host)} ajak Belajar Bareng 10 Menit!`,
          body: `Musik sinkron siap putar — tap buat gabung sekarang & kejar bonus +50 Couple XP!`,
          url: '/?tab=couple&sub=play&costudy=1',
          tag: `yulu-costudy-${session.id}`,
          data: { kind: 'costudy', sessionId: session.id },
        })
        return send(res, 200, { ok: true, costudy: session, push })
      }

      if (action === 'costudy_join' || action === 'costudy_progress' || action === 'costudy_complete') {
        const member = normalizeMember(body.member)
        if (!member) return send(res, 400, { ok: false, error: 'invalid_member' })
        const latest = await adapter.getLatestCoStudy()
        if (!latest) return send(res, 404, { ok: false, error: 'costudy_not_found' })

        const next: CoupleCoStudyRow = { ...latest, updatedAt: now }
        if (member === 'richie') {
          if (!next.richieJoinedAt) next.richieJoinedAt = now
          if (typeof body.cards === 'number' && Number.isFinite(body.cards)) {
            next.richieCards = Math.max(next.richieCards, Math.floor(body.cards))
          }
          if (typeof body.cardsDelta === 'number' && Number.isFinite(body.cardsDelta)) {
            next.richieCards = Math.max(0, next.richieCards + Math.floor(body.cardsDelta))
          }
          if (typeof body.status === 'string' && body.status.trim()) {
            next.richieStatus = cleanText(body.status, 80)
          }
        } else {
          if (!next.renitaJoinedAt) next.renitaJoinedAt = now
          if (typeof body.cards === 'number' && Number.isFinite(body.cards)) {
            next.renitaCards = Math.max(next.renitaCards, Math.floor(body.cards))
          }
          if (typeof body.cardsDelta === 'number' && Number.isFinite(body.cardsDelta)) {
            next.renitaCards = Math.max(0, next.renitaCards + Math.floor(body.cardsDelta))
          }
          if (typeof body.status === 'string' && body.status.trim()) {
            next.renitaStatus = cleanText(body.status, 80)
          }
        }
        if (typeof body.trackId === 'string' && body.trackId.trim()) {
          next.trackId = cleanText(body.trackId, 40)
        }
        if (action === 'costudy_complete' && !next.completedAt) {
          next.completedAt = now
          const bothJoined = Boolean(next.richieJoinedAt && next.renitaJoinedAt)
          next.bonusAwarded = bothJoined
          const weekKey = currentWeekKey(now)
          const existingCoop = await adapter.getCoop(weekKey)
          await adapter.upsertCoop({
            weekKey,
            selectedStageId: existingCoop?.selectedStageId ?? 'default-sanctuary',
            bonusSteps: (existingCoop?.bonusSteps ?? 0) + (bothJoined ? 15 : 5),
            unlockedStages: existingCoop?.unlockedStages ?? ['default-sanctuary'],
            updatedAt: now,
          })
          await adapter.insertMessage({
            id: `msg-${now}-${randomUUID().slice(0, 8)}`,
            senderId: member,
            targetId: partnerOf(member),
            kind: 'milestone',
            text: bothJoined
              ? `Selesai Belajar Bareng 10 Menit! +50 Couple XP & +15 langkah Misi Co-Op 🎉🎧`
              : `Menuntaskan sesi fokus 10 menit di Ruang Berdua! 🎧✨`,
            zh: '一起学习完成！',
            pinyin: 'Yīqǐ xuéxí wánchéng!',
            meaning: 'Belajar bareng selesai!',
            studyDateAt: null,
            beastLevel: null,
            reactions: {},
            readAt: null,
            dedupeKey: `costudy-done:${next.id}`,
            createdAt: now,
          })
        }

        const saved = await adapter.upsertCoStudy(next)
        if (action === 'costudy_join') {
          await notifyMember(adapter, partnerOf(member), {
            title: `🎧 ${displayName(member)} sudah gabung Co-Study!`,
            body: `Kalian belajar bareng sekarang — musik & timer sudah sinkron ✨`,
            url: '/?tab=couple&sub=play&costudy=1',
            tag: `yulu-costudy-join-${saved.id}`,
          })
        }
        return send(res, 200, { ok: true, costudy: saved })
      }

      // 8. Fase 2: Misi Co-Op Mingguan — Select / Unlock Couple Stage
      if (action === 'coop_stage') {
        const stageId = cleanText(body.stageId, 40)
        if (!VALID_COUPLE_STAGES.has(stageId)) {
          return send(res, 400, { ok: false, error: 'invalid_stage' })
        }
        const weekKey = currentWeekKey(now)
        const existing = await adapter.getCoop(weekKey)
        const unlocked = new Set<string>([
          'default-sanctuary',
          ...(existing?.unlockedStages ?? []),
          ...(Array.isArray(body.unlockedStages)
            ? body.unlockedStages.filter((s): s is string => typeof s === 'string' && VALID_COUPLE_STAGES.has(s))
            : []),
        ])
        if (!unlocked.has(stageId)) {
          return send(res, 403, { ok: false, error: 'stage_locked' })
        }
        const saved = await adapter.upsertCoop({
          weekKey,
          selectedStageId: stageId,
          bonusSteps: existing?.bonusSteps ?? 0,
          unlockedStages: [...unlocked],
          updatedAt: now,
        })
        return send(res, 200, { ok: true, coop: saved })
      }

      // 9. Fase 2: Voice Note Mandarin 10 Detik (Send & Quick Feedback)
      if (action === 'voicenote_send') {
        const sender = normalizeMember(body.from ?? body.member)
        if (!sender) return send(res, 400, { ok: false, error: 'invalid_member' })
        const mimeType = cleanText(body.mimeType, 60).toLowerCase()
        const audioData = typeof body.audioData === 'string' ? body.audioData.trim() : ''
        const durationSec =
          typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
            ? Math.max(0.5, Math.min(15, Math.round(body.durationSec * 10) / 10))
            : 3
        if (!VALID_VOICE_MIMES.has(mimeType) && !mimeType.startsWith('audio/')) {
          return send(res, 400, { ok: false, error: 'invalid_mime_type' })
        }
        if (!audioData.startsWith('data:audio/') || audioData.length > MAX_VOICE_BASE64_LEN) {
          return send(res, 400, { ok: false, error: 'invalid_audio_payload' })
        }
        const promptZh = cleanText(body.promptZh, 80) || null
        const caption = cleanText(body.caption, 120) || null
        const target = partnerOf(sender)

        const note = await adapter.insertVoiceNote({
          id: `vn-${now}-${randomUUID().slice(0, 8)}`,
          senderId: sender,
          targetId: target,
          mimeType,
          audioData,
          durationSec,
          promptZh,
          caption,
          feedbackBadge: null,
          feedbackAt: null,
          createdAt: now,
        })

        const push = await notifyMember(adapter, target, {
          title: `🎙️ Voice Note Mandarin dari ${displayName(sender)} (${Math.round(durationSec)}d)`,
          body: promptZh ? `Dengar & cek nada "${promptZh}" sekarang!` : 'Dengar suara pasanganmu & kasih bintang feedback ✨',
          url: '/?tab=couple&sub=play',
          tag: `yulu-vn-${note.id}`,
          data: { kind: 'voicenote', voiceNoteId: note.id },
        })
        return send(res, 200, { ok: true, voiceNote: note, push })
      }

      if (action === 'voicenote_feedback') {
        const member = normalizeMember(body.member)
        const id = cleanText(body.voiceNoteId ?? body.id, 80)
        const badge = typeof body.badge === 'string' ? body.badge.trim() : ''
        if (!member || !id || !VALID_VOICE_FEEDBACK.has(badge)) {
          return send(res, 400, { ok: false, error: 'invalid_voice_feedback' })
        }
        const updated = await adapter.updateVoiceFeedback(id, badge, now)
        if (!updated) return send(res, 404, { ok: false, error: 'voicenote_not_found' })
        await notifyMember(adapter, updated.senderId, {
          title: `${displayName(member)} merespons Voice Note kamu`,
          body: `${badge}${updated.promptZh ? ` · ${updated.promptZh}` : ''}`,
          url: '/?tab=couple&sub=play',
          tag: `yulu-vn-fb-${updated.id}`,
        })
        return send(res, 200, { ok: true, voiceNote: updated })
      }

      // 10. Fase 2: Api Penyelamat (60-Second Streak Rescue)
      if (action === 'rescue_send') {
        const sender = normalizeMember(body.from ?? body.member)
        if (!sender) return send(res, 400, { ok: false, error: 'invalid_member' })
        const target = partnerOf(sender)
        const message =
          cleanText(body.message, 160) ||
          'Api Kembar kita butuh kamu! Kerjakan 3 kartu kilat (1 menit) biar streak tetap menyala 🔥'
        const rescue = await adapter.insertRescue({
          id: `rsc-${now}-${randomUUID().slice(0, 6)}`,
          senderId: sender,
          targetId: target,
          targetCards: 3,
          cardsDone: 0,
          status: 'pending',
          message,
          createdAt: now,
          completedAt: null,
        })
        const push = await notifyMember(adapter, target, {
          title: `🛡️ ${displayName(sender)} kirim Api Penyelamat!`,
          body: `Misi Kilat 3 Kartu (60 detik) — tap untuk selamatkan Couple Streak kita 🔥`,
          url: `/?action=rescue&rescueId=${encodeURIComponent(rescue.id)}`,
          tag: `yulu-rescue-${rescue.id}`,
          data: { kind: 'rescue', rescueId: rescue.id },
        })
        return send(res, 200, { ok: true, rescue, push })
      }

      if (action === 'rescue_complete') {
        const member = normalizeMember(body.member)
        const id = cleanText(body.rescueId ?? body.id, 80)
        if (!member || !id) return send(res, 400, { ok: false, error: 'invalid_rescue_complete' })
        const existing = await adapter.getRescue(id)
        if (!existing) return send(res, 404, { ok: false, error: 'rescue_not_found' })
        const cardsDone =
          typeof body.cardsDone === 'number' && Number.isFinite(body.cardsDone)
            ? Math.max(existing.targetCards, Math.floor(body.cardsDone))
            : existing.targetCards
        const saved = await adapter.updateRescue({
          ...existing,
          cardsDone,
          status: 'completed',
          completedAt: now,
        })
        const weekKey = currentWeekKey(now)
        const existingCoop = await adapter.getCoop(weekKey)
        await adapter.upsertCoop({
          weekKey,
          selectedStageId: existingCoop?.selectedStageId ?? 'default-sanctuary',
          bonusSteps: (existingCoop?.bonusSteps ?? 0) + 10,
          unlockedStages: existingCoop?.unlockedStages ?? ['default-sanctuary'],
          updatedAt: now,
        })
        await adapter.insertMessage({
          id: `msg-${now}-${randomUUID().slice(0, 8)}`,
          senderId: member,
          targetId: existing.senderId,
          kind: 'milestone',
          text: `Berhasil tuntaskan Misi Kilat 3 Kartu! Couple Streak selamat & menyala lagi 🛡️🔥`,
          zh: '连胜保住了！',
          pinyin: 'Liánshèng bǎozhù le!',
          meaning: 'Streak berhasil diselamatkan!',
          studyDateAt: null,
          beastLevel: null,
          reactions: {},
          readAt: null,
          dedupeKey: `rescue-done:${existing.id}`,
          createdAt: now,
        })
        await notifyMember(adapter, existing.senderId, {
          title: `🔥 ${displayName(member)} menyelamatkan Couple Streak!`,
          body: `Misi Kilat 3 Kartu selesai — Api Kembar tetap menyala emas!`,
          url: '/?tab=couple',
          tag: `yulu-rescue-done-${existing.id}`,
        })
        return send(res, 200, { ok: true, rescue: saved })
      }

      return send(res, 400, { ok: false, error: 'unknown_action' })
    } catch {
      return send(res, 503, { ok: false, error: 'couple_action_failed' })
    }
  }
}

let coupleSchemaUrl = ''
let coupleSchemaPromise: Promise<void> | null = null

async function ensureCoupleSchema(url: string, sql: ReturnType<typeof neon>): Promise<void> {
  if (coupleSchemaPromise && coupleSchemaUrl === url) return coupleSchemaPromise
  coupleSchemaUrl = url
  coupleSchemaPromise = (async () => {
    // Strictly ADDITIVE-ONLY DDL in isolated `yulu` schema; NEVER alters or touches `yulu.cloud_sync`.
    await sql`CREATE SCHEMA IF NOT EXISTS yulu`
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.push_subscriptions (
        endpoint TEXT PRIMARY KEY,
        member_id TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT,
        updated_at BIGINT NOT NULL
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.couple_presence (
        member_id TEXT PRIMARY KEY,
        last_seen_at BIGINT NOT NULL DEFAULT 0,
        page TEXT NOT NULL DEFAULT 'home',
        activity TEXT NOT NULL DEFAULT '',
        visiting_partner BOOLEAN NOT NULL DEFAULT FALSE,
        visiting_at BIGINT NOT NULL DEFAULT 0,
        study_date_at BIGINT,
        study_date_note TEXT,
        updated_at BIGINT NOT NULL DEFAULT 0
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.couple_messages (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        zh TEXT,
        pinyin TEXT,
        meaning TEXT,
        study_date_at BIGINT,
        beast_level INT,
        reactions JSONB NOT NULL DEFAULT '{}'::jsonb,
        read_at BIGINT,
        dedupe_key TEXT,
        created_at BIGINT NOT NULL
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS idx_yulu_couple_msg_created ON yulu.couple_messages (created_at DESC)`
    await sql`CREATE INDEX IF NOT EXISTS idx_yulu_couple_msg_dedupe ON yulu.couple_messages (dedupe_key, created_at DESC)`
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.couple_envelopes (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        zh TEXT NOT NULL,
        pinyin TEXT NOT NULL DEFAULT '',
        meaning TEXT NOT NULL,
        secret_note TEXT NOT NULL DEFAULT '',
        options JSONB NOT NULL DEFAULT '[]'::jsonb,
        answer_index INT NOT NULL DEFAULT 0,
        solved_at BIGINT,
        solved_correct BOOLEAN,
        answer_given TEXT,
        attempts INT NOT NULL DEFAULT 0,
        created_at BIGINT NOT NULL
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.couple_costudy (
        id TEXT PRIMARY KEY,
        host_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        duration_sec INT NOT NULL DEFAULT 600,
        started_at BIGINT NOT NULL,
        ends_at BIGINT NOT NULL,
        richie_joined_at BIGINT,
        renita_joined_at BIGINT,
        richie_cards INT NOT NULL DEFAULT 0,
        renita_cards INT NOT NULL DEFAULT 0,
        richie_status TEXT,
        renita_status TEXT,
        completed_at BIGINT,
        bonus_awarded BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at BIGINT NOT NULL
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.couple_coop (
        week_key TEXT PRIMARY KEY,
        selected_stage_id TEXT NOT NULL DEFAULT 'default-sanctuary',
        bonus_steps INT NOT NULL DEFAULT 0,
        unlocked_stages JSONB NOT NULL DEFAULT '["default-sanctuary"]'::jsonb,
        updated_at BIGINT NOT NULL
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.couple_voicenotes (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        audio_data TEXT NOT NULL,
        duration_sec REAL NOT NULL DEFAULT 0,
        prompt_zh TEXT,
        caption TEXT,
        feedback_badge TEXT,
        feedback_at BIGINT,
        created_at BIGINT NOT NULL
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS yulu.couple_rescues (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        target_cards INT NOT NULL DEFAULT 3,
        cards_done INT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        message TEXT NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        completed_at BIGINT
      )
    `
  })().catch((err) => {
    coupleSchemaPromise = null
    throw err
  })
  return coupleSchemaPromise
}

function parseJsonCol<T>(val: unknown, fallback: T): T {
  if (val == null) return fallback
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T
    } catch {
      return fallback
    }
  }
  return val as T
}

function mapMessageRow(r: any): CoupleMessageRow {
  const senderId = normalizeMember(r.sender_id ?? r.senderId ?? r.from) ?? 'richie'
  const targetId = normalizeMember(r.target_id ?? r.targetId) ?? partnerOf(senderId)
  const createdAt = Number(r.created_at ?? r.createdAt ?? r.at ?? 0)
  return {
    id: String(r.id),
    senderId,
    from: senderId,
    targetId,
    kind: String(r.kind),
    text: String(r.text),
    zh: r.zh ?? null,
    pinyin: r.pinyin ?? null,
    meaning: r.meaning ?? null,
    studyDateAt: r.study_date_at != null ? Number(r.study_date_at) : null,
    beastLevel: r.beast_level != null ? Number(r.beast_level) : null,
    reactions: parseJsonCol<Record<string, MemberId[]>>(r.reactions, {}),
    readAt: r.read_at != null ? Number(r.read_at) : null,
    dedupeKey: r.dedupe_key ?? null,
    createdAt,
    at: createdAt,
  }
}

function mapEnvelopeRow(r: any): CoupleEnvelopeRow {
  return {
    id: String(r.id),
    senderId: r.sender_id as MemberId,
    targetId: r.target_id as MemberId,
    mode: r.mode === 'challenge' ? 'challenge' : 'gift',
    zh: String(r.zh),
    pinyin: String(r.pinyin ?? ''),
    meaning: String(r.meaning),
    secretNote: String(r.secret_note ?? ''),
    options: parseJsonCol<string[]>(r.options, []),
    answerIndex: Number(r.answer_index ?? 0),
    solvedAt: r.solved_at != null ? Number(r.solved_at) : null,
    solvedCorrect: r.solved_correct === null || r.solved_correct === undefined ? null : Boolean(r.solved_correct),
    answerGiven: r.answer_given ?? null,
    attempts: Number(r.attempts ?? 0),
    createdAt: Number(r.created_at ?? 0),
  }
}

function mapCoStudyRow(r: any): CoupleCoStudyRow {
  return {
    id: String(r.id),
    hostId: r.host_id as MemberId,
    trackId: String(r.track_id),
    durationSec: Number(r.duration_sec ?? 600),
    startedAt: Number(r.started_at ?? 0),
    endsAt: Number(r.ends_at ?? 0),
    richieJoinedAt: r.richie_joined_at != null ? Number(r.richie_joined_at) : null,
    renitaJoinedAt: r.renita_joined_at != null ? Number(r.renita_joined_at) : null,
    richieCards: Number(r.richie_cards ?? 0),
    renitaCards: Number(r.renita_cards ?? 0),
    richieStatus: r.richie_status ?? null,
    renitaStatus: r.renita_status ?? null,
    completedAt: r.completed_at != null ? Number(r.completed_at) : null,
    bonusAwarded: Boolean(r.bonus_awarded),
    updatedAt: Number(r.updated_at ?? 0),
  }
}

function mapVoiceRow(r: any): CoupleVoiceNoteRow {
  return {
    id: String(r.id),
    senderId: r.sender_id as MemberId,
    targetId: r.target_id as MemberId,
    mimeType: String(r.mime_type),
    audioData: String(r.audio_data),
    durationSec: Number(r.duration_sec ?? 0),
    promptZh: r.prompt_zh ?? null,
    caption: r.caption ?? null,
    feedbackBadge: r.feedback_badge ?? null,
    feedbackAt: r.feedback_at != null ? Number(r.feedback_at) : null,
    createdAt: Number(r.created_at ?? 0),
  }
}

function mapRescueRow(r: any): CoupleRescueRow {
  return {
    id: String(r.id),
    senderId: r.sender_id as MemberId,
    targetId: r.target_id as MemberId,
    targetCards: Number(r.target_cards ?? 3),
    cardsDone: Number(r.cards_done ?? 0),
    status: r.status === 'completed' ? 'completed' : 'pending',
    message: String(r.message ?? ''),
    createdAt: Number(r.created_at ?? 0),
    completedAt: r.completed_at != null ? Number(r.completed_at) : null,
  }
}

export function getNeonCoupleAdapter(): CoupleAdapter {
  const url = (process.env.YULU_DATABASE_URL || process.env.DATABASE_URL || '').trim()
  if (!url) {
    return {
      enabled: false,
      listPresence: async () => [],
      upsertPresence: async (row) => row,
      listMessages: async () => [],
      findRecentDedupe: async () => false,
      insertMessage: async (row) => row,
      toggleReaction: async () => null,
      markMessagesRead: async () => 0,
      listEnvelopes: async () => [],
      insertEnvelope: async (row) => row,
      getEnvelope: async () => null,
      updateEnvelope: async (row) => row,
      getLatestCoStudy: async () => null,
      upsertCoStudy: async (row) => row,
      getCoop: async () => null,
      upsertCoop: async (row) => row,
      listVoiceNotes: async () => [],
      insertVoiceNote: async (row) => row,
      updateVoiceFeedback: async () => null,
      listRescues: async () => [],
      insertRescue: async (row) => row,
      getRescue: async () => null,
      updateRescue: async (row) => row,
      listPushSubscriptions: async () => [],
      removePushSubscription: async () => {},
    }
  }
  const sql = neon(url)
  return {
    enabled: true,
    listPresence: async () => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_presence`) as any[]
      return rows.map((r) => ({
        memberId: r.member_id as MemberId,
        lastSeenAt: Number(r.last_seen_at ?? 0),
        page: String(r.page ?? 'home'),
        activity: String(r.activity ?? ''),
        visitingPartner: Boolean(r.visiting_partner),
        visitingAt: Number(r.visiting_at ?? 0),
        studyDateAt: r.study_date_at != null ? Number(r.study_date_at) : null,
        studyDateNote: r.study_date_note ?? null,
        updatedAt: Number(r.updated_at ?? 0),
      }))
    },
    upsertPresence: async (row) => {
      await ensureCoupleSchema(url, sql)
      await sql`
        INSERT INTO yulu.couple_presence (
          member_id, last_seen_at, page, activity, visiting_partner, visiting_at, study_date_at, study_date_note, updated_at
        ) VALUES (
          ${row.memberId}, ${row.lastSeenAt}, ${row.page}, ${row.activity}, ${row.visitingPartner}, ${row.visitingAt}, ${row.studyDateAt}, ${row.studyDateNote}, ${row.updatedAt}
        )
        ON CONFLICT (member_id) DO UPDATE SET
          last_seen_at = EXCLUDED.last_seen_at,
          page = EXCLUDED.page,
          activity = EXCLUDED.activity,
          visiting_partner = EXCLUDED.visiting_partner,
          visiting_at = EXCLUDED.visiting_at,
          study_date_at = EXCLUDED.study_date_at,
          study_date_note = EXCLUDED.study_date_note,
          updated_at = EXCLUDED.updated_at
      `
      return row
    },
    listMessages: async (limit = 40) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`
        SELECT * FROM yulu.couple_messages
        ORDER BY created_at DESC
        LIMIT ${limit}
      `) as any[]
      return rows.map(mapMessageRow)
    },
    findRecentDedupe: async (dedupeKey, sinceMs) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`
        SELECT id FROM yulu.couple_messages
        WHERE dedupe_key = ${dedupeKey} AND created_at >= ${sinceMs}
        LIMIT 1
      `) as any[]
      return rows.length > 0
    },
    insertMessage: async (row) => {
      await ensureCoupleSchema(url, sql)
      const reactionsJson = JSON.stringify(row.reactions)
      await sql`
        INSERT INTO yulu.couple_messages (
          id, sender_id, target_id, kind, text, zh, pinyin, meaning, study_date_at, beast_level, reactions, read_at, dedupe_key, created_at
        ) VALUES (
          ${row.id}, ${row.senderId}, ${row.targetId}, ${row.kind}, ${row.text}, ${row.zh}, ${row.pinyin}, ${row.meaning}, ${row.studyDateAt}, ${row.beastLevel}, ${reactionsJson}::jsonb, ${row.readAt}, ${row.dedupeKey}, ${row.createdAt}
        )
      `
      return row
    },
    toggleReaction: async (messageId, emoji, memberId) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_messages WHERE id = ${messageId} LIMIT 1`) as any[]
      if (!rows[0]) return null
      const msg = mapMessageRow(rows[0])
      const list = new Set<MemberId>(Array.isArray(msg.reactions[emoji]) ? msg.reactions[emoji] : [])
      if (list.has(memberId)) list.delete(memberId)
      else list.add(memberId)
      const nextReactions = { ...msg.reactions }
      if (list.size > 0) nextReactions[emoji] = [...list]
      else delete nextReactions[emoji]
      const json = JSON.stringify(nextReactions)
      await sql`UPDATE yulu.couple_messages SET reactions = ${json}::jsonb WHERE id = ${messageId}`
      return { ...msg, reactions: nextReactions }
    },
    markMessagesRead: async (targetId, readAt) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`
        UPDATE yulu.couple_messages
        SET read_at = ${readAt}
        WHERE target_id = ${targetId} AND read_at IS NULL
        RETURNING id
      `) as any[]
      return rows.length
    },
    listEnvelopes: async (limit = 12) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_envelopes ORDER BY created_at DESC LIMIT ${limit}`) as any[]
      return rows.map(mapEnvelopeRow)
    },
    insertEnvelope: async (row) => {
      await ensureCoupleSchema(url, sql)
      const optsJson = JSON.stringify(row.options)
      await sql`
        INSERT INTO yulu.couple_envelopes (
          id, sender_id, target_id, mode, zh, pinyin, meaning, secret_note, options, answer_index, solved_at, solved_correct, answer_given, attempts, created_at
        ) VALUES (
          ${row.id}, ${row.senderId}, ${row.targetId}, ${row.mode}, ${row.zh}, ${row.pinyin}, ${row.meaning}, ${row.secretNote}, ${optsJson}::jsonb, ${row.answerIndex}, ${row.solvedAt}, ${row.solvedCorrect}, ${row.answerGiven}, ${row.attempts}, ${row.createdAt}
        )
      `
      return row
    },
    getEnvelope: async (id) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_envelopes WHERE id = ${id} LIMIT 1`) as any[]
      return rows[0] ? mapEnvelopeRow(rows[0]) : null
    },
    updateEnvelope: async (row) => {
      await ensureCoupleSchema(url, sql)
      await sql`
        UPDATE yulu.couple_envelopes
        SET solved_at = ${row.solvedAt}, solved_correct = ${row.solvedCorrect}, answer_given = ${row.answerGiven}, attempts = ${row.attempts}
        WHERE id = ${row.id}
      `
      return row
    },
    getLatestCoStudy: async () => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_costudy ORDER BY started_at DESC LIMIT 1`) as any[]
      return rows[0] ? mapCoStudyRow(rows[0]) : null
    },
    upsertCoStudy: async (row) => {
      await ensureCoupleSchema(url, sql)
      await sql`
        INSERT INTO yulu.couple_costudy (
          id, host_id, track_id, duration_sec, started_at, ends_at, richie_joined_at, renita_joined_at,
          richie_cards, renita_cards, richie_status, renita_status, completed_at, bonus_awarded, updated_at
        ) VALUES (
          ${row.id}, ${row.hostId}, ${row.trackId}, ${row.durationSec}, ${row.startedAt}, ${row.endsAt},
          ${row.richieJoinedAt}, ${row.renitaJoinedAt}, ${row.richieCards}, ${row.renitaCards},
          ${row.richieStatus}, ${row.renitaStatus}, ${row.completedAt}, ${row.bonusAwarded}, ${row.updatedAt}
        )
        ON CONFLICT (id) DO UPDATE SET
          track_id = EXCLUDED.track_id,
          richie_joined_at = EXCLUDED.richie_joined_at,
          renita_joined_at = EXCLUDED.renita_joined_at,
          richie_cards = EXCLUDED.richie_cards,
          renita_cards = EXCLUDED.renita_cards,
          richie_status = EXCLUDED.richie_status,
          renita_status = EXCLUDED.renita_status,
          completed_at = EXCLUDED.completed_at,
          bonus_awarded = EXCLUDED.bonus_awarded,
          updated_at = EXCLUDED.updated_at
      `
      return row
    },
    getCoop: async (weekKey) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_coop WHERE week_key = ${weekKey} LIMIT 1`) as any[]
      if (!rows[0]) return null
      return {
        weekKey: String(rows[0].week_key),
        selectedStageId: String(rows[0].selected_stage_id || 'default-sanctuary'),
        bonusSteps: Number(rows[0].bonus_steps ?? 0),
        unlockedStages: parseJsonCol<string[]>(rows[0].unlocked_stages, ['default-sanctuary']),
        updatedAt: Number(rows[0].updated_at ?? 0),
      }
    },
    upsertCoop: async (row) => {
      await ensureCoupleSchema(url, sql)
      const unlockedJson = JSON.stringify(row.unlockedStages)
      await sql`
        INSERT INTO yulu.couple_coop (week_key, selected_stage_id, bonus_steps, unlocked_stages, updated_at)
        VALUES (${row.weekKey}, ${row.selectedStageId}, ${row.bonusSteps}, ${unlockedJson}::jsonb, ${row.updatedAt})
        ON CONFLICT (week_key) DO UPDATE SET
          selected_stage_id = EXCLUDED.selected_stage_id,
          bonus_steps = EXCLUDED.bonus_steps,
          unlocked_stages = EXCLUDED.unlocked_stages,
          updated_at = EXCLUDED.updated_at
      `
      return row
    },
    listVoiceNotes: async (limit = 12) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_voicenotes ORDER BY created_at DESC LIMIT ${limit}`) as any[]
      return rows.map(mapVoiceRow)
    },
    insertVoiceNote: async (row) => {
      await ensureCoupleSchema(url, sql)
      await sql`
        INSERT INTO yulu.couple_voicenotes (
          id, sender_id, target_id, mime_type, audio_data, duration_sec, prompt_zh, caption, feedback_badge, feedback_at, created_at
        ) VALUES (
          ${row.id}, ${row.senderId}, ${row.targetId}, ${row.mimeType}, ${row.audioData}, ${row.durationSec}, ${row.promptZh}, ${row.caption}, ${row.feedbackBadge}, ${row.feedbackAt}, ${row.createdAt}
        )
      `
      return row
    },
    updateVoiceFeedback: async (id, badge, at) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`
        UPDATE yulu.couple_voicenotes
        SET feedback_badge = ${badge}, feedback_at = ${at}
        WHERE id = ${id}
        RETURNING *
      `) as any[]
      return rows[0] ? mapVoiceRow(rows[0]) : null
    },
    listRescues: async (limit = 8) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_rescues ORDER BY created_at DESC LIMIT ${limit}`) as any[]
      return rows.map(mapRescueRow)
    },
    insertRescue: async (row) => {
      await ensureCoupleSchema(url, sql)
      await sql`
        INSERT INTO yulu.couple_rescues (
          id, sender_id, target_id, target_cards, cards_done, status, message, created_at, completed_at
        ) VALUES (
          ${row.id}, ${row.senderId}, ${row.targetId}, ${row.targetCards}, ${row.cardsDone}, ${row.status}, ${row.message}, ${row.createdAt}, ${row.completedAt}
        )
      `
      return row
    },
    getRescue: async (id) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`SELECT * FROM yulu.couple_rescues WHERE id = ${id} LIMIT 1`) as any[]
      return rows[0] ? mapRescueRow(rows[0]) : null
    },
    updateRescue: async (row) => {
      await ensureCoupleSchema(url, sql)
      await sql`
        UPDATE yulu.couple_rescues
        SET cards_done = ${row.cardsDone}, status = ${row.status}, completed_at = ${row.completedAt}
        WHERE id = ${row.id}
      `
      return row
    },
    listPushSubscriptions: async (memberId) => {
      await ensureCoupleSchema(url, sql)
      const rows = (await sql`
        SELECT endpoint, p256dh, auth
        FROM yulu.push_subscriptions
        WHERE member_id = ${memberId}
        ORDER BY updated_at DESC
        LIMIT 20
      `) as any[]
      return rows.map((r) => ({
        endpoint: String(r.endpoint),
        p256dh: String(r.p256dh),
        auth: String(r.auth),
      }))
    },
    removePushSubscription: async (endpoint) => {
      await ensureCoupleSchema(url, sql)
      await sql`DELETE FROM yulu.push_subscriptions WHERE endpoint = ${endpoint}`
    },
  }
}

export default createCoupleHandler(getNeonCoupleAdapter)
