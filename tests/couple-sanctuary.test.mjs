import assert from 'node:assert/strict'
import test from 'node:test'
import { createCoupleHandler } from '../api/couple.ts'
import { createPushHandler } from '../api/push.ts'
import {
  buildSmartReminderSuggestion,
  computeCoopProgress,
  computeTwinFlame,
} from '../src/lib/couplePlayground.ts'
import {
  collapseDuplicateCoupleEvents,
  countUnreadPartnerEvents,
  feedSeenKeyFor,
  mapApiMessage,
  markCoupleFeedSeen,
  resolveCoupleSender,
} from '../src/lib/coupleSync.ts'

function makeResponse() {
  return {
    statusCode: 0,
    headers: {},
    raw: '',
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v
    },
    end(chunk) {
      this.raw = String(chunk ?? '')
    },
    json() {
      return JSON.parse(this.raw)
    },
  }
}

async function callHandler(handler, method, url, body) {
  const res = makeResponse()
  await handler({ method, url, body }, res)
  return { status: res.statusCode, data: res.json() }
}

function makeMemoryCoupleAdapter() {
  const presence = new Map()
  const messages = []
  const envelopes = []
  let latestCoStudy = null
  const coopByWeek = new Map()
  const voiceNotes = []
  const rescues = []
  const pushSubs = {
    richie: [
      { endpoint: 'https://web.push.apple.com/richie-1', p256dh: 'p256-r', auth: 'auth-r' },
    ],
    renita: [
      { endpoint: 'https://web.push.apple.com/renita-1', p256dh: 'p256-n', auth: 'auth-n' },
    ],
  }

  return {
    pushSubs,
    adapter: {
      enabled: true,
      async listPresence() {
        return [...presence.values()]
      },
      async upsertPresence(row) {
        presence.set(row.memberId, row)
        return row
      },
      async listMessages(limit = 40) {
        return [...messages].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
      },
      async findRecentDedupe(key, sinceMs) {
        return messages.some((m) => m.dedupeKey === key && m.createdAt >= sinceMs)
      },
      async insertMessage(row) {
        messages.push({ ...row, reactions: { ...(row.reactions ?? {}) } })
        return row
      },
      async toggleReaction(messageId, emoji, memberId) {
        const msg = messages.find((m) => m.id === messageId)
        if (!msg) return null
        const set = new Set(msg.reactions[emoji] ?? [])
        if (set.has(memberId)) set.delete(memberId)
        else set.add(memberId)
        if (set.size > 0) msg.reactions[emoji] = [...set]
        else delete msg.reactions[emoji]
        return { ...msg, reactions: { ...msg.reactions } }
      },
      async markMessagesRead(targetId, readAt) {
        let n = 0
        for (const m of messages) {
          if (m.targetId === targetId && !m.readAt) {
            m.readAt = readAt
            n++
          }
        }
        return n
      },
      async listEnvelopes(limit = 12) {
        return [...envelopes].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
      },
      async insertEnvelope(row) {
        envelopes.push({ ...row })
        return row
      },
      async getEnvelope(id) {
        return envelopes.find((e) => e.id === id) ?? null
      },
      async updateEnvelope(row) {
        const idx = envelopes.findIndex((e) => e.id === row.id)
        if (idx >= 0) envelopes[idx] = { ...row }
        return row
      },
      async getLatestCoStudy() {
        return latestCoStudy ? { ...latestCoStudy } : null
      },
      async upsertCoStudy(row) {
        latestCoStudy = { ...row }
        return row
      },
      async getCoop(weekKey) {
        return coopByWeek.get(weekKey) ?? null
      },
      async upsertCoop(row) {
        coopByWeek.set(row.weekKey, { ...row })
        return row
      },
      async listVoiceNotes(limit = 12) {
        return [...voiceNotes].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
      },
      async insertVoiceNote(row) {
        voiceNotes.push({ ...row })
        return row
      },
      async updateVoiceFeedback(id, badge, at) {
        const vn = voiceNotes.find((x) => x.id === id)
        if (!vn) return null
        vn.feedbackBadge = badge
        vn.feedbackAt = at
        return { ...vn }
      },
      async listRescues(limit = 8) {
        return [...rescues].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
      },
      async insertRescue(row) {
        rescues.push({ ...row })
        return row
      },
      async getRescue(id) {
        return rescues.find((x) => x.id === id) ?? null
      },
      async updateRescue(row) {
        const idx = rescues.findIndex((x) => x.id === row.id)
        if (idx >= 0) rescues[idx] = { ...row }
        return row
      },
      async listPushSubscriptions(memberId) {
        return [...(pushSubs[memberId] ?? [])]
      },
      async removePushSubscription(endpoint) {
        for (const m of ['richie', 'renita']) {
          pushSubs[m] = pushSubs[m].filter((s) => s.endpoint !== endpoint)
        }
      },
    },
  }
}

