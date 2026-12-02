import test from 'node:test'
import assert from 'node:assert/strict'
import { ALL_SONGS, CURATED_CLIPS, resolveLessonPlayback, resolveSourceBadge } from '../src/data/songs/index.ts'
import {
  buildAutoChapters,
  buildCacheKeySource,
  extractMediaSource,
  extractYouTubeId,
  formatMediaTime,
  validateAndNormalizeLesson,
} from '../src/lib/mediaUrl.ts'
import {
  buildDeterministicTranscriptLesson,
  enrichLessonWithLocalDict,
  inferHskTag,
  sha256Hex,
} from '../server/media-db.js'
import { createMediaImportHandler, groupCaptionCuesIntoLines } from '../api/media-import.ts'
import { createMediaLessonsHandler } from '../api/media-lessons.ts'
import { computeSongComprehension, normalizeSongProgress } from '../src/lib/songs.ts'

test('extractMediaSource parses YouTube watch, youtu.be, Shorts, and embedded chat text', () => {
  const full = extractMediaSource('https://www.youtube.com/watch?v=rAl19p1w5kM&t=12s')
  assert.equal(full.ok, true)
  if (full.ok && full.platform === 'youtube') {
    assert.equal(full.youtubeId, 'rAl19p1w5kM')
    assert.equal(full.isShort, false)
  }

  const shortUrl = extractMediaSource('Coba tonton ini https://youtube.com/shorts/dQw4w9WgXcQ?feature=share')
  assert.equal(shortUrl.ok, true)
  if (shortUrl.ok && shortUrl.platform === 'youtube') {
    assert.equal(shortUrl.youtubeId, 'dQw4w9WgXcQ')
    assert.equal(shortUrl.isShort, true)
  }

  const shortDomain = extractYouTubeId('https://youtu.be/dQw4w9WgXcQ')
  assert.deepEqual(shortDomain, { id: 'dQw4w9WgXcQ', isShort: false })
})

test('extractMediaSource cleanly parses messy Xiaohongshu share text with hints', () => {
  const messy =
    '68 杭州咖啡探店发布了一篇小红书笔记，快来看吧！ 😆 ab12CD34ef 😆 http://xhslink.com/a/XyZ987654 复制本条信息，打开【小红书】App查看精彩内容！'
  const res = extractMediaSource(messy)
  assert.equal(res.ok, true)
  if (res.ok && res.platform === 'xiaohongshu') {
    assert.equal(res.rawUrl, 'http://xhslink.com/a/XyZ987654')
    assert.equal(res.authorHint, '杭州咖啡探店')
  }

  const explore = extractMediaSource('https://www.xiaohongshu.com/explore/67a1b2c3d4e5f6')
  assert.equal(explore.ok, true)
  if (explore.ok && explore.platform === 'xiaohongshu') {
    assert.equal(explore.noteId, '67a1b2c3d4e5f6')
    assert.equal(explore.canonicalUrl, 'https://www.xiaohongshu.com/explore/67a1b2c3d4e5f6')
  }
})

test('extractMediaSource rejects empty or unsupported URLs with friendly Indonesian message', () => {
  const empty = extractMediaSource('   ')
  assert.equal(empty.ok, false)
  if (!empty.ok) assert.match(empty.messageId, /Tempel tautan/i)

  const bad = extractMediaSource('https://example.com/not-supported')
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.match(bad.messageId, /Tautan belum dikenali/i)
})