const TEST_VAPID_ENV = {
  YULU_VAPID_PUBLIC_KEY: 'BTestPublicKeyForUnitTestOnly1234567890',
  YULU_VAPID_PRIVATE_KEY: 'TestPrivateKeyUnitOnly123456',
  YULU_VAPID_SUBJECT: 'mailto:test@yulu.trolive.id',
}

test('couple API handles concurrent messages without race loss, isolates unread counts, toggles reactions, and dispatches push', async () => {
  const { adapter } = makeMemoryCoupleAdapter()
  const pushed = []
  let clock = 1_796_000_000_000
  const handler = createCoupleHandler(adapter, {
    env: TEST_VAPID_ENV,
    now: () => ++clock,
    sendNotification: async (sub, payload) => {
      pushed.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) })
    },
  })

  // Concurrent pings from Richie and Renita simultaneously
  const [r1, r2] = await Promise.all([
    callHandler(handler, 'POST', '/api/couple?action=message', {
      from: 'richie',
      kind: 'call',
      text: 'Yuk 10 menit bareng!',
      zh: '我们一起学习吧！',
      pinyin: 'Wǒmen yīqǐ xuéxí ba!',
      meaning: 'Yuk belajar bareng!',
    }),
    callHandler(handler, 'POST', '/api/couple?action=message', {
      from: 'renita',
      kind: 'cheer',
      text: 'Semangat HSK 4!',
      zh: '加油宝贝！',
    }),
  ])

  assert.equal(r1.status, 200)
  assert.equal(r2.status, 200)
  assert.equal(pushed.length, 2, 'each message dispatches Web Push to the partner')

  // Unread counts are isolated per member
  const richieRoom = await callHandler(handler, 'GET', '/api/couple?member=richie')
  const renitaRoom = await callHandler(handler, 'GET', '/api/couple?member=renita')
  assert.equal(richieRoom.data.messages.length, 2)
  assert.equal(richieRoom.data.unreadCount, 1)
  assert.equal(renitaRoom.data.unreadCount, 1)

  // Marking Richie read does NOT clear Renita's unread badge
  await callHandler(handler, 'POST', '/api/couple?action=mark_read', { member: 'richie' })
  const richieAfter = await callHandler(handler, 'GET', '/api/couple?member=richie')
  const renitaAfter = await callHandler(handler, 'GET', '/api/couple?member=renita')
  assert.equal(richieAfter.data.unreadCount, 0)
  assert.equal(renitaAfter.data.unreadCount, 1)

  // Emoji reaction toggle add & remove
  const msgId = r1.data.message.id
  const react1 = await callHandler(handler, 'POST', '/api/couple?action=react', {
    member: 'renita',
    messageId: msgId,
    emoji: '❤️',
  })
  assert.deepEqual(react1.data.message.reactions['❤️'], ['renita'])
  const react2 = await callHandler(handler, 'POST', '/api/couple?action=react', {
    member: 'renita',
    messageId: msgId,
    emoji: '❤️',
  })
  assert.equal(react2.data.message.reactions['❤️'], undefined)

  // Cooldown dedupe suppresses duplicate auto-celebrations
  const celeb1 = await callHandler(handler, 'POST', '/api/couple?action=message', {
    from: 'richie',
    kind: 'milestone',
    text: 'Target harian selesai!',
    dedupeKey: 'goal-richie-2026-11-30',
    cooldownMs: 3600_000,
  })
  const celeb2 = await callHandler(handler, 'POST', '/api/couple?action=message', {
    from: 'richie',
    kind: 'milestone',
    text: 'Target harian selesai!',
    dedupeKey: 'goal-richie-2026-11-30',
    cooldownMs: 3600_000,
  })
  assert.equal(celeb1.data.skipped, undefined)
  assert.equal(celeb2.data.skipped, 'cooldown')
})

test('couple API supports presence peeking + all Fase 2 flows (Envelopes, Co-Study, Co-Op Stage, Voice Notes, Streak Rescue)', async () => {
  const { adapter } = makeMemoryCoupleAdapter()
  const pushed = []
  let clock = 1_796_000_100_000
  const handler = createCoupleHandler(adapter, {
    env: TEST_VAPID_ENV,
    now: () => (clock += 500),
    sendNotification: async (sub, payload) => {
      pushed.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) })
    },
  })

  // 1. Live presence + peeking
  await callHandler(handler, 'POST', '/api/couple?action=presence', {
    member: 'renita',
    page: 'couple',
    activity: 'Di Ruang Berdua',
    visitingPartner: true,
  })
  const roomForRichie = await callHandler(handler, 'GET', '/api/couple?member=richie')
  assert.equal(roomForRichie.data.presence.partnerOnline, true)
  assert.equal(roomForRichie.data.presence.partnerPeeking, true)

  // 2. Daily Gift Envelope (Richie -> Renita) & No-Hint Challenge (Renita -> Richie)
  const gift = await callHandler(handler, 'POST', '/api/couple?action=envelope_create', {
    from: 'richie',
    mode: 'gift',
    zh: '想你',
    pinyin: 'xiǎng nǐ',
    meaning: 'Kangen kamu',
    secretNote: 'Semangat terus ya!',
    options: ['Kangen kamu', 'Terima kasih', 'Halo', 'Besok'],
    answerIndex: 0,
  })
  assert.equal(gift.status, 200)
  const solvedGift = await callHandler(handler, 'POST', '/api/couple?action=envelope_solve', {
    member: 'renita',
    envelopeId: gift.data.envelope.id,
    pickedIndex: 0,
  })
  assert.equal(solvedGift.data.correct, true)
  assert.ok(solvedGift.data.envelope.solvedAt)

  const challenge = await callHandler(handler, 'POST', '/api/couple?action=envelope_create', {
    from: 'renita',
    mode: 'challenge',
    zh: '坚持',
    pinyin: 'jiānchí',
    meaning: 'Konsisten',
    secretNote: 'Jangan salah ya!',
  })
  const wrongChallenge = await callHandler(handler, 'POST', '/api/couple?action=envelope_solve', {
    member: 'richie',
    envelopeId: challenge.data.envelope.id,
    answer: '加油',
  })
  assert.equal(wrongChallenge.data.correct, false)
  assert.ok(wrongChallenge.data.envelope.solvedAt)

  // 3. Co-Study Live 10 Menit (+15 bonus Co-Op steps when both join & finish)
  const csStart = await callHandler(handler, 'POST', '/api/couple?action=costudy_start', {
    member: 'richie',
    trackId: 'lofi',
    durationSec: 600,
  })
  assert.equal(csStart.status, 200)
  await callHandler(handler, 'POST', '/api/couple?action=costudy_join', { member: 'renita', status: 'Siap fokus!' })
  const csProg = await callHandler(handler, 'POST', '/api/couple?action=costudy_progress', {
    member: 'renita',
    cardsDelta: 4,
  })
  assert.equal(csProg.data.costudy.renitaCards, 4)
  const csDone = await callHandler(handler, 'POST', '/api/couple?action=costudy_complete', { member: 'richie' })
  assert.equal(csDone.data.costudy.bonusAwarded, true)

  // 4. Co-Op Stage Switch
  const stageRes = await callHandler(handler, 'POST', '/api/couple?action=coop_stage', {
    stageId: 'hangzhou-lantern',
    unlockedStages: ['default-sanctuary', 'hangzhou-lantern'],
  })
  assert.equal(stageRes.status, 200)
  assert.equal(stageRes.data.coop.selectedStageId, 'hangzhou-lantern')
  assert.equal(stageRes.data.coop.bonusSteps, 15)

  // 5. Voice Note 10s (iOS audio/mp4 accepted, invalid mime rejected, feedback badge saved)
  const badVn = await callHandler(handler, 'POST', '/api/couple?action=voicenote_send', {
    from: 'renita',
    mimeType: 'application/x-evil',
    audioData: 'data:application/x-evil;base64,AAAA',
    durationSec: 4,
  })
  assert.equal(badVn.status, 400)

  const goodVn = await callHandler(handler, 'POST', '/api/couple?action=voicenote_send', {
    from: 'renita',
    mimeType: 'audio/mp4',
    audioData: 'data:audio/mp4;base64,AAAAIGZ0eXBtcDQy',
    durationSec: 5,
    promptZh: '你好，谢谢你！',
  })
  assert.equal(goodVn.status, 200)
  const fb = await callHandler(handler, 'POST', '/api/couple?action=voicenote_feedback', {
    member: 'richie',
    voiceNoteId: goodVn.data.voiceNote.id,
    badge: '🌟 Nada sempurna!',
  })
  assert.equal(fb.data.voiceNote.feedbackBadge, '🌟 Nada sempurna!')

  // 6. 60-Second Streak Rescue (+10 Co-Op steps)
  const rsc = await callHandler(handler, 'POST', '/api/couple?action=rescue_send', {
    from: 'richie',
    message: 'Yuk 3 kartu kilat!',
  })
  assert.equal(rsc.status, 200)
  const rescuePush = pushed.find((p) => p.payload.url.includes('action=rescue'))
  assert.ok(rescuePush, 'rescue_send dispatches deep-link Web Push with action=rescue')

  const rscDone = await callHandler(handler, 'POST', '/api/couple?action=rescue_complete', {
    member: 'renita',
    rescueId: rsc.data.rescue.id,
    cardsDone: 3,
  })
  assert.equal(rscDone.data.rescue.status, 'completed')
  const finalRoom = await callHandler(handler, 'GET', '/api/couple?member=richie')
  assert.equal(finalRoom.data.coop.bonusSteps, 25, '15 Co-Study + 10 Rescue = 25 bonus Co-Op steps')
})