test('validateAndNormalizeLesson enforces monotonic timestamps, token atSec, and auto-chapters > 90s', () => {
  const rawLines = Array.from({ length: 12 }, (_, i) => ({
    id: `l-${i}`,
    startSec: i * 10,
    endSec: i * 10 + 9.5,
    zh: '我今天在杭州喝了一杯咖啡',
    pinyin: 'wǒ jīntiān zài Hángzhōu hē le yì bēi kāfēi',
    translationId: 'Hari ini aku minum secangkir kopi di Hangzhou',
    tokens: [
      { zh: '我', pinyin: 'wǒ', meaningId: 'aku', meaningEn: 'I', atSec: 999, contextNote: 'x' },
      { zh: '今天', pinyin: 'jīntiān', meaningId: 'hari ini', meaningEn: 'today', atSec: -5, contextNote: 'x' },
      { zh: '在', pinyin: 'zài', meaningId: 'di', meaningEn: 'at', contextNote: 'x' },
      { zh: '杭州', pinyin: 'Hángzhōu', meaningId: 'Hangzhou', meaningEn: 'Hangzhou', contextNote: 'x' },
      { zh: '喝了', pinyin: 'hē le', meaningId: 'minum', meaningEn: 'drank', contextNote: 'x' },
      { zh: '一杯', pinyin: 'yì bēi', meaningId: 'secangkir', meaningEn: 'a cup of', contextNote: 'x' },
      { zh: '咖啡', pinyin: 'kāfēi', meaningId: 'kopi', meaningEn: 'coffee', contextNote: 'x' },
    ],
  }))

  const normalized = validateAndNormalizeLesson({
    id: 'test-long',
    kind: 'youtube_import',
    titleZh: '杭州日常',
    titlePinyin: 'Hángzhōu rìcháng',
    titleId: 'Keseharian di Hangzhou',
    artist: 'Test',
    tag: 'harian',
    tagLabel: 'YouTube',
    level: 'HSK 2–3',
    beginnerFriendly: true,
    youtubeId: 'rAl19p1w5kM',
    durationSec: 120,
    chorusStartSec: 0,
    chorusEndSec: 30,
    blurbId: 'Test',
    lines: rawLines,
  })

  assert.ok(normalized.chapters && normalized.chapters.length >= 2, 'Long video > 90s should auto-generate chapters')
  for (const line of normalized.lines) {
    assert.ok(line.endSec > line.startSec)
    let prev = line.startSec - 0.001
    for (const tok of line.tokens) {
      assert.equal(typeof tok.atSec, 'number')
      assert.ok(tok.atSec >= prev, `atSec ${tok.atSec} must be monotonic >= ${prev}`)
      assert.ok(tok.atSec < line.endSec, `atSec ${tok.atSec} must be < line.endSec ${line.endSec}`)
      prev = tok.atSec
    }
  }
})

test('curated 18 Lilu-style short clips & legacy songs are all valid and backward-compatible', () => {
  assert.ok(CURATED_CLIPS.length >= 15 && CURATED_CLIPS.length <= 25, `Expected 15–25 curated clips, got ${CURATED_CLIPS.length}`)
  assert.ok(ALL_SONGS.length >= 10, 'Legacy songs must remain intact')

  const levels = new Set(CURATED_CLIPS.map((c) => c.level))
  assert.ok(levels.has('HSK 1–2') && levels.has('HSK 2–3') && levels.has('HSK 3–4') && levels.has('HSK 4–5') && levels.has('HSK 5–6'))

  for (const clip of CURATED_CLIPS) {
    assert.equal(clip.kind, 'short_clip')
    assert.equal(resolveLessonPlayback(clip).type, 'tts_story')
    assert.equal(resolveSourceBadge(clip), 'Klip Harian')
    assert.ok(clip.lines.length >= 3)
    for (const line of clip.lines) {
      assert.ok(line.endSec > line.startSec)
      assert.ok(line.tokens.length >= 2)
      for (const tok of line.tokens) {
        assert.ok(tok.pinyin.length > 0, `Missing pinyin on ${clip.id}:${tok.zh}`)
        assert.ok(tok.hskTag, `Missing hskTag on ${clip.id}:${tok.zh}`)
        assert.ok(typeof tok.atSec === 'number')
      }
    }
    const compRichie = computeSongComprehension(clip, {}, 'richie')
    const compRenita = computeSongComprehension(clip, {}, 'renita')
    assert.ok(compRichie.totalCount > 0 && compRenita.totalCount > 0)
  }

  // Legacy song playback fallback
  const firstSong = ALL_SONGS[0]
  assert.equal(resolveLessonPlayback(firstSong).type, 'youtube')
  assert.equal(resolveSourceBadge(firstSong), 'Lagu')
})

test('deterministic fallback builder & local CC-CEDICT/HSK enrichment work offline', () => {
  const built = buildDeterministicTranscriptLesson({
    id: 'offline-1',
    titleZh: '你好杭州',
    titleId: 'Halo Hangzhou',
    creatorName: 'Richie',
    kind: 'short_clip',
    sourcePlatform: 'upload',
    lines: [
      { startSec: 0, endSec: 3.5, zh: '今天天气很好，我们一起去喝咖啡吧。' },
      { startSec: 3.5, endSec: 7.2, zh: '因为我特别喜欢中国的奶茶。' },
    ],
  })
  assert.equal(built.lines.length, 2)
  assert.equal(inferHskTag('今天'), 'HSK 1')
  assert.equal(inferHskTag('咖啡'), 'HSK 2')
  assert.equal(inferHskTag('特别'), 'HSK 3')
  const enriched = enrichLessonWithLocalDict(built)
  assert.ok(enriched.lines[0].tokens.some((t) => t.pinyin.length > 0 && t.hskTag))
})