test('push API validates endpoints, persists subscriptions, sends test push, and auto-prunes 410 endpoints', async () => {
  const subs = []
  const adapter = {
    enabled: true,
    async listByMember(memberId) {
      return subs.filter((s) => s.memberId === memberId)
    },
    async upsert(row) {
      const idx = subs.findIndex((s) => s.endpoint === row.endpoint)
      if (idx >= 0) subs[idx] = row
      else subs.push(row)
    },
    async removeByEndpoint(endpoint) {
      const before = subs.length
      for (let i = subs.length - 1; i >= 0; i--) {
        if (subs[i].endpoint === endpoint) subs.splice(i, 1)
      }
      return before - subs.length
    },
  }

  let failExpired = false
  const handler = createPushHandler(adapter, {
    env: TEST_VAPID_ENV,
    sendNotification: async (sub) => {
      if (failExpired && sub.endpoint.includes('expired')) {
        const err = new Error('Gone')
        err.statusCode = 410
        throw err
      }
    },
  })

  const cfg = await callHandler(handler, 'GET', '/api/push?action=config&member=richie')
  assert.equal(cfg.data.configured, true)
  assert.equal(cfg.data.publicKey, TEST_VAPID_ENV.YULU_VAPID_PUBLIC_KEY)

  const badSub = await callHandler(handler, 'POST', '/api/push?action=subscribe', {
    member: 'richie',
    subscription: { endpoint: 'http://insecure.local', keys: { p256dh: 'a', auth: 'b' } },
  })
  assert.equal(badSub.status, 400)

  const okSub = await callHandler(handler, 'POST', '/api/push?action=subscribe', {
    member: 'richie',
    subscription: {
      endpoint: 'https://web.push.apple.com/expired-device',
      keys: { p256dh: 'p256-test', auth: 'auth-test' },
    },
  })
  assert.equal(okSub.status, 200)
  assert.equal(subs.length, 1)

  // Expired 410 subscription gets pruned automatically on test push
  failExpired = true
  const testRes = await callHandler(handler, 'POST', '/api/push?action=test', { member: 'richie' })
  assert.equal(testRes.status, 200)
  assert.equal(testRes.data.expiredCount, 1)
  assert.equal(subs.length, 0, '410 Gone subscription pruned automatically')
})

test('per-profile seen marker isolates Richie and Renita unread badges on shared devices', () => {
  assert.notEqual(feedSeenKeyFor('richie'), feedSeenKeyFor('renita'))
  const store = new Map()
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  }
  const events = [
    { id: '1', from: 'richie', kind: 'call', text: 'Yuk!', at: 5000, readAt: null },
    { id: '2', from: 'renita', kind: 'cheer', text: 'Semangat!', at: 6000, readAt: null },
  ]
  markCoupleFeedSeen(7000, 'richie', storage)
  assert.equal(countUnreadPartnerEvents(events, 'richie', storage), 0)
  assert.equal(countUnreadPartnerEvents(events, 'renita', storage), 1)
})

test('Twin Flame, Co-Op Stage unlock, and Smart Context Reminder compute accurately', () => {
  const today = '2026-11-30'
  const yest = '2026-11-29'
  const lit = computeTwinFlame({
    richieLog: { [yest]: { cards: 12 }, [today]: { cards: 5 } },
    renitaLog: { [yest]: { cards: 8 }, [today]: { cards: 3 } },
    todayKey: today,
    nowMs: new Date('2026-11-30T12:00:00+08:00').getTime(),
  })
  assert.equal(lit.state, 'lit')
  assert.equal(lit.twinStreakDays, 2)

  const half = computeTwinFlame({
    richieLog: { [today]: { cards: 10 } },
    renitaLog: {},
    todayKey: today,
    nowMs: new Date('2026-11-30T12:00:00+08:00').getTime(),
  })
  assert.equal(half.state, 'half')
  assert.equal(half.waitingMember, 'renita')

  const coop = computeCoopProgress({
    richieWeeklySteps: 50,
    renitaWeeklySteps: 35,
    bonusSteps: 10,
    twinStreakDays: 2,
  })
  assert.equal(coop.totalSteps, 95)
  assert.ok(coop.unlockedStages.includes('hangzhou-lantern'))
  assert.ok(coop.unlockedStages.includes('sakura-garden'))
  assert.equal(coop.unlockedStages.includes('jade-teahouse'), false)

  const remStreak = buildSmartReminderSuggestion({
    partnerName: 'Renita',
    partnerTrack: 'hsk1',
    partnerTodayCards: 0,
    partnerDueCount: 4,
    twinStreakDays: 3,
  })
  assert.match(remStreak.label, /Api Kembar/)

  const remDue = buildSmartReminderSuggestion({
    partnerName: 'Renita',
    partnerTrack: 'hsk1',
    partnerTodayCards: 4,
    partnerDueCount: 7,
    twinStreakDays: 0,
  })
  assert.match(remDue.label, /7 kata/)
})