test('API handlers: capabilities, XHS upload redirect, transcript breakdown, DB cache & DELETE', async () => {
  const memoryDb = new Map()
  const mockStore = {
    enabled: true,
    list: async () => [...memoryDb.values()],
    findBySourceHash: async (h) => memoryDb.get(h) ?? null,
    findById: async (id) => [...memoryDb.values()].find((x) => x.id === id) ?? null,
    upsert: async (lesson, hash) => {
      memoryDb.set(hash, lesson)
    },
    remove: async (id) => {
      for (const [k, v] of memoryDb.entries()) {
        if (v.id === id) {
          memoryDb.delete(k)
          return true
        }
      }
      return false
    },
  }

  function invoke(handler, req) {
    return new Promise((resolve) => {
      const headers = {}
      const res = {
        statusCode: 200,
        setHeader: (k, v) => {
          headers[k.toLowerCase()] = v
        },
        end: (body) => resolve({ status: res.statusCode, headers, body: JSON.parse(String(body || '{}')) }),
      }
      void handler(req, res)
    })
  }

  const importHandler = createMediaImportHandler(() => ({
    geminiApiKey: '',
    openaiApiKey: '',
    store: mockStore,
  }))
  const lessonsHandler = createMediaLessonsHandler(() => mockStore)

  // 1. GET capabilities never exposes secrets
  const capRes = await invoke(importHandler, { method: 'GET', url: '/api/media-import', headers: {} })
  assert.equal(capRes.status, 200)
  assert.equal(capRes.body.ok, true)
  assert.equal(capRes.body.capabilities.geminiConfigured, false)
  assert.equal(capRes.body.capabilities.dbConfigured, true)

  // 2. Xiaohongshu share text returns graceful xhs_use_upload handoff with extracted hints
  const xhsRes = await invoke(importHandler, {
    method: 'POST',
    url: '/api/media-import',
    headers: { 'x-real-ip': 'test-1' },
    body: {
      mode: 'url',
      rawInput: '68 奶茶测评发布了一篇小红书笔记，快来看吧！ http://xhslink.com/a/abc12345 复制本条信息',
    },
  })
  assert.equal(xhsRes.status, 200)
  assert.equal(xhsRes.body.ok, false)
  assert.equal(xhsRes.body.code, 'xhs_use_upload')
  assert.equal(xhsRes.body.parsed.authorHint, '奶茶测评')

  // 3. Transcript mode builds lesson & persists to store
  const trRes = await invoke(importHandler, {
    method: 'POST',
    url: '/api/media-import',
    headers: { 'x-real-ip': 'test-1' },
    body: {
      mode: 'transcript',
      manualTranscript: '0:00 我今天很开心\n0:04 谢谢你的帮助',
      createdByProfile: 'richie',
    },
  })
  assert.equal(trRes.status, 200)
  assert.equal(trRes.body.ok, true)
  assert.equal(trRes.body.lesson.lines.length, 2)

  // 4. Pre-seeded YouTube URL hash returns instant cache hit (<100ms, $0)
  const ytUrl = 'https://www.youtube.com/watch?v=rAl19p1w5kM'
  const hash = sha256Hex(buildCacheKeySource(ytUrl))
  memoryDb.set(hash, trRes.body.lesson)
  const cacheHit = await invoke(importHandler, {
    method: 'POST',
    url: '/api/media-import',
    headers: { 'x-real-ip': 'test-1' },
    body: { mode: 'url', rawInput: ytUrl },
  })
  assert.equal(cacheHit.status, 200)
  assert.equal(cacheHit.body.ok, true)
  assert.equal(cacheHit.body.cached, true)

  // 5. GET & DELETE /api/media-lessons
  const listRes = await invoke(lessonsHandler, { method: 'GET', url: '/api/media-lessons', headers: {} })
  assert.equal(listRes.body.ok, true)
  assert.ok(listRes.body.lessons.length >= 1)

  const delRes = await invoke(lessonsHandler, {
    method: 'DELETE',
    url: `/api/media-lessons?id=${encodeURIComponent(trRes.body.lesson.id)}`,
    headers: {},
  })
  assert.equal(delRes.body.deleted, true)
})

test('dailyStudySec is strictly additive in normalizeSongProgress & helper utilities work', () => {
  const legacy = normalizeSongProgress({
    playedSongIds: ['luolei'],
    savedWords: {},
    completedRecallSongs: [],
    updatedAt: 123,
  })
  assert.deepEqual(legacy.dailyStudySec, {})
  assert.equal(formatMediaTime(65), '1:05')
  assert.equal(buildAutoChapters([], 30).length, 0)
  const grouped = groupCaptionCuesIntoLines([
    { startSec: 0, endSec: 1.2, text: '你好' },
    { startSec: 1.3, endSec: 2.6, text: '欢迎来到杭州。' },
  ])
  assert.equal(grouped.length, 1)
})