test('Berdua sender identity never turns Renita into Richie and auto-dedupes repeated messages within 60s', async () => {
  // 1. Client sender resolution across all wire shapes (senderId only, from only, targetId fallback)
  assert.equal(resolveCoupleSender({ senderId: 'renita' }), 'renita')
  assert.equal(resolveCoupleSender({ from: 'renita' }), 'renita')
  assert.equal(resolveCoupleSender({ senderId: 'richie', targetId: 'renita' }), 'richie')
  assert.equal(resolveCoupleSender({ targetId: 'richie' }), 'renita')

  const mappedFromServerOnlySenderId = mapApiMessage({
    id: 'msg-renita-1',
    senderId: 'renita',
    targetId: 'richie',
    kind: 'cheer',
    text: 'Bangga banget sama progres belajarmu hari ini!',
    createdAt: 1_796_000_000_000,
    reactions: {},
  })
  assert.equal(mappedFromServerOnlySenderId.from, 'renita')
  assert.equal(mappedFromServerOnlySenderId.senderId, 'renita')

  // 2. Client collapseDuplicateCoupleEvents hides historical 3x duplicates while preserving distinct senders
  const collapsed = collapseDuplicateCoupleEvents([
    { id: 'd3', from: 'renita', senderId: 'renita', kind: 'cheer', text: 'Bangga banget!', at: 1_796_000_005_000 },
    { id: 'd2', from: 'renita', senderId: 'renita', kind: 'cheer', text: 'Bangga banget!', at: 1_796_000_002_000 },
    { id: 'd1', from: 'renita', senderId: 'renita', kind: 'cheer', text: 'Bangga banget!', at: 1_796_000_000_000 },
    { id: 'r1', from: 'richie', senderId: 'richie', kind: 'cheer', text: 'Bangga banget!', at: 1_796_000_001_000 },
  ])
  assert.equal(collapsed.length, 2)
  assert.deepEqual(
    collapsed.map((e) => e.from).sort(),
    ['renita', 'richie'],
  )

  // 3. Server API returns BOTH senderId and from, and auto-deduplicates repeated messages within 60s without explicit dedupeKey
  const { adapter } = makeMemoryCoupleAdapter()
  let clock = 1_796_000_200_000
  const handler = createCoupleHandler(adapter, {
    env: TEST_VAPID_ENV,
    now: () => clock,
    sendNotification: async () => {},
  })

  const first = await callHandler(handler, 'POST', '/api/couple?action=message', {
    senderId: 'renita',
    kind: 'cheer',
    text: 'Gas terus! Sedikit lagi naik level',
  })
  assert.equal(first.status, 200)
  assert.equal(first.data.message.senderId, 'renita')
  assert.equal(first.data.message.from, 'renita')
  assert.equal(first.data.deduplicated, undefined)

  // Same message 3 seconds later -> automatically deduplicated!
  clock += 3_000
  const dup = await callHandler(handler, 'POST', '/api/couple?action=message', {
    from: 'renita',
    kind: 'cheer',
    text: 'Gas terus! Sedikit lagi naik level',
  })
  assert.equal(dup.status, 200)
  assert.equal(dup.data.skipped, 'cooldown')
  assert.equal(dup.data.deduplicated, true)

  // After 61 seconds -> allowed again
  clock += 61_000
  const afterWindow = await callHandler(handler, 'POST', '/api/couple?action=message', {
    from: 'renita',
    kind: 'cheer',
    text: 'Gas terus! Sedikit lagi naik level',
  })
  assert.equal(afterWindow.status, 200)
  assert.equal(afterWindow.data.skipped, undefined)

  const room = await callHandler(handler, 'GET', '/api/couple?member=richie')
  assert.equal(room.data.messages.length, 2)
  assert.ok(room.data.messages.every((m) => m.senderId === 'renita' && m.from === 'renita'))
})
